import { expect, test } from "bun:test";

import { __setTestHook } from "../../src/io.js";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { archiveNameFor, archiveOwnerProblem, directoryEntries, findFrame, indexFrameLookup, parseArchive, payloadSha, type DirEntry, type FrameInput, type PreparedArchive } from "../../src/archive-file.js";
import { tempDir } from "../kit.js";
import { ARCHIVE_HEADER, archiveTailDiff, planArchiveAppend, reuseAfter, serializeArchiveFrame } from "../zh.js";

// Round 36 T1: the archive file model — name derivation, header, frames and
// a parser that never guesses where a damaged frame ends (spec §1, §2, §5).

const root = tempDir("issuemd-archive-file-");

const header = ARCHIVE_HEADER("issue-x.md");
const frame = (key: string, payload: string[], date = "2026-12-01") =>
  serializeArchiveFrame({ kind: "body", key, date, payload });
/** Header + frames, one blank line between blocks, LF-terminated. */
const file = (...blocks: string[][]) => Buffer.from([header, ...blocks].map((block) => block.join("\n")).join("\n\n") + "\n");

// ---- frames --------------------------------------------------------------

test("a frame round-trips, and its sha covers the payload joined by LF without a trailing newline", () => {
  const payload = ["", "**现象**：散文", "", "- [ ] 判据"];
  const lines = frame("191", payload);
  const sha = createHash("sha256").update(payload.join("\n")).digest("hex");
  expect(payloadSha(payload)).toBe(sha);
  expect(lines).toEqual([
    "### #191 关闭正文（issuemd 外置，勿手改）",
    `<!-- issuemd:archive:v1 kind=body key=191 sha256=${sha} lines=4 date=2026-12-01 -->`,
    "~~~", ...payload, "~~~",
    "<!-- issuemd:archive:end -->",
  ]);
  const parsed = parseArchive(file(lines));
  expect(parsed.ledger).toBe("issue-x.md");
  expect(parsed.problems).toEqual([]);
  expect(parsed.tornTail).toBeUndefined();
  expect(parsed.encoding).toBe("ok");
  expect(parsed.frames).toHaveLength(1);
  expect(parsed.frames[0]).toMatchObject({ kind: "body", key: "191", sha256: sha, date: "2026-12-01", payload, line: 4 });
});

test("a payload holding tilde fences gets a longer fence and still round-trips", () => {
  const payload = ["text", "~~~~", "inside", "~~~~", "~~~~~~ trailing info"];
  const lines = frame("7a", payload);
  expect(lines[2]).toBe("~~~~~~~");
  expect(lines.at(-2)).toBe("~~~~~~~");
  const parsed = parseArchive(file(lines));
  expect(parsed.problems).toEqual([]);
  expect(parsed.frames[0]!.payload).toEqual(payload);
});

test("serialize refuses an empty payload, CR in a line, a bad key or a bad date", () => {
  expect(() => frame("1", [])).toThrow();
  expect(() => frame("1", ["", "  "])).toThrow();
  expect(() => frame("1", ["a\r"])).toThrow();
  expect(() => frame("01", ["a"])).toThrow();
  expect(() => frame("1", ["a"], "2026-02-30")).toThrow();
});

test("two frames: both are read, separated by exactly one blank line", () => {
  const raw = file(frame("1", ["one"]), frame("2", ["two"]));
  expect(raw.toString()).toContain("<!-- issuemd:archive:end -->\n\n### #2 ");
  const parsed = parseArchive(raw);
  expect(parsed.frames.map(({ key }) => key)).toEqual(["1", "2"]);
  expect(parsed.problems).toEqual([]);
});

// ---- damage --------------------------------------------------------------

test("a count that does not match is a torn tail when nothing valid follows", () => {
  const lines = frame("1", ["a", "b"]);
  lines[1] = lines[1]!.replace("lines=2", "lines=3");
  const parsed = parseArchive(file(lines));
  expect(parsed.frames).toEqual([]);
  expect(parsed.tornTail).toBe(4);
});

test("a missing end marker at the tail reports where the tail starts", () => {
  const good = frame("1", ["a"]);
  const torn = frame("2", ["b"]).slice(0, -1);
  const parsed = parseArchive(file(good, torn));
  expect(parsed.frames.map(({ key }) => key)).toEqual(["1"]);
  expect(parsed.tornTail).toBe(4 + good.length + 1);
  expect(parsed.problems).toEqual([]);
});

test("a stray line after the last frame is a torn tail", () => {
  const parsed = parseArchive(file(frame("1", ["a"]), ["half a heading"]));
  expect(parsed.frames).toHaveLength(1);
  expect(parsed.tornTail).toBe(4 + 6 + 1);
});

test("a malformed frame between valid frames is a problem, not a torn tail", () => {
  const bad = frame("2", ["b"]);
  bad[1] = bad[1]!.replace(/sha256=[0-9a-f]{64}/, `sha256=${"0".repeat(64)}`);
  const parsed = parseArchive(file(frame("1", ["a"]), bad, frame("3", ["c"])));
  expect(parsed.frames.map(({ key }) => key)).toEqual(["1", "3"]);
  expect(parsed.tornTail).toBeUndefined();
  expect(parsed.problems).toHaveLength(1);
  expect(parsed.problems[0]!.line).toBe(4 + 6 + 1);
});

test("encoding: BOM, CRLF and invalid UTF-8 are each reported", () => {
  const clean = file(frame("1", ["a"]));
  const bom = parseArchive(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), clean]));
  expect(bom.encoding).toBe("bom");
  expect(bom.frames).toHaveLength(1); // read paths still parse

  const crlf = parseArchive(Buffer.from(clean.toString().replaceAll("\n", "\r\n")));
  expect(crlf.encoding).toBe("crlf");
  expect(crlf.frames).toEqual([]); // a frame line holding \r is malformed

  const invalid = parseArchive(Buffer.concat([clean, Buffer.from([0xff, 0x0a])]));
  expect(invalid.encoding).toBe("invalid-utf8");
});

test("identical frames (a git merge of two appends) count once, with a duplicate tally", () => {
  const one = frame("1", ["a"]);
  const parsed = parseArchive(file(one, frame("2", ["b"]), one));
  expect(parsed.frames.map(({ key }) => key)).toEqual(["1", "2"]);
  expect(parsed.duplicates).toBe(1);
  expect(parsed.problems).toEqual([]);
  // Same key, new payload: a later close, not a duplicate.
  const later = parseArchive(file(one, frame("1", ["a2"])));
  expect(later.frames).toHaveLength(2);
  expect(later.duplicates).toBe(0);
});

test("an unknown kind is kept and counted but not interpreted", () => {
  const sha = payloadSha(["x"]);
  const unknown = ["### #5 小节", `<!-- issuemd:archive:v1 kind=section key=5 sha256=${sha} lines=1 date=2026-12-01 -->`, "~~~", "x", "~~~", "<!-- issuemd:archive:end -->"];
  const parsed = parseArchive(file(unknown));
  expect(parsed.problems).toEqual([]);
  expect(parsed.frames).toHaveLength(1);
  expect(parsed.frames[0]!.kind).toBe("section");
});

test("findFrame matches by kind, key and sha prefix; reports missing and ambiguous", () => {
  const parsed = parseArchive(file(frame("1", ["a"]), frame("1", ["b"]), frame("2", ["a"])));
  const shaA = payloadSha(["a"]);
  const found = findFrame(parsed, "body", "1", shaA.slice(0, 16));
  expect("frame" in found && found.frame.payload).toEqual(["a"]);
  expect(findFrame(parsed, "body", "3", shaA.slice(0, 16))).toEqual({ missing: true });
  expect(findFrame(parsed, "section", "1", shaA.slice(0, 16))).toEqual({ missing: true });
  const ambiguous = findFrame(parsed, "body", "1", "");
  expect("ambiguous" in ambiguous && ambiguous.ambiguous).toHaveLength(2);
});

test("findFrame observes edits to a mutable parsed frame array", () => {
  const parsed = parseArchive(file(frame("1", ["first"]), frame("2", ["second"])));
  expect("frame" in findFrame(parsed, "body", "1", "")).toBe(true);
  parsed.frames.splice(0, 1);
  expect(findFrame(parsed, "body", "1", "")).toEqual({ missing: true });
});

test("repeated pointer lookups do not walk unrelated frames, but return ambiguous matches in file order", () => {
  const parsed = parseArchive(file(frame("1", ["first"]), frame("2", ["unrelated"]), frame("1", ["second"])));
  let inspected = 0;
  Object.defineProperty(parsed.frames[1]!, "kind", { get: () => { inspected++; return "body"; } });
  const expected = { ambiguous: [parsed.frames[0]!, parsed.frames[2]!] };
  const find = indexFrameLookup(parsed);
  expect(find("body", "1", "")).toEqual(expected);
  const firstQuery = inspected;
  expect(find("body", "1", "")).toEqual(expected);
  expect(inspected).toBe(firstQuery);
  expect(findFrame({ frames: [parsed.frames[2]!, parsed.frames[0]!] }, "body", "1", "")).toEqual({ ambiguous: [...expected.ambiguous].reverse() });
});

test.each(["", "\n", "\n\n"])("tail preview does not decode existing history with ending %p", (ending) => {
  const old = Buffer.from(file(frame("1", ["旧正文"])).toString().trimEnd() + ending);
  const prepared: PreparedArchive = {
    path: "issue-x.archive.md", name: "issue-x.archive.md", ledgerName: "issue-x.md", ledgerMode: 0o644,
    sha: "existing", notes: [], current: { raw: old, parsed: parseArchive(old), dev: 1, ino: 1 },
  };
  old.toString = () => { throw new Error("old archive contents must not be materialized for the tail patch"); };
  const incoming: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["新正文"] };
  const start = ending === "\n\n" ? 10 : 9;
  const padding = ending === "\n\n" ? [] : ending === "\n" ? ["+"] : ["+", "+"];
  const payloadHash = createHash("sha256").update("新正文").digest("hex");
  expect(archiveTailDiff(prepared, planArchiveAppend(prepared, [incoming, incoming]))).toBe([
    "--- a/issue-x.archive.md", "+++ b/issue-x.archive.md", `@@ -${start},0 +${start + 1},${6 + padding.length} @@`,
    ...padding, "+### #2 关闭正文（issuemd 外置，勿手改）",
    `+<!-- issuemd:archive:v1 kind=body key=2 sha256=${payloadHash} lines=1 date=2026-12-01 -->`,
    "+~~~", "+新正文", "+~~~", "+<!-- issuemd:archive:end -->", "",
  ].join("\n"));
});

test.each(["", "\n", "\n\n"])("reuse proof scans only new frames after an archive ending with %p", (ending) => {
  const raw = Buffer.from(file(frame("1", ["旧正文"]), frame("1", ["旧正文"])).toString().trimEnd() + ending);
  const parsed = parseArchive(raw);
  const prepared: PreparedArchive = {
    path: "issue-x.archive.md", name: "issue-x.archive.md", ledgerName: "issue-x.md", ledgerMode: 0o644,
    sha: "existing", notes: [], current: { raw, parsed, dev: 1, ino: 1 },
  };
  const snapshot = { prepared, frames: parsed.frames, claimed: new Set<string>() };
  const old: FrameInput = { kind: "body", key: "1", date: "2026-12-02", payload: ["旧正文"] };
  const incoming: FrameInput = { kind: "body", key: "1", date: "2026-12-01", payload: ["新正文\ud800"] };
  const frames = [old, incoming, incoming];
  const expected = parseArchive(Buffer.concat([raw, Buffer.from(planArchiveAppend(prepared, frames).text)])).frames;
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let scans = 0;
  __setTestHook((stage) => { if (stage === "archive-frame-payload") scans++; });
  try {
    expect(reuseAfter(snapshot, [old])).toEqual(parsed.frames);
    expect(reuseAfter(snapshot, frames)).toEqual(expected);
    expect(scans).toBe(1);
  } finally {
    __setTestHook(undefined);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test("reuse proof recovers a damaged old frame that becomes valid across the appended tail", () => {
  const end = "<!-- issuemd:archive:end -->";
  const incoming: FrameInput = { kind: "body", key: "3", date: "2026-12-01", payload: [end, "~~~"] };
  const inner = ["old part", "", ...frame("1", ["intact"])];
  // The incoming opener closes #2 and the first incoming payload line ends #2.
  // Before that append, damage recovery finds #1 inside the incomplete #2.
  const outer = frame("2", [...inner, "", ...serializeArchiveFrame(incoming).slice(0, 2)]);
  const raw = file([...outer.slice(0, 3), ...inner]);
  const parsed = parseArchive(raw);
  expect(parsed.frames.map(({ key }) => key)).toEqual(["1"]);
  expect(parsed.problems).toHaveLength(1);
  expect(parsed.tornTail).toBeUndefined();
  const prepared: PreparedArchive = {
    path: "issue-x.archive.md", name: "issue-x.archive.md", ledgerName: "issue-x.md", ledgerMode: 0o644,
    sha: "existing", notes: [], current: { raw, parsed, dev: 1, ino: 1 },
  };
  const expected = parseArchive(Buffer.concat([raw, Buffer.from(planArchiveAppend(prepared, [incoming]).text)])).frames;
  expect(expected.map(({ key }) => key)).toEqual(["2"]);
  expect(reuseAfter({ prepared }, [incoming])).toEqual(expected);
});

// ---- header and ownership ------------------------------------------------

test("the header names the ledger; unsafe ledger names are refused", () => {
  expect(header).toEqual(["# issue-x.md 归档", "<!-- issuemd:archive-file:v1 ledger=issue-x.md -->"]);
  expect(() => ARCHIVE_HEADER("a-->b.md")).toThrow();
  expect(() => ARCHIVE_HEADER("a\nb.md")).toThrow();
  expect(() => ARCHIVE_HEADER("a\u0007b.md")).toThrow();
});

test("a missing or foreign header is an ownership problem", () => {
  expect(archiveOwnerProblem(parseArchive(file(frame("1", ["a"]))), "issue-x.md", "issue-x.archive.md", [], () => false)).toBeUndefined();
  const headless = parseArchive(Buffer.from(frame("1", ["a"]).join("\n") + "\n"));
  expect(headless.ledger).toBeUndefined();
  expect(archiveOwnerProblem(headless, "issue-x.md", "issue-x.archive.md", [], () => true)).toMatch(/header/);
  const foreign = parseArchive(Buffer.from([...ARCHIVE_HEADER("other.md"), "", ...frame("1", ["a"])].join("\n") + "\n"));
  expect(foreign.ledger).toBe("other.md");
  expect(archiveOwnerProblem(foreign, "issue-x.md", "issue-x.archive.md", [], () => false)).toMatch(/other\.md/);
  expect(archiveOwnerProblem(foreign, "issue-x.md", "issue-x.archive.md", [], () => true)).toBeUndefined();
});

// ---- names (synthetic directory listings) ---------------------------------

const entries = (...items: [string, number][]): DirEntry[] => items.map(([name, ino]) => ({ name, ino, file: true }));

test("the name comes from the real directory entry found by inode, not the spelling passed in", () => {
  expect(archiveNameFor("issue-x.md", entries(["Issue-X.md", 10], ["other.md", 11]), 10)).toEqual({ name: "Issue-X.archive.md" });
  expect(archiveNameFor("notes", entries(["notes", 3]), 3)).toEqual({ name: "notes.archive.md" });
  expect(archiveNameFor("a.md", entries(["a.md", 1], ["a.archive.md", 2]), 1)).toEqual({ name: "a.archive.md" });
});

test("no entry or several entries for the ledger inode is refused", () => {
  expect(archiveNameFor("a.md", entries(["b.md", 2]), 1)).toMatchObject({ code: 3 });
  expect(archiveNameFor("a.md", entries(["a.md", 1], ["b.md", 1]), 1)).toMatchObject({ code: 3 });
});

test("a name equal only after case folding is ambiguous and named", () => {
  const result = archiveNameFor("Issue-X.md", entries(["Issue-X.md", 1], ["issue-x.Archive.md", 2]), 1);
  expect(result).toMatchObject({ code: 3 });
  expect("refusal" in result && result.refusal).toContain("issue-x.Archive.md");
  // Even beside an exact match, a case twin makes the archive ambiguous.
  expect(archiveNameFor("a.md", entries(["a.md", 1], ["a.archive.md", 2], ["A.archive.md", 3]), 1)).toMatchObject({ code: 3 });
});

test("a name equal only after NFC normalisation is ambiguous", () => {
  const nfc = "café.md";
  const nfdArchive = "café.archive.md";
  const result = archiveNameFor(nfc, entries([nfc, 1], [nfdArchive, 2]), 1);
  expect(result).toMatchObject({ code: 3 });
  expect("refusal" in result && result.refusal).toContain(nfdArchive);
});

test("a derived name in the reserved namespace is refused", () => {
  expect(archiveNameFor(".issuemd-x.md", entries([".issuemd-x.md", 1]), 1)).toMatchObject({ code: 3 });
  // A lock name (`.<x>.issuemd-lock`) cannot come out of `<stem>.archive.md`;
  // the check is asserted in code, but only the prefix case is reachable.
});

// ---- names (real filesystem: one case collision only) ---------------------

test("on disk: directoryEntries finds the ledger by inode and a case twin is ambiguous", () => {
  const dir = join(root, "case");
  mkdirSync(dir);
  const ledger = join(dir, "Issue-X.md");
  writeFileSync(ledger, "x");
  writeFileSync(join(dir, "issue-x.Archive.md"), "y");
  const result = archiveNameFor("Issue-X.md", directoryEntries(dir), lstatSync(ledger).ino);
  expect(result).toMatchObject({ code: 3 });
});
