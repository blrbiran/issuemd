import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { parseArchive, payloadSha } from "../../src/archive-file.js";
import { checkLedger, STRICT_EXEMPT_WARNINGS } from "../../src/ledger-check.js";
import { built } from "../built.js";
import { printedToken, canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 37 C, Task 7 (spec §7, §15.1, §15.5): reading archived evidence back,
// `find` on the new frame kinds, and the check diagnostics W278/W279/size.

const root = tempDir("issuemd-round37-views-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = printedToken;

const ROUNDS2 = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "- 步骤 a",
  "- 步骤 b",
  "",
  "**注**：Safari 也一样。",
  "",
  "**结论**：先改 CSS。",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  "",
  "**第三轮复核（2026-11-20）**：已修一半。",
];
const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const with2 = (text = canonical) => text.replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n");

async function apply(path: string, args: string[]) {
  const preview = await run(["body", path, ...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const result = await run(["body", path, ...args, "--if-unchanged", snapshot(preview.stderr)]);
  expect(result.code).toBe(0);
  return result;
}
const moveOld = (path: string) => apply(path, ["2", "--to-archive", "--keep-latest", "1"]);
const markerLines = (text: string, kind = "evidence") =>
  text.split("\n").flatMap((line, index) => line.startsWith(`<!-- issuemd:archived kind=${kind} `) ? [index + 1] : []);
const codes = (warnings: { code: string; message: string; line: number }[], code: string) => warnings.filter((warning) => warning.code === code);
const checkJson = async (path: string, ...extra: string[]) => JSON.parse((await run(["check", path, "--json", ...extra])).stdout);
const checkStdin = (text: string, ...extra: string[]) =>
  spawnSync("node", [built("bin/issuemd.js"), "check", "-", ...extra], { input: text, encoding: "utf8" });
const archiveText = (frames: Parameters<typeof serializeArchiveFrame>[0][]) =>
  [...ARCHIVE_HEADER("x.md"), ...frames.flatMap((frame) => ["", ...serializeArchiveFrame(frame)])].join("\n") + "\n";

test.skipIf(!archiveWrites)("show --archived expands evidence in place", async () => {
  const f = fresh(with2());
  const before = await run(["show", f.path, "2", "--body-only"]);
  expect(before.code).toBe(0);
  await moveOld(f.path);
  expect(read(f.path)).not.toContain("**第一轮复核（2026-11-01）**");

  const shown = await run(["show", f.path, "2", "--archived"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toBe(before.stdout);
  const frames = parseArchive(Buffer.from(read(f.archive))).frames;
  const pointers = markerLines(read(f.path));
  expect(pointers).toHaveLength(2);
  expect(shown.stderr).toContain(`note: L${pointers[0]} expanded from x.archive.md frame L${frames[0]!.line}\n`);
  expect(shown.stderr).toContain(`note: L${pointers[1]} expanded from x.archive.md frame L${frames[1]!.line}\n`);

  // No pointer: --archived is the plain body.
  const plain = await run(["show", f.path, "3", "--archived"]);
  expect(plain.code).toBe(0);
  expect(plain.stdout).toBe((await run(["show", f.path, "3", "--body-only"])).stdout);

  // The --label form keeps its meaning.
  expect((await run(["show", f.path, "1", "--label", "验收判据", "--archived"])).code).not.toBe(2);
});

test.skipIf(!archiveWrites)("show --archived with a missing frame exits 3 and points at W278", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  unlinkSync(f.archive);
  const shown = await run(["show", f.path, "2", "--archived"]);
  expect(shown.code).toBe(3);
  expect(shown.stdout).toBe("");
  expect(shown.stderr).toContain("W278");
});

test.skipIf(!archiveWrites)("show --json archivedEvidence", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  const json = JSON.parse((await run(["show", f.path, "2", "--json"])).stdout);
  const frames = parseArchive(Buffer.from(read(f.archive))).frames;
  const pointers = markerLines(read(f.path));
  expect(json.archivedEvidence).toEqual([
    { file: "x.archive.md", sha256: frames[0]!.sha256, lines: 4, bytes: Buffer.byteLength(ROUNDS2.slice(1, 5).join("\n")), line: pointers[0] },
    { file: "x.archive.md", sha256: frames[1]!.sha256, lines: 1, bytes: Buffer.byteLength(ROUNDS2[10]!), line: pointers[1] },
  ]);
  // The payload is not inlined.
  expect(JSON.stringify(json.archivedEvidence)).not.toContain("步骤 a");
  expect(JSON.parse((await run(["show", f.path, "3", "--json"])).stdout).archivedEvidence).toBeUndefined();
});

test("find hits section frames with id null and section title", async () => {
  const f = fresh(canonical);
  writeFileSync(f.archive, archiveText([
    { kind: "section", key: "s-0123456789ab", date: "2026-12-01", title: "复核记录", payload: ["旧的 zeta 记录", "第二行"] },
    { kind: "evidence", key: "2", date: "2026-12-01", label: "第一轮复核", blocks: 1, payload: ["**第一轮复核**：zeta 证据"] },
  ]));
  const json = JSON.parse((await run(["find", f.path, "zeta", "--json"])).stdout);
  const hits = json.matches.filter((match: { where: string }) => match.where === "archive-file");
  expect(hits).toHaveLength(2);
  expect(hits[0]).toMatchObject({ id: null, section: "复核记录", kind: "section", file: "x.archive.md", text: "旧的 zeta 记录" });
  expect(hits[1]).toMatchObject({ id: "2", kind: "evidence", file: "x.archive.md" });
  expect(hits[1].section).toBeUndefined();
  const text = (await run(["find", f.path, "zeta"])).stdout;
  expect(text).not.toContain("#null");
  expect(text).toContain("「复核记录」");
});

test.skipIf(!archiveWrites)("hand-deleted pointer surfaces as W279", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  const lines = read(f.path).split("\n");
  const first = markerLines(lines.join("\n"))[0]!;
  const gone = lines[first - 1]!;
  lines.splice(first - 2, 2);
  writeFileSync(f.path, lines.join("\n"));
  const json = await checkJson(f.path);
  const w279 = codes(json.diagnostics.warnings, "W279");
  expect(w279).toHaveLength(1);
  const sha16 = /sha256=([0-9a-f]{16})/.exec(gone)![1]!;
  expect(json.archive.orphanFrames).toEqual([{ kind: "evidence", key: "2", sha16 }]);
  expect(w279[0].message).toContain(sha16);
  expect(STRICT_EXEMPT_WARNINGS.has("W279")).toBe(true);
  const strict = await run(["check", f.path, "--strict"]);
  expect(strict.code).toBe(0);
  expect(strict.stdout).toContain("W279");
});

test.skipIf(!archiveWrites)("restored frame is not an orphan", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  await apply(f.path, ["2", "--from-archive"]);
  expect(read(f.path)).toBe(with2());
  const json = await checkJson(f.path);
  expect(codes(json.diagnostics.warnings, "W279")).toEqual([]);
  expect(json.archive.orphanFrames).toEqual([]);
});

test.skipIf(!archiveWrites)("frames referenced from a body frame or kept body are not orphans", async () => {
  const closed = fresh(with2());
  await moveOld(closed.path);
  expect((await run(["close", closed.path, "2", "--status", "已修", "--criteria", "ok"])).code).toBe(0);
  const json = await checkJson(closed.path);
  expect(json.archive.orphanFrames).toEqual([]);
  expect(codes(json.diagnostics.warnings, "W278")).toEqual([]);

  const kept = fresh(with2());
  await moveOld(kept.path);
  expect((await run(["close", kept.path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"])).code).toBe(0);
  const keptJson = await checkJson(kept.path);
  expect(keptJson.archive.orphanFrames).toEqual([]);
  // An evidence marker inside a kept-body payload is legal (§7, first-draft S5).
  expect(codes(keptJson.diagnostics.warnings, "W278")).toEqual([]);
});

test("criteria frames: open id or rewritten cell is not an orphan", async () => {
  const moved = canonical.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |", "| 5 | 决定不改 | | 支持 IE11 | 1 条判据（全文已外移） |");
  const f = fresh(moved);
  writeFileSync(f.archive, archiveText([
    { kind: "criteria", key: "3", date: "2026-12-01", payload: ["含 3 个连续空行"] },
    { kind: "criteria", key: "1", date: "2026-12-01", payload: ["`a1b2c3d`：连续 3 轮 12/12"] },
    { kind: "criteria", key: "5", date: "2026-12-01", payload: ["产品裁决：只支持常青浏览器"] },
    { kind: "body", key: "1", date: "2026-12-01", payload: ["**现象**：闪烁。"] },
  ]));
  const json = await checkJson(f.path);
  // Round 74: [] once on Windows (passed on four other Windows runs); the message carries what check saw.
  expect(json.archive.orphanFrames, JSON.stringify({ archive: json.archive, warnings: json.diagnostics.warnings })).toEqual([{ kind: "criteria", key: "5", sha16: payloadSha(["产品裁决：只支持常青浏览器"]).slice(0, 16) }]);
  expect(codes(json.diagnostics.warnings, "W279")).toHaveLength(1);
});

// Round 74: the test above failed twice on real Windows. NTFS file ids are
// 64-bit and a plain stat returns them as a double, so x.md and x.archive.md,
// created side by side, could share one Number `ino`; the ledger then looked
// hard-linked to its own archive and check silently read no frames. This
// preload models that: Number inodes keep only bits a double cannot tell
// apart, bigint inodes stay exact.
const LOSSY_INO = "data:text/javascript," + encodeURIComponent([
  `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";`,
  `const lossy = (s) => { if (s && typeof s.ino === "number") s.ino = Number((0x7ff0n << 48n) | (BigInt(s.ino) & 0x3ffn)); return s; };`,
  `for (const name of ["lstatSync", "statSync", "fstatSync"]) { const real = fs[name]; fs[name] = function (target, options) { const s = real.call(this, target, options); return options?.bigint ? s : lossy(s); }; }`,
  `syncBuiltinESMExports();`,
].join("\n"));
const lossyRun = (...args: string[]) => spawnSync("node", ["--import", LOSSY_INO, built("bin/issuemd.js"), ...args], { encoding: "utf8" });

test("criteria frames: an orphan is found when the ledger and archive share a lossy Number inode", () => {
  const moved = canonical.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |", "| 5 | 决定不改 | | 支持 IE11 | 1 条判据（全文已外移） |");
  const f = fresh(moved);
  writeFileSync(f.archive, archiveText([{ kind: "criteria", key: "5", date: "2026-12-01", payload: ["产品裁决：只支持常青浏览器"] }]));
  const result = lossyRun("check", f.path, "--json");
  const json = JSON.parse(result.stdout);
  expect(json.archive.orphanFrames, result.stderr).toEqual([{ kind: "criteria", key: "5", sha16: payloadSha(["产品裁决：只支持常青浏览器"]).slice(0, 16) }]);
  expect(codes(json.diagnostics.warnings, "W279")).toHaveLength(1);
});

test.skipIf(!archiveWrites)("a backed-up body is restored when the ledger and archive share a lossy Number inode", () => {
  const f = fresh(canonical);
  expect(lossyRun("close", f.path, "2", "--status", "已修", "--criteria", "ok").status).toBe(0);
  const reopen = lossyRun("reopen", f.path, "2");
  expect(reopen.stderr).not.toContain("several names");
  expect(reopen.status).toBe(0);
  expect(read(f.path)).toContain("### Issue 2:");
});

test("W278 for evidence marker outside open bodies", async () => {
  const stray = "<!-- issuemd:archived kind=evidence key=2 sha256=0123456789abcdef -->";
  const text = canonical.replace("## 附录\n", `## 附录\n\n${stray}\n`);
  const line = text.split("\n").indexOf(stray) + 1;
  const stdin = checkLedger(text, "-");
  expect(codes(stdin.warnings, "W278")).toEqual([expect.objectContaining({ line, id: "2" })]);
  expect(codes(stdin.warnings, "W278")[0]!.message).toContain("outside");
  const f = fresh(text);
  expect(codes((await checkJson(f.path)).diagnostics.warnings, "W278").map((warning: { line: number }) => warning.line)).toEqual([line]);
  const spawned = checkStdin(text, "--json");
  expect(codes(JSON.parse(spawned.stdout).diagnostics.warnings, "W278")).toHaveLength(1);

  // In another issue's body it is misplaced too.
  const other = with2().replace("**验收判据**：2000 行滚动", `${stray}\n**验收判据**：2000 行滚动`);
  expect(codes(checkLedger(other, "-").warnings, "W278")).toHaveLength(1);
});

test.skipIf(!archiveWrites)("W278: duplicate in-place marker is reported without an archive file (stdin)", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  const lines = read(f.path).split("\n");
  const first = markerLines(lines.join("\n"))[0]!;
  lines.splice(first, 0, "", lines[first - 2]!, lines[first - 1]!);
  const text = lines.join("\n");
  const w278 = codes(checkLedger(text, "-").warnings, "W278");
  expect(w278).toHaveLength(1);
  expect(w278[0]!.message).toContain("appears 2 times");
});

test.skipIf(!archiveWrites)("W278: in-place marker whose frame is missing or ambiguous", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  const pointers = markerLines(read(f.path));
  unlinkSync(f.archive);
  const missing = codes((await checkJson(f.path)).diagnostics.warnings, "W278");
  // One cause, one warning: it stands at the first marker and counts them all (round 27).
  expect(missing).toMatchObject([{ line: pointers[0], ids: ["2"], message: expect.stringContaining(`${pointers.length} archive pointer(s)/marker(s) (#2) lead into`) }]);

  const g = fresh(with2());
  await moveOld(g.path);
  // Replace the archive by one whose frames do not match the markers' sha.
  writeFileSync(g.archive, archiveText([{ kind: "evidence", key: "2", date: "2026-12-01", label: "x", blocks: 1, payload: ["other"] }]));
  const gone = codes((await checkJson(g.path)).diagnostics.warnings, "W278");
  expect(gone).toHaveLength(2);
  expect(gone[0].message).toContain("no evidence frame");
});

test("W278: criteria marker on an open id", () => {
  const marker = "<!-- issuemd:archived kind=criteria key=2 sha256=0123456789abcdef -->";
  const text = canonical.replace("## 附录\n", `## 附录\n\n${marker}\n`);
  const w278 = codes(checkLedger(text, "-").warnings, "W278");
  expect(w278).toHaveLength(1);
  expect(w278[0]).toMatchObject({ id: "2" });
  expect(w278[0]!.message).toContain("open");
});

test.skipIf(!archiveWrites)("W277 anchors on the first in-place marker when 附录 has no pointer", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  writeFileSync(f.archive, read(f.archive) + "torn tail\n");
  const w277 = codes((await checkJson(f.path)).diagnostics.warnings, "W277");
  expect(w277.length).toBeGreaterThan(0);
  expect(w277[0].line).toBe(markerLines(read(f.path))[0]);
});

test.skipIf(!archiveWrites)("size.archivedOut counts markers", async () => {
  const f = fresh(with2());
  expect((await checkJson(f.path)).size.archivedOut).toEqual({ evidence: 0, section: 0, criteria: 0, closeNote: 0 });
  await moveOld(f.path);
  expect((await checkJson(f.path)).size.archivedOut).toEqual({ evidence: 2, section: 0, criteria: 0, closeNote: 0 });
});

// ---- review fixes ----------------------------------------------------------

test.skipIf(!archiveWrites)("restored evidence that later closed into a body frame is not an orphan", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  await apply(f.path, ["2", "--from-archive"]);
  expect((await run(["close", f.path, "2", "--status", "已修", "--criteria", "ok"])).code).toBe(0);
  const json = await checkJson(f.path);
  expect(json.archive.orphanFrames).toEqual([]);
  expect(codes(json.diagnostics.warnings, "W279")).toEqual([]);
});

test.skipIf(!archiveWrites)("close then reopen with evidence pointers: no W278, no W279, still readable", async () => {
  const f = fresh(with2());
  const before = (await run(["show", f.path, "2", "--body-only"])).stdout;
  await moveOld(f.path);
  expect((await run(["close", f.path, "2", "--status", "已修", "--criteria", "ok"])).code).toBe(0);
  const reopened = await run(["reopen", f.path, "2"]);
  expect(reopened.code).toBe(0);
  expect(markerLines(read(f.path))).toHaveLength(2);
  const json = await checkJson(f.path);
  expect(json.archive.orphanFrames).toEqual([]);
  expect(codes(json.diagnostics.warnings, "W278")).toEqual([]);
  expect(codes(json.diagnostics.warnings, "W279")).toEqual([]);
  // reopen adds its own **关闭时判据** note; the moved rounds read back verbatim.
  // The table's `ok` differs from the body, so reopen promotes it and keeps
  // the old criteria as history (round 39 §12-2, #237).
  const shown = await run(["show", f.path, "2", "--archived"]);
  expect(shown.code).toBe(0);
  const promoted = before.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：ok\n\n**重开前的验收条件**：重启后保持上次宽度。");
  expect(shown.stdout.startsWith(promoted.trimEnd())).toBe(true);
});

test.skipIf(!archiveWrites)("a stray evidence marker is reported once, not also as a missing frame", async () => {
  const f = fresh(with2());
  await moveOld(f.path);
  const text = read(f.path);
  const marker = text.split("\n")[markerLines(text)[0]! - 1]!;
  // Copy the marker into #4's body: misplaced, and its frame does exist.
  const stray = text.replace("**验收判据**：2000 行滚动", `${marker.replace(/sha256=[0-9a-f]{16}/, "sha256=0123456789abcdef")}\n**验收判据**：2000 行滚动`);
  writeFileSync(f.path, stray);
  const w278 = codes((await checkJson(f.path)).diagnostics.warnings, "W278");
  expect(w278).toHaveLength(1);
  expect(w278[0].message).toContain("#4's body");
});

test("show --occurrence without --label is refused with --archived or --body-only", async () => {
  const f = fresh(with2());
  expect((await run(["show", f.path, "2", "--archived", "--occurrence", "1"])).code).toBe(2);
  expect((await run(["show", f.path, "2", "--body-only", "--occurrence", "1"])).code).toBe(2);
});
