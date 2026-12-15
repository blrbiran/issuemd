import { expect, test } from "bun:test";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame, readArchiveForCheck, withArchiveManifestOffsets, type FrameInput } from "../../src/archive-file.js";
import { foldClaims, materializedSource, withArchiveFacts } from "../../src/archive-check-facts.js";
import { writeIndexFromManifest } from "../../src/archive-index-bridge.js";
import { indexedCheckSource } from "../../src/archive-index-source.js";
import { __setTestHook } from "../../src/io.js";
import { run } from "../../src/cli.js";
import { checkParsedLedger } from "../../src/ledger-check.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { parseLedger } from "../../src/ledger.js";
import * as claims from "../../src/section-claims.js";
import { archiveIndexOn, archiveWrites, canonical, printedToken, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-section-claims-"));
const title = "历史快照";
const selector = `### ${title}`;
const frame: FrameInput = { kind: "section", key: "s-0123456789ab", title, date: "2026-12-14", payload: ["A story.", "细节😀。"] };
const sha = payloadSha(frame.payload);
const marker = `<!-- issuemd:archived kind=section key=${frame.key} sha256=${sha.slice(0, 16)} -->`;
const block = `**外移记录**：test\n${marker}`;
const live = `${selector}\n\n${block}`;
const text = (...parts: string[]) => `${canonical.trimEnd()}\n\n${parts.join("\n\n")}\n`;
const orphanArgs = (file: string) => ["read", file, "--orphan-section", frame.key, sha];
const payload = `${frame.payload.join("\n")}\n`;

function setup(ledger: string, frames: FrameInput[], tail = "") {
  const file = fixture(ledger);
  const path = file.replace(/\.md$/u, ".archive.md");
  const owner = file.split(/[/\\]/u).at(-1)!;
  const raw = Buffer.from([...ARCHIVE_HEADER(owner), "", ...frames.flatMap((value) => [...serializeArchiveFrame(value), ""])].join("\n") + tail);
  writeFileSync(path, raw);
  return { file, path, raw };
}

test("sameFullIdentityCountsTwiceWithoutChangingLegacyReads", async () => {
  const { file, raw } = setup(text(live), [frame, { ...frame, date: "2026-12-15" }]);
  expect(await run(["read", file, selector, "--archived"])).toMatchObject({ code: 0, stdout: payload });
  expect(await run(orphanArgs(file))).toMatchObject({ code: 3, stderr: expect.stringContaining("2 physical frames share that identity") });
  const expected = { count: 2, length: 1, payloadBytes: Buffer.byteLength(payload) - 1 };
  const project = (source: ReturnType<typeof materializedSource>) => {
    const chosen = source.identities?.exact("section", frame.key, sha);
    return { count: chosen?.count, length: source.frames.length, payloadBytes: chosen?.meta.payloadBytes };
  };
  expect(project(materializedSource({ parsed: parseArchive(raw) }))).toEqual(expected);
  expect(withArchiveFacts(file, project)).toMatchObject({ value: expected });
});

test("legacyPrefixCollisionStaysAmbiguous", () => {
  const { raw } = setup(text(live), [frame]);
  const original = parseArchive(raw).frames[0]!;
  const other = { ...original, sha256: sha.slice(0, 16) + (sha.endsWith("0") ? "1" : "0").repeat(48) };
  const parsed = { ...parseArchive(raw), frames: [original, other] };
  const { identities } = materializedSource({ parsed });
  expect(identities?.exact("section", frame.key, sha)?.count).toBeUndefined();
  expect(identities?.prefix("section", frame.key, sha.slice(0, 16)).map(({ meta }) => meta.sha256)).toEqual([sha, other.sha256]);
  const inventory = claims.sectionClaimInventory(parseLedger(text(live)));
  const resolved = claims.resolveLiveSections(inventory, identities!);
  expect(resolved.claims.size).toBe(0);
  expect(resolved.unresolved.get(inventory.pointers[0]!.line)?.reason).toBe("ambiguous-prefix");
});

test("orphanReadToleratesUnrelatedDuplicateAndTornTail", async () => {
  const unrelated = { ...frame, payload: ["Another version"] };
  const { file, path, raw } = setup(text(live, `### Copied snapshot\n\n${block}`), [frame, unrelated, unrelated], "\n### Torn\n");
  expect(await run(orphanArgs(file))).toMatchObject({ code: 0, stdout: payload });
  expect(readFileSync(path)).toEqual(raw);
  const owned = setup(text(live), [frame, unrelated, unrelated], "\n### Torn\n");
  expect(await run(orphanArgs(owned.file))).toMatchObject({ code: 3, stderr: expect.stringContaining("use read --archived") });
  const count = ({ identities }: ReturnType<typeof materializedSource>) => identities.exact("section", frame.key, payloadSha(unrelated.payload))?.count;
  expect(count(materializedSource({ parsed: parseArchive(raw) }))).toBe(2);
  expect(withArchiveFacts(file, count)).toMatchObject({ value: 2 });
});

test("a bounded control prefix is recorded with the encoded payload byte length", () => {
  const prefix = '{"issuemd:section-retirement":';
  const proof = { ...frame, payload: [prefix + '1,"value":"' + "字".repeat(300) + '"}'] };
  const { file, raw } = setup(canonical, [proof]);
  const project = ({ identities }: ReturnType<typeof materializedSource>) => {
    const meta = identities.exact("section", frame.key, payloadSha(proof.payload))?.meta;
    return { payloadBytes: meta?.payloadBytes, proofTagPrefix: meta?.proofTagPrefix };
  };
  const buffered = project(materializedSource({ parsed: parseArchive(raw) }));
  expect(buffered).toMatchObject({ payloadBytes: Buffer.byteLength(proof.payload[0]!), proofTagPrefix: prefix });
  expect(withArchiveFacts(file, project)).toMatchObject({ value: buffered });
});

test("restoring a section requires one physical frame and no competing live pointer", async () => {
  for (const [ledger, frames, hint] of [
    [text(live), [frame, frame], "2 physical frames"],
    [text(live, `### Copy\n\n${block}`), [frame], "competing live section pointer"],
  ] as const) {
    const { file, path, raw } = setup(ledger, [...frames]);
    expect(await run(["section", file, selector, "--from-archive", "--dry-run"])).toMatchObject({ code: 3, stderr: expect.stringContaining(hint) });
    expect(readFileSync(file, "utf8")).toBe(ledger);
    expect(readFileSync(path)).toEqual(raw);
  }
});

// Set when checking a change against the build saved before work began.
const base = process.env.ISSUEMD_SECTION_CLAIM_BASE;
const baseRun: typeof run | undefined = base && (await import(join(base, "src/cli.js"))).run;
const baseCheck: typeof checkParsedLedger | undefined = base && (await import(join(base, "src/ledger-check.js"))).checkParsedLedger;
const baseParse: typeof parseLedger | undefined = base && (await import(join(base, "src/ledger.js"))).parseLedger;

const cliOutput = ({ code, stdout, stderr }: Awaited<ReturnType<typeof run>>) => ({ code, stdout, stderr });
async function compareCli(args: string[], name: string) {
  const result = await run(args);
  if (baseRun) expect(cliOutput(result), name).toEqual(cliOutput(await baseRun(args)));
  return result;
}

const frozen = serializeKeptBodyV3("1", "旧正文", ["Old body.", "", block.split("\n")[0]!, marker]).join("\n");
const references = {
  raw: `<!-- quoted\n${marker}\n-->`,
  frozen,
  incomplete: `${selector}\n\n${marker}`,
  misplaced: `## 附录\n\n${block}`,
  literal: `\`\`\`md\n${live}\n\`\`\``,
};

test("legacy references veto reuse and suppress orphans without claiming exact reads", async () => {
  for (const [name, reference] of Object.entries(references)) {
    const ledger = name === "misplaced" ? canonical.replace("## 附录", reference) : text(reference);
    const { file } = setup(ledger, [frame]);
    expect(await run(orphanArgs(file)), name).toMatchObject({ code: 0, stdout: payload });
    expect(JSON.parse((await run(["check", file, "--json"])).stdout).archive.orphanFrames, name).toEqual([]);
    expect(foldClaims(parseLedger(ledger), [], false, "reuse"), name).toContain(`section\0${frame.key}\0${sha.slice(0, 16)}`);
  }
});

test("legacySectionProjectionParity", async () => {
  const orphan = { ...frame, payload: ["Unreferenced archived text"] };
  const standing = { ...frame, payload: ["Text still present in the ledger"] };
  const visible = `### Standing\n\n${standing.payload[0]}`;
  for (const [name, section, strictCode] of [
    ["valid", live, 0],
    ["malformed", references.incomplete, 3],
    ["copied", `${live}\n\n### Copy\n\n${block}`, 3],
    ["frozen", references.frozen, 3],
    ["misplaced", references.misplaced, 3],
    ["damaged", live, 3],
  ] as const) {
    const ledger = name === "misplaced" ? text(visible).replace("## 附录", section) : text(section, visible);
    const { file, path, raw } = setup(ledger, [frame, orphan, standing], name === "damaged" ? "\n### Torn\n" : "");
    const read = readArchiveForCheck(file);
    const options = { strict: true, includeUnclaimedFrames: true };
    const parsed = parseLedger(ledger);
    const materialized = checkParsedLedger(parsed, file, { ...options, archive: read });
    if (baseCheck && baseParse) expect(materialized, name).toEqual(baseCheck(baseParse(ledger), file, { ...options, archive: read }));
    expect(withArchiveFacts(file, (archiveSource) => checkParsedLedger(parsed, file, { ...options, archiveSource })), name).toMatchObject({ value: materialized });
    const result = await compareCli(["check", file, "--strict", "--json"], `${name} strict JSON`);
    expect(result.code, name).toBe(strictCode);
    expect(JSON.parse(result.stdout).archive, name).toMatchObject({
      orphanFrames: [{ sha256: payloadSha(orphan.payload), code: "W279" }],
      unclaimedFrames: [{ sha16: payloadSha(standing.payload).slice(0, 16) }],
    });
    await compareCli(["check", file, "--strict"], `${name} strict text`);
    await compareCli(["read", file, "### Standing"], `${name} live read`);
    const archived = await compareCli(["read", file, selector, "--archived"], `${name} archived read`);
    if (name === "malformed") {
      const hint = "has no **外移记录** line above it; put it back by hand";
      expect(archived.stderr).toContain(hint);
      const refused = await compareCli(["section", file, selector, "--from-archive", "--dry-run"], "malformed restore");
      expect(refused).toMatchObject({ code: 3, stderr: expect.stringContaining(hint) });
    }
    expect(readFileSync(file, "utf8"), name).toBe(ledger);
    expect(readFileSync(path), name).toEqual(raw);
  }
});

test.skipIf(!archiveIndexOn)("indexed compatibility facts do not imply physical uniqueness", async () => {
  const { file, path } = setup(text(live), [frame, frame]);
  const { dev, ino, size, mtimeMs } = statSync(path);
  const scan = withArchiveManifestOffsets(file, (manifest) => manifest);
  if (!("value" in scan.read)) throw new Error(scan.read.problem);
  expect(writeIndexFromManifest(path, { name: "x.archive.md", dev, ino, size, mtimeMs }, scan.read.value, scan.offsets)).toBe(true);
  const source = indexedCheckSource(path, "x.md")!;
  expect(source.frames).toHaveLength(1);
  expect(source.identities.prefix("section", frame.key, sha.slice(0, 16))).toHaveLength(1);
  expect(source.identities.exact("section", frame.key, sha)?.count).toBeUndefined();
  expect(claims.resolveLiveSections(claims.sectionClaimInventory(parseLedger(text(live))), source.identities).claims.size).toBe(0);
  expect(await run(["read", file, selector, "--archived"])).toMatchObject({ code: 0, stdout: payload });
  expect(await run(orphanArgs(file))).toMatchObject({ code: 3, stderr: expect.stringContaining("2 physical frames share that identity") });
});

test.skipIf(!archiveWrites)("a section reuses only a unique, unclaimed physical prefix", async () => {
  const key = `s-${createHash("sha256").update(`${selector}\n${frame.payload.join("\n")}`).digest("hex").slice(0, 12)}`;
  const reusable = { ...frame, key };
  const mention = marker.replace(frame.key, key);
  const tail = "Another paragraph.";
  for (const [name, references, copies] of [
    ["unique", "", [reusable]],
    ["raw", `\n\n\`\`\`md\n${mention}\n\`\`\``, [reusable]],
    ["duplicate", "", [reusable, reusable]],
  ] as const) {
    const ledger = text(`### Example${references}`, `${selector}\n\n${frame.payload.join("\n")}\n\n${tail}`);
    const { file, path, raw } = setup(ledger, [...copies]);
    const command = ["compact", file, "--section", selector];
    const preview = name === "duplicate" ? await run([...command, "--dry-run"]) : await compareCli([...command, "--dry-run"], name);
    expect(preview.code, preview.stderr).toBe(0);
    const reuse = "reused unclaimed frame";
    if (name === "unique") expect(preview.stderr + preview.stdout).toContain(reuse);
    else expect(preview.stderr + preview.stdout).not.toContain(reuse);
    expect(readFileSync(file, "utf8")).toBe(ledger);
    expect(readFileSync(path)).toEqual(raw);
  }
});

test.skipIf(!archiveWrites)("append deduplication cannot reuse a physical duplicate or an already referenced frame", async () => {
  const key = `s-${createHash("sha256").update(`${selector}\n${frame.payload.join("\n")}`).digest("hex").slice(0, 12)}`;
  const detached = { ...frame, key };
  const mention = marker.replace(frame.key, key);
  for (const [name, example, frames] of [
    ["duplicate", "", [detached, detached]],
    ["raw reference", `\`\`\`md\n${mention}\n\`\`\``, [detached]],
  ] as const) {
    const ledger = text(example, `${selector}\n\n${frame.payload.join("\n")}`);
    const { file, path, raw } = setup(ledger, [...frames]);
    const args = ["section", file, selector, "--to-archive", "--dry-run"];
    if (baseRun) expect((await baseRun(args)).code, name).toBe(0);
    expect(await run(args), name).toMatchObject({ code: 3, stderr: expect.stringContaining("cannot name unique, readable archive frames") });
    expect(readFileSync(file, "utf8")).toBe(ledger);
    expect(readFileSync(path)).toEqual(raw);
  }
});

test("scoped restoration preserves neighboring bytes and the archive", async () => {
  const below = "### Neighbor\n\nKeep this text.";
  const ledger = text(live, below);
  const { file, path, raw } = setup(ledger, [frame]);
  const args = ["section", file, selector, "--from-archive"];
  const preview = await compareCli([...args, "--dry-run"], "scoped restore preview");
  expect(preview.code, preview.stderr).toBe(0);
  const apply = [...args, "--if-unchanged", printedToken(preview.stderr)];
  const result = await run(apply);
  const saved = readFileSync(file, "utf8");
  expect(result.code, result.stderr).toBe(0);
  expect(saved).toBe(text(`${selector}\n\n${frame.payload.join("\n")}`, below));
  expect(readFileSync(path)).toEqual(raw);
  if (baseRun) {
    writeFileSync(file, ledger);
    expect(cliOutput(await baseRun(apply))).toEqual(cliOutput(result));
    expect(readFileSync(file, "utf8")).toBe(saved);
    expect(readFileSync(path)).toEqual(raw);
  }
});

// The first check reads the source; the second gates the candidate, after
// read-set validation and just before the archive is prepared for publishing.
test.skipIf(!archiveWrites).each(["section", "compact"] as const)("%s refuses a companion changed after candidate selection", async (verb) => {
  const key = `s-${createHash("sha256").update(`${selector}\n${frame.payload.join("\n")}`).digest("hex").slice(0, 12)}`;
  const chosen = { ...frame, key };
  const body: FrameInput = { ...frame, kind: "body", key: "999", payload: ["unrelated"] };
  const ledger = text(`${selector}\n\n${frame.payload.join("\n")}`);
  const withArchive = (frames: FrameInput[]) => Buffer.from([...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap(value => [...serializeArchiveFrame(value), ""])].join("\n"));
  for (const initial of ["absent", "body-only", "torn"] as const) {
    if (initial === "torn" && verb === "section") continue;
    for (const dry of [true, false]) {
      const file = fixture(ledger);
      const path = file.replace(/\.md$/u, ".archive.md");
      if (initial === "body-only") writeFileSync(path, withArchive([body]));
      const command = verb === "section" ? [verb, file, selector, "--to-archive"] : [verb, file, "--section", selector];
      const preview = dry ? undefined : await run([...command, "--dry-run"]);
      if (preview) expect(preview.code, preview.stderr).toBe(0);
      const apply = preview ? (verb === "section" ? ["--if-unchanged", printedToken(preview.stderr)] : ["--if-plan", preview.meta!.plan!]) : ["--dry-run"];
      if (initial === "torn") writeFileSync(path, Buffer.concat([withArchive([]), Buffer.from("\n### Torn\n")]));
      // A single exact hit is also unsafe when another archived payload names it.
      const claim = { ...body, payload: [marker.replace(frame.key, key)] };
      const replacement = withArchive(initial === "body-only" ? [chosen, claim] : [chosen, chosen]);
      const hooks = process.env.ISSUEMD_TEST_HOOKS;
      let gated = 0;
      process.env.ISSUEMD_TEST_HOOKS = "1";
      __setTestHook(stage => {
        if (stage === "check-parsed-ledger" && ++gated === 2) writeFileSync(path, replacement);
      });
      try {
        const result = await run([...command, ...apply]);
        expect(gated).toBeGreaterThanOrEqual(2);
        expect(result.code, `${initial}, dryRun=${dry}: ${result.stderr}`).toBe(4);
        expect(result.stderr).toContain("--dry-run");
        expect(readFileSync(file, "utf8")).toBe(ledger);
        expect(readFileSync(path)).toEqual(replacement);
      } finally {
        __setTestHook(undefined);
        if (hooks === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
        else process.env.ISSUEMD_TEST_HOOKS = hooks;
      }
    }
  }
});
