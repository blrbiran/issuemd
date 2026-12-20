import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchive, payloadSha, prepareArchive, type ArchiveRefusal, type FrameInput, type PreparedArchive } from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { tempDir, skipOnWin32, WIN32 } from "../kit.js";

/** A publication is the prepared archive plus the ledger's vocabulary (round 12 §1). */
const withoutWords = <T extends object>(prepared: T): unknown => {
  if (!("vocabulary" in prepared)) return prepared;
  const { vocabulary: _words, ...rest } = prepared as T & { vocabulary: unknown };
  return rest;
};
import { ARCHIVE_HEADER, archiveTailDiff, planArchiveAppend, prepareArchiveForPublish, publishFrames, serializeArchiveFrame } from "../zh.js";

// Round 36 T3: publishing frames into the archive file (spec §4, §5). These
// call the primitives directly; the lock and the ledger write are the CLI's.

const root = tempDir("issuemd-archive-publish-");
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
  delete process.env.ISSUEMD_TEST_FAULT;
});
let seq = 0;
/** A fresh directory with `x.md` (mode 0640) and an optional archive. */
const setup = (archive?: string | Buffer) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const ledger = join(dir, "x.md");
  writeFileSync(ledger, "# ledger\n");
  chmodSync(ledger, 0o640);
  const archivePath = join(dir, "x.archive.md");
  if (archive !== undefined) writeFileSync(archivePath, archive);
  return { dir, ledger, archivePath };
};
const body = (key: string, payload: string[]): FrameInput => ({ kind: "body", key, date: "2026-12-01", payload });
const text = (...frames: FrameInput[]) =>
  [ARCHIVE_HEADER("x.md"), ...frames.map(serializeArchiveFrame)].map((block) => block.join("\n")).join("\n\n") + "\n";
const prepared = (ledger: string, options?: Parameters<typeof prepareArchive>[1]) => {
  const result = prepareArchive(ledger, options);
  if ("refusal" in result) throw new Error(`unexpected refusal: ${result.refusal}`);
  return result as PreparedArchive;
};
const refusal = (value: unknown) => value as ArchiveRefusal;
const leftovers = (dir: string) => readdirSync(dir).filter((name) => name.startsWith(".issuemd-"));

test("create: header + frame, ledger mode, no tmp left, read back", () => {
  const { dir, ledger, archivePath } = setup();
  const prep = prepared(ledger);
  expect(prep.name).toBe("x.archive.md");
  expect(prep.sha).toBe("absent");
  const result = publishFrames(prep, [body("1", ["", "**现象**：散文"])]);
  expect(result).toMatchObject({ created: true, appended: true, durable: true });
  expect(readFileSync(archivePath, "utf8")).toBe(text(body("1", ["", "**现象**：散文"])));
  if (!skipOnWin32(WIN32.posixModes)) expect(statSync(archivePath).mode & 0o7777).toBe(0o640);
  expect(statSync(archivePath).nlink).toBe(1);
  expect(leftovers(dir)).toEqual([]);
  expect("frames" in result && result.frames[0]).toMatchObject({ key: "1", sha256: payloadSha(["", "**现象**：散文"]), lines: 2, appended: true });
});

test("dated archive selection distinguishes historical reuse, interrupted replay, and ambiguous duplicates", () => {
  const next = { ...body("1", ["same body"]), date: "2026-12-15" };
  const earlier = { ...next, date: "2026-12-14" };
  const select = (raw?: string) => {
    const { ledger } = setup(raw);
    const prepared = prepareArchiveForPublish(ledger, { reviewDates: true });
    if ("refusal" in prepared) throw new Error(prepared.refusal);
    return planArchiveAppend(prepared, [next], true);
  };
  const fresh = select();
  const interrupted = select(text(next));
  expect(fresh.described[0]?.appended).toBe(true);
  expect(interrupted.described[0]?.appended).toBe(false);
  expect(fresh.frameDates).toEqual(["2026-12-15"]);
  expect(interrupted.frameDates).toEqual(fresh.frameDates);
  expect(select(text(earlier)).frameDates).toEqual(["2026-12-14"]);
  expect(select(text(earlier, next)).frameDates).toBeNull();
});

test("append: old bytes are a prefix and exactly one blank line separates frames", () => {
  const old = text(body("1", ["a"]));
  const { archivePath, ledger } = setup(old);
  const result = publishFrames(prepared(ledger), [body("2", ["b"])]);
  expect(result).toMatchObject({ created: false, appended: true });
  const after = readFileSync(archivePath, "utf8");
  expect(after.startsWith(old)).toBe(true);
  expect(after).toBe(text(body("1", ["a"]), body("2", ["b"])));
});

test("append verifies bytes across the old EOF without a final LF", () => {
  const first = body("1", ["界".repeat(90_000)]);
  const second = body("2", ["下一帧"]);
  const old = text(first).trimEnd();
  const { archivePath, ledger } = setup(old);
  expect(publishFrames(prepared(ledger), [second])).toMatchObject({ created: false, appended: true });
  expect(readFileSync(archivePath, "utf8")).toBe(text(first, second));
});

for (const change of ["same size", "shorter"] as const) {
  test(`readback rejects ${change} published bytes before the ledger can change`, () => {
    const { archivePath, ledger } = setup(text(body("1", ["a"])));
    const prep = prepared(ledger);
    process.env.ISSUEMD_TEST_HOOKS = "1";
    __setTestHook((stage) => {
      if (stage !== "archive-dir-fsynced") return;
      const raw = readFileSync(archivePath);
      if (change === "same size") raw[1] = raw[1]! ^ 1;
      writeFileSync(archivePath, change === "shorter" ? raw.subarray(0, -1) : raw);
    });
    expect(publishFrames(prep, [body("2", ["b"])])).toEqual({
      refusal: "'x.archive.md' did not read back as written (bytes differ); the ledger was not changed", code: 3,
    });
    expect(readFileSync(ledger, "utf8")).toBe("# ledger\n");
  });
}

test("reuse: an existing frame is not written again, but the file and the directory are fsynced", () => {
  const old = text(body("1", ["a"]));
  const { archivePath, ledger } = setup(old);
  const prep = prepared(ledger);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => { if (stage.startsWith("fsync-")) stages.push(stage); });
  const result = publishFrames(prep, [body("1", ["a"])]);
  expect(result).toMatchObject({ created: false, appended: false, durable: true });
  expect(stages).toEqual(["fsync-file", "fsync-dir"]);
  expect(readFileSync(archivePath, "utf8")).toBe(old);
});

test("nlink 2 with an issuemd tmp twin (crash after link) is recovered; the tmp is removed", () => {
  const old = text(body("1", ["a"]));
  const { dir, ledger, archivePath } = setup(old);
  const tmp = join(dir, ".issuemd-00000000-0000-0000-0000-000000000000.tmp");
  linkSync(archivePath, tmp);
  const prep = prepared(ledger);
  const result = publishFrames(prep, [body("1", ["a"])]);
  expect(result).toMatchObject({ appended: false });
  expect(existsSync(tmp)).toBe(false);
  expect(statSync(archivePath).nlink).toBe(1);
});

test("any other hard link, a symlink or a FIFO archive is refused with 3", () => {
  const linked = setup(text(body("1", ["a"])));
  linkSync(linked.archivePath, join(linked.dir, "other.md"));
  expect(refusal(prepareArchive(linked.ledger)).code).toBe(3);

  const sym = setup();
  writeFileSync(join(sym.dir, "real.md"), text(body("1", ["a"])));
  symlinkSync(join(sym.dir, "real.md"), sym.archivePath);
  expect(refusal(prepareArchive(sym.ledger)).code).toBe(3);

  const fifo = setup();
  if (!skipOnWin32(WIN32.fifo) && spawnSync("mkfifo", [fifo.archivePath]).status === 0) expect(refusal(prepareArchive(fifo.ledger)).code).toBe(3);
});

test("a hard-linked ledger is refused with 3", () => {
  const { dir, ledger } = setup();
  linkSync(ledger, join(dir, "y.md"));
  const result = prepareArchive(ledger);
  expect(refusal(result).code).toBe(3);
  expect(refusal(result).refusal).toContain("hard link");
});

test("pointers in the ledger but no archive file: 3, nothing is created", () => {
  const { ledger, archivePath } = setup();
  const result = prepareArchive(ledger, { pointers: [{ kind: "body", id: "2", sha16: "a".repeat(16) }, { kind: "body", id: "3", sha16: "b".repeat(16) }] });
  expect(refusal(result).code).toBe(3);
  expect(refusal(result).refusal).toContain("2 frame");
  expect(existsSync(archivePath)).toBe(false);
});

test("archive bytes that changed after prepare: 4, nothing written", () => {
  const { ledger, archivePath } = setup(text(body("1", ["a"])));
  const prep = prepared(ledger);
  writeFileSync(archivePath, text(body("1", ["a"]), body("9", ["z"])));
  const changed = readFileSync(archivePath);
  expect(refusal(publishFrames(prep, [body("2", ["b"])])).code).toBe(4);
  expect(readFileSync(archivePath).equals(changed)).toBe(true);
  // An archive that appeared after an "absent" prepare is also a race.
  const fresh = setup();
  const absent = prepared(fresh.ledger);
  writeFileSync(fresh.archivePath, text(body("1", ["a"])));
  expect(refusal(publishFrames(absent, [body("2", ["b"])])).code).toBe(4);
});

test("selected preparation reuses exact parsed bytes while checking newly relied-on frames", () => {
  const { ledger } = setup(text(body("1", ["a"])));
  const selected = prepared(ledger);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  const result = prepareArchiveForPublish(ledger, { selected });
  expect(withoutWords(result)).toEqual(selected);
  if ("refusal" in result) throw new Error(result.refusal);
  expect(result.current?.raw).toBe(selected.current?.raw);
  expect(stages).toEqual(["archive-selected-byte-compare"]);
  expect(prepareArchiveForPublish(ledger, { selected, pointers: [{ kind: "body", id: "2", sha16: "a".repeat(16) }] }))
    .toMatchObject({ code: 3, refusal: expect.stringContaining("#2") });
  expect(stages).toEqual(["archive-selected-byte-compare", "archive-selected-byte-compare"]);
});

test.each(["shorter", "same size", "missing"] as const)("selected preparation refuses a %s witness before pointer checks", change => {
  const raw = text(body("1", ["first"]));
  const { ledger, archivePath } = setup(change === "missing" ? undefined : raw);
  const selected = prepared(ledger);
  if (change === "missing") expect(withoutWords(prepareArchiveForPublish(ledger, { selected }))).toEqual(selected);
  writeFileSync(archivePath, change === "shorter" ? raw.slice(0, -10) : raw.replace("first", "other"));
  const pointers = [{ kind: "body", id: "2", sha16: "a".repeat(16) }];
  expect(prepareArchiveForPublish(ledger, { selected, pointers })).toEqual({
    code: 4, refusal: "'x.archive.md' changed after frame selection; nothing written. Re-run --dry-run",
  });
});

test("publication preparation retains frame identities and the full reader's diagnostics", () => {
  const old = text(body("1", ["old"]), body("2", ["intact"])).replace("\nold\n", "\nchanged\n");
  const { ledger } = setup(old);
  const full = prepared(ledger);
  const summary = prepareArchiveForPublish(ledger);
  expect(summary).not.toHaveProperty("refusal");
  if ("refusal" in summary || !summary.current) throw new Error("expected an existing archive");
  expect(summary.notes).toEqual(full.notes);
  expect(summary.current.parsed.problems).toEqual(full.current!.parsed.problems);
  expect(summary.current.parsed.frames).toEqual([{ kind: "body", key: "2", sha256: payloadSha(["intact"]) }]);
  const options = { pointers: [{ kind: "body", id: "1", sha16: payloadSha(["old"]).slice(0, 16) }] };
  expect(withoutWords(prepareArchiveForPublish(ledger, options))).toEqual(prepareArchive(ledger, options));
});

test.each([false, true])("publication prepares healthy bytes without a full decode (LF=%p)", (lf) => {
  const first = body("1", ["界".repeat(90_000), ""]);
  const future = serializeArchiveFrame(body("2", ["future"]));
  future[1] = future[1]!.replace("kind=body", "kind=future");
  const raw = Buffer.from(text(first, first).trimEnd() + "\n\n" + future.join("\n") + (lf ? "\n" : ""));
  const { ledger, archivePath } = setup(raw);
  const full = prepared(ledger);
  const next = [body("3", ["fresh"])];
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  const summary = prepareArchiveForPublish(ledger);
  if ("refusal" in summary) throw new Error(summary.refusal);
  expect(summary.current?.raw).toEqual(raw);
  expect(summary.sha).toBe(full.sha);
  expect(summary.notes).toEqual(full.notes);
  expect(summary.current?.parsed).toEqual({ ...full.current!.parsed, frames: [
    { kind: "body", key: "1", sha256: payloadSha(first.payload) },
    { kind: "future", key: "2", sha256: payloadSha(["future"]) },
  ] });
  expect(summary.current?.parsed.finalNewline).toBe(lf);
  expect(summary.current?.parsed.duplicates).toBe(1);
  expect(stages.filter((stage) => stage === "archive-frame-payload")).toHaveLength(3);
  expect(stages).not.toContain("archive-buffered-scan");
  expect(archiveTailDiff(summary, planArchiveAppend(summary, next))).toBe(archiveTailDiff(full, planArchiveAppend(full, next)));
  expect(publishFrames(summary, next)).toMatchObject({ appended: true });
  expect(readFileSync(archivePath)).toEqual(Buffer.from(raw.toString().trimEnd() + "\n\n" + serializeArchiveFrame(next[0]!).join("\n") + "\n"));
});

test("ordinary preparation uses one indexed recovery for repeated malformed counts", () => {
  const wrong = serializeArchiveFrame(body("1", ["wrong"]));
  wrong[1] = wrong[1]!.replace("lines=1", "lines=100");
  const valid = body("2", Array(200).fill("valid history"));
  const raw = [ARCHIVE_HEADER("x.md"), ...Array.from({ length: 20 }, () => wrong), serializeArchiveFrame(valid)]
    .map((block) => block.join("\n")).join("\n\n") + "\n";
  const { ledger } = setup(raw);
  const torn = setup(raw + "\n### unfinished\n").ledger;
  const expectedTorn = prepareArchive(torn);
  const full = prepared(ledger);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  const result = prepareArchiveForPublish(ledger);
  expect(result).toMatchObject({ notes: full.notes, current: { parsed: {
    problems: full.current?.parsed.problems,
    frames: [{ kind: "body", key: "2", sha256: payloadSha(valid.payload) }],
  } } });
  expect(stages).toContain("archive-buffered-scan");
  expect(stages.filter((stage) => stage === "archive-frame-payload")).toHaveLength(1);
  expect(withoutWords(prepareArchiveForPublish(torn))).toEqual(expectedTorn);
});

test("unselected publication and buffered preparation agree on encoding and dangling pointers", () => {
  const first = body("1", ["sample"]);
  const good = text(first);
  const changed = text(first, body("1", ["another"])).replace("\nsample\n", "\nsample\r\n");
  const pointers = [{ kind: "body", id: "1", sha16: "" }];
  for (const bytes of ["", Buffer.concat([Buffer.from("﻿" + good.replaceAll("\n", "\r\n")), Buffer.from([0xff])]),
    "﻿" + good.replaceAll("\n", "\r\n"), good.replaceAll("\n", "\r\n"), changed,
    good.replace("sample", "sam\rple"), text(first, body("1", ["another"]))]) {
    const { ledger } = setup(bytes);
    const expected = prepareArchive(ledger, { pointers });
    expect(expected).toHaveProperty("refusal");
    expect(withoutWords(prepareArchiveForPublish(ledger, { pointers }))).toEqual(expected);
  }
});

test("a torn tail refuses with 3; a malformed frame in the middle allows the append with a note", () => {
  const torn = setup(text(body("1", ["a"])) + "\n### #2 关闭正文（issuemd 外置，勿手改）\n");
  const tornResult = refusal(prepareArchive(torn.ledger));
  expect(tornResult.code).toBe(3);
  expect(tornResult.refusal).toMatch(/L\d+/);

  const bad = serializeArchiveFrame(body("2", ["b"]));
  bad[1] = bad[1]!.replace(/sha256=[0-9a-f]{64}/, `sha256=${"0".repeat(64)}`);
  const middle = [ARCHIVE_HEADER("x.md"), serializeArchiveFrame(body("1", ["a"])), bad, serializeArchiveFrame(body("3", ["c"]))]
    .map((block) => block.join("\n")).join("\n\n") + "\n";
  const { ledger, archivePath } = setup(middle);
  const prep = prepared(ledger);
  expect(prep.notes.join("")).toContain("existing W277 left unchanged (L");
  const result = publishFrames(prep, [body("4", ["d"])]);
  expect(result).toMatchObject({ appended: true });
  const after = readFileSync(archivePath, "utf8");
  expect(after.startsWith(middle)).toBe(true);
  expect(parseArchive(Buffer.from(after)).frames.map(({ key }) => key)).toEqual(["1", "3", "4"]);
});

test("readback rejects misplaced historical frame tails before scanning their payloads", () => {
  const bad = serializeArchiveFrame(body("1", ["wrong"]));
  bad[1] = bad[1]!.replace("lines=1", "lines=100");
  const valid = body("2", Array(200).fill("valid history"));
  const old = [ARCHIVE_HEADER("x.md"), ...Array.from({ length: 20 }, () => bad), serializeArchiveFrame(valid)]
    .map((block) => block.join("\n")).join("\n\n") + "\n";
  const { ledger } = setup(old);
  const prep = prepared(ledger);
  expect(prep.notes.join("")).toContain("existing W277 left unchanged");
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let payloads = 0;
  __setTestHook((stage) => { if (stage === "archive-frame-payload") payloads++; });
  expect(publishFrames(prep, [body("3", ["fresh"])])).toMatchObject({ appended: true });
  expect(payloads).toBe(2);
});

test("a read-only archive file is refused with 2", () => {
  const { ledger, archivePath } = setup(text(body("1", ["a"])));
  chmodSync(archivePath, 0o444);
  if (process.getuid?.() === 0) return; // root ignores the mode
  const result = refusal(prepareArchive(ledger));
  expect(result.code).toBe(2);
  if (process.platform === "win32") {
    // Windows' read-only attribute makes access(W_OK) return EPERM, not
    // POSIX EACCES. The probe cannot infer the cause from EPERM alone.
    expect(result.probeDenied).toBe("EPERM");
    expect(result.refusal).toContain("cannot verify write access");
    expect(result.refusal).not.toContain("the archive is read-only");
  } else {
    expect(result.refusal).toContain("the archive is read-only");
    expect(result.probeDenied).toBeUndefined();
  }
  expect(result.refusal).not.toContain("--keep-body");
});

test("a filesystem without hard links: link EPERM is 2, the tmp is cleaned, nothing published", () => {
  const { dir, ledger, archivePath } = setup();
  const prep = prepared(ledger);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "archive-link") throw Object.assign(new Error("injected"), { code: "EPERM" });
  });
  const result = refusal(publishFrames(prep, [body("1", ["a"])]));
  expect(result.code).toBe(2);
  expect(result.refusal).toContain("hard links unsupported");
  expect(existsSync(archivePath)).toBe(false);
  expect(leftovers(dir)).toEqual([]);
});

test("BOM, CRLF and a foreign or missing header are refused with 3", () => {
  const clean = text(body("1", ["a"]));
  expect(refusal(prepareArchive(setup("﻿" + clean).ledger)).code).toBe(3);
  expect(refusal(prepareArchive(setup(clean.replaceAll("\n", "\r\n")).ledger)).code).toBe(3);
  const foreign = refusal(prepareArchive(setup(clean.replace("x.md", "y.md").replace("ledger=x.md", "ledger=y.md")).ledger));
  expect(foreign.code).toBe(3);
  expect(foreign.refusal).toContain("y.md");
  expect(refusal(prepareArchive(setup(serializeArchiveFrame(body("1", ["a"])).join("\n") + "\n").ledger)).code).toBe(3);
});

test("ISSUEMD_TEST_FAULT is inert unless ISSUEMD_TEST_HOOKS=1", () => {
  const { ledger, archivePath } = setup();
  process.env.ISSUEMD_TEST_FAULT = "linked";
  const result = publishFrames(prepared(ledger), [body("1", ["a"])]);
  expect(result).toMatchObject({ created: true });
  expect(existsSync(archivePath)).toBe(true);
});
