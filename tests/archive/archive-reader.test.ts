import { expect, test } from "bun:test";
import { appendFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as archive from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { sectionPointerSwaps } from "../../src/compaction.js";
import { __setTestHook } from "../../src/io.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";
import * as zhw from "../zh.js";

const { fixture } = round42Fixtures("archive-reader");
const date = "2026-12-04";
const body = (key: string, payload: string[]) => zhw.serializeArchiveFrame({ kind: "body", key, date, payload });
const makeArchive = (...lines: string[]) => [...zhw.ARCHIVE_HEADER("x.md"), "", ...lines].join("\n");

function stored(bytes: Buffer | string) {
  const ledger = fixture();
  const path = join(ledger, "..", "x.archive.md");
  writeFileSync(path, bytes);
  return { ledger, path };
}

test("manifest resolves the earliest valid start after damage without exposing nested frames of a valid outer frame", () => {
  expect(typeof archive.withArchiveManifest).toBe("function");
  const inner = body("2", ["原文😀", ""]);
  const outer = body("1", ["before", ...inner, "after"]);
  const healthy = archive.withArchiveManifest(stored(makeArchive(...outer)).ledger, (manifest) =>
    manifest.frames.map(({ key, line, end }) => [key, line, end]));
  expect(healthy).toEqual({ name: "x.archive.md", value: [["1", 4, 17]] });
  outer[3] = "changed";
  const recovered = archive.withArchiveManifest(stored(makeArchive(...outer)).ledger, (manifest, load) => ({
    frames: manifest.frames.map((frame) => [frame.key, frame.line, frame.end, "payload" in frame, "heading" in frame, load(frame)]),
    problems: manifest.problems, tornTail: manifest.tornTail, finalNewline: manifest.finalNewline,
  }));
  expect(recovered).toEqual({ name: "x.archive.md", value: {
    frames: [["2", 8, 14, false, false, ["原文😀", ""]]],
    problems: [{ line: 4, message: "archive frame sha256 does not match its payload (edited by hand?)" }],
    tornTail: 15, finalNewline: false,
  } });
});

test("recovery can start at the line consumed as a bad heading's marker", () => {
  const bytes = makeArchive("### malformed", ...body("2", ["recover"]), "bad", "### incomplete");
  expect(archive.withArchiveManifest(stored(bytes).ledger, (manifest, load) => ({
    line: manifest.frames[0]?.line, payload: load(manifest.frames[0]!),
    problems: manifest.problems, tornTail: manifest.tornTail,
  }))).toEqual({ name: "x.archive.md", value: {
    line: 5, payload: ["recover"],
    problems: [{ line: 4, message: "archive frame heading without a valid frame marker" }], tornTail: 11,
  } });
});

test("manifest verifies decoded UTF-8 bytes and counts valid unknown-kind duplicates", () => {
  const future = body("8", ["z�😀"]);
  future[1] = future[1]!.replace("kind=body", "kind=future");
  const raw = Buffer.from("﻿" + makeArchive(...future, "", ...future));
  const replaced = Buffer.from(raw.toString("hex").replaceAll("efbfbd", "e282"), "hex");
  expect(archive.withArchiveManifest(stored(replaced).ledger, (manifest, load) => ({
    encoding: manifest.encoding, duplicates: manifest.duplicates, problems: manifest.problems.map(({ line }) => line),
    payloads: manifest.frames.map(load),
  }))).toEqual({ name: "x.archive.md", value: {
    encoding: "invalid-utf8", duplicates: 1, problems: [4, 11], payloads: [["z�😀"]],
  } });
});

test("buffered recovery rejects counted framing that cannot end before walking its payload", () => {
  const impossible = body("1", ["payload"]).slice(0, 3);
  impossible[1] = impossible[1]!.replace("lines=1", "lines=100000");
  const badEnd = body("2", ["wrong closer", "end"]);
  badEnd[badEnd.length - 2] = "not a closer";
  const valid = body("3", ["survivor"]);
  let scans = 0;
  const saved = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "archive-frame-payload") scans++; });
  try {
    const result = archive.parseArchive(Buffer.from(makeArchive(...impossible, ...badEnd, ...valid)));
    expect(result.problems).toEqual([{ line: 4, message: "archive frame is truncated or its fence is missing" }]);
    expect(result.frames.map(({ key }) => key)).toEqual(["3"]);
    expect(scans).toBe(1);
  } finally {
    __setTestHook(undefined);
    if (saved === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = saved;
  }
});

test("a recovered frame may use the failed frame's closing fence as its opener", () => {
  const inner = body("2", ["<!-- issuemd:archive:end -->", "payload"]);
  const outer = body("1", ["before", ...inner.slice(0, 2)]);
  outer[3] = "changed";
  const bytes = makeArchive(...outer, ...inner.slice(4));
  expect(archive.withArchiveManifest(stored(bytes).ledger, (manifest, load) => ({
    line: manifest.frames[0]?.line, end: manifest.frames[0]?.end, payload: load(manifest.frames[0]!),
  }))).toEqual({ name: "x.archive.md", value: { line: 8, end: 14, payload: ["<!-- issuemd:archive:end -->", "payload"] } });
});

test("encoding and physical lines span the file reader's chunk boundary", () => {
  const chunk = 256 * 1024;
  const preamble = makeArchive("");
  const separator = " ".repeat(chunk - 1 - Buffer.byteLength(preamble)) + "\r\n";
  const anchor = makeArchive(...body("2", ["😀"]).slice(0, 3), "");
  const padding = "a".repeat(chunk - 1 - Buffer.byteLength(anchor));
  const raw = makeArchive(...body("2", [`${padding}😀`]));
  const crlf = preamble + separator + body("2", ["line"]).join("\n");
  for (const [bytes, encoding, line, payload] of [[raw, "ok", 4, `${padding}😀`], [crlf, "crlf", 5, "line"]] as const) {
    expect(archive.withArchiveManifest(stored(bytes).ledger, (manifest, load) => ({
      encoding: manifest.encoding, line: manifest.frames[0]?.line, payload: load(manifest.frames[0]!)[0],
    }))).toEqual({ name: "x.archive.md", value: { encoding, line, payload } });
  }
});

function duringManifest(change: () => void): () => void {
  const saved = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "archive-manifest-read") change(); });
  return () => {
    __setTestHook(undefined);
    if (saved === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = saved;
  };
}

test("a descriptor changed after the scan cannot return selected output", () => {
  const { ledger, path } = stored(makeArchive(...body("2", ["recover"])));
  const reset = duringManifest(() => appendFileSync(path, "\nchanged\n"));
  try {
    expect(archive.withArchiveManifest(ledger, (manifest, load) => load(manifest.frames[0]!))).toEqual({
      name: "x.archive.md", problem: "cannot read 'x.archive.md': E130 file changed while being read",
    });
  } finally { reset(); }
});

test.each(["replace", "truncate"] as const)("selected payload rejects %s after the verified scan", (change) => {
  const raw = makeArchive(...body("2", ["recover"]));
  const { ledger, path } = stored(raw);
  const reset = duringManifest(() => writeFileSync(path, change === "replace" ? raw.replace("recover", "altered") : ""));
  let returnedPayload = false;
  try {
    expect(archive.withArchiveManifest(ledger, (manifest, load) => {
      const payload = load(manifest.frames[0]!);
      returnedPayload = true;
      return payload;
    })).toEqual({ name: "x.archive.md", problem: "cannot read 'x.archive.md': E130 file changed while being read" });
    expect(returnedPayload).toBe(false);
  } finally { reset(); }
});

test("a captured payload loader is invalid outside the verified descriptor scope", () => {
  const { ledger } = stored(makeArchive(...body("2", ["recover"])));
  const read = archive.withArchiveManifest(ledger, (manifest, load) => () => load(manifest.frames[0]!));
  expect("value" in read).toBe(true);
  if ("value" in read) expect(read.value).toThrow("outside its descriptor scope");
});

test("missing own archives carry verified sibling identities without retaining payloads", () => {
  expect(typeof archive.readArchiveForCheck).toBe("function");
  const ledger = fixture();
  const sibling = join(ledger, "..", "previous.archive.md");
  const inner = body("2", ["recover"]);
  writeFileSync(sibling, makeArchive("### malformed", ...inner));
  const read = archive.readArchiveForCheck(ledger);
  expect(read.missing).toBe(true);
  expect(read.siblings).toEqual([{ name: "previous.archive.md", parsed: { frames: [{
    kind: "body", key: "2", sha256: archive.payloadSha(["recover"]), dependencies: [],
  }] } }]);
  const matching = archive.missingArchiveRecovery("ledger.archive.md", read.siblings!, [{ kind: "body", id: "2", sha16: archive.payloadSha(["recover"]).slice(0, 16) }]);
  expect(matching.available).toBe(true);
  expect(matching.hint).toContain("copy 'previous.archive.md' to 'ledger.archive.md'");
});

const sectionKey = "s-0123456789ab";
const sectionFrame = (payload: string) => zhw.serializeArchiveFrame({ kind: "section", key: sectionKey, title: "Archive target", date, payload: [payload] });
const marker = (payload: string) => `<!-- issuemd:archived kind=section key=${sectionKey} sha256=${archive.payloadSha([payload]).slice(0, 16)} -->`;
const sectionLedger = (blocks: string) => fixture(`${canonicalLedger()}\n## Archive target\n\n${blocks}\n`);
const archivedRead = (ledger: string) => run(["read", ledger, "Archive target", "--archived"]);

test("section restore and sibling hints distinguish ambiguity from absence", () => {
  const ledger = stored(makeArchive(...sectionFrame("first"), "", ...sectionFrame("second"))).ledger;
  const result = archive.withArchiveManifest(ledger, (manifest) => {
    // An injected zero-length prefix exercises the ambiguity branch with real
    // distinct hashes, without looking for a collision or forging a marker.
    const pointer = { key: sectionKey, label: 10, marker: 11, sha16: "", k: 1 };
    const swap = sectionPointerSwaps([pointer], manifest.frames, "issuemd read --archived", "Archive pointer");
    const named = { name: "previous.archive.md", parsed: { frames: manifest.frames.map((frame) => ({ ...frame, dependencies: [] })) } };
    const recovery = archive.missingArchiveRecovery("x.archive.md", [named], [{ kind: "section", id: sectionKey, sha16: "" }]);
    return { swap, available: recovery.available };
  });
  expect(result).toEqual({ name: "x.archive.md", value: {
    swap: { error: `issuemd read --archived: 2 archive frames for section ${sectionKey} sha256= (L12); see 'issuemd check' W278`, code: 3 },
    available: true,
  } });
});

test("read --archived does not print selected payload if its scanned archive becomes unstable", async () => {
  const ledger = sectionLedger(`**外移记录**：本节 1 行已外移到归档文件\n${marker("selected")}`);
  const path = join(ledger, "..", "x.archive.md");
  writeFileSync(path, makeArchive(...sectionFrame("selected")));
  const reset = duringManifest(() => appendFileSync(path, "\nunexpected\n"));
  try {
    const result = await archivedRead(ledger);
    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("E130 file changed while being read (see 'issuemd check' W278)");
  } finally { reset(); }
});

test("read --archived resolves recovered frames in ledger marker order and refuses an earlier missing label first", async () => {
  const first = sectionFrame("first");
  const second = sectionFrame("second");
  const outer = body("1", ["before", ...second, "after"]);
  outer[3] = "damaged";
  const blocks = `**外移记录**：本节 1 行已外移到归档文件\n${marker("first")}\n**外移记录 2**：本节 1 行已外移到归档文件\n${marker("second")}`;
  const ledger = sectionLedger(blocks);
  const path = join(ledger, "..", "x.archive.md");
  writeFileSync(path, makeArchive(...outer, "", ...first));
  const result = await archivedRead(ledger);
  expect(result.code).toBe(0);
  expect(result.stdout).toBe("first\n\nsecond\n");
  expect(result.stderr.split("\n").slice(0, 2).map((line) => line.split(" section ")[0])).toEqual(["x.archive.md:L18", "x.archive.md:L8"]);

  writeFileSync(ledger, `${canonicalLedger()}\n## Archive target\n\n${blocks.slice(blocks.indexOf("\n") + 1).replace(marker("second"), marker("missing"))}\n`);
  const refused = await archivedRead(ledger);
  expect(refused.code).toBe(3);
  expect(refused.stdout).toBe("");
  expect(refused.stderr).toContain("has no **外移记录** line above it");
});

test("read --archived retains missing, foreign, and non-regular sidecar refusals", async () => {
  const blocks = `**外移记录**：本节 1 行已外移到归档文件\n${marker("selected")}`;
  const missing = sectionLedger(blocks);
  const result = await archivedRead(missing);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("the archive file 'x.archive.md' is missing");

  const foreign = sectionLedger(blocks);
  writeFileSync(join(foreign, "..", "x.archive.md"), makeArchive(...sectionFrame("selected")).replace("ledger=x.md", "ledger=x"));
  writeFileSync(join(foreign, "..", "x"), "");
  expect((await archivedRead(foreign)).stderr).toContain("records ledger 'x'");

  const linked = sectionLedger(blocks);
  symlinkSync("absent.md", join(linked, "..", "x.archive.md"));
  const refused = await archivedRead(linked);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("'x.archive.md' is not a regular file");
});
