import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame, type FrameInput } from "../../src/archive-file.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const root = tempDir("issuemd-round43-unclaimed-");
const date = "2026-12-04";
let serial = 0;
function fixture(ledger = canonical, frames: readonly FrameInput[] = []) {
  const dir = join(root, String(++serial));
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  const archive = join(dir, "ledger.archive.md");
  writeFileSync(path, ledger);
  if (frames.length) writeFileSync(archive,
    [ARCHIVE_HEADER("ledger.md"), ...frames.map(serializeArchiveFrame)].map(lines => lines.join("\n")).join("\n\n") + "\n");
  return { path, archive };
}
const sha16 = (frame: FrameInput) => payloadSha(frame.payload).slice(0, 16);
const identity = (frame: FrameInput) => ({ kind: frame.kind, key: frame.key, sha16: sha16(frame) });
const marker = (frame: FrameInput) => `<!-- issuemd:archived kind=${frame.kind} key=${frame.key} sha256=${sha16(frame)} -->`;
const round = ["**第一轮复核（2026-11-01）**：仍可复现。", "", "完整原文。"];
const evidence: FrameInput = { kind: "evidence", key: "2", date, payload: round, blocks: 1, label: "第一轮复核（2026-11-01）" };
const section: FrameInput = { kind: "section", key: "s-abcdef123456", date, title: "试验", payload: ["整节原文。"] };
function openEvidence(text: string) { return canonical.replace("\n### Issue 3:", `\n${text}\n\n### Issue 3:`); }
async function check(path: string, strict = false) {
  const result = await run(["check", path, "--json", ...(strict ? ["--strict"] : [])]);
  return { code: result.code, report: JSON.parse(result.stdout) };
}

test("unclaimed evidence and sections still present in the ledger are advisory", async () => {
  const f = fixture(openEvidence(round.join("\n")) + "\n## 试验\n\n整节原文。\n", [evidence, section]);
  const { code, report } = await check(f.path, true);
  expect(code).toBe(0);
  expect(report.archive).toEqual({ orphanFrames: [], unclaimedFrames: [identity(evidence), identity(section)] });
  const messages = report.warnings.filter((item: { code: string }) => item.code === "W288").map((item: { message: string }) => item.message).join("\n");
  expect(messages).toContain(sha16(evidence));
  expect(messages).toContain(sha16(section));
  expect(messages).toContain("restored, or left by an interrupted write");
});

test.skipIf(!archiveWrites)("a close interrupted after publishing its body leaves an unclaimed matching frame; reopen does too", async () => {
  const f = fixture();
  expect((await run(["close", f.path, "2"])).code).toBe(0);
  const frame = parseArchive(readFileSync(f.archive)).frames.find(item => item.kind === "body")!;
  const expected = [{ kind: "body", key: "2", sha16: frame.sha256.slice(0, 16) }];
  expect((await check(f.path)).report.archive.unclaimedFrames).toEqual([]);
  expect((await run(["reopen", f.path, "2"])).code).toBe(0);
  expect((await check(f.path)).report.archive.unclaimedFrames).toEqual(expected);
  writeFileSync(f.path, canonical);
  expect((await check(f.path, true)).report.archive.unclaimedFrames).toEqual(expected);
});

test.skipIf(!archiveWrites)("a matching open body under another id, an actual pointer, and criteria payloads do not report W288", async () => {
  const f = fixture();
  expect((await run(["close", f.path, "2"])).code).toBe(0);
  const payload = parseArchive(readFileSync(f.archive)).frames.find(item => item.kind === "body")!.payload;
  const body: FrameInput = { kind: "body", key: "2", date, payload };
  const other: FrameInput = { ...body, key: "3" };
  const criteria: FrameInput = { kind: "criteria", key: "2", date, payload: ["**验收判据**：重启后保持上次宽度。"] };
  const g = fixture(canonical + `\n${marker(body)}\n`, [body, other, criteria]);
  expect((await check(g.path)).report.archive.unclaimedFrames).toEqual([]);
});

test("a marker quoted inside a backup still protects the claim, and restored backup text is not a W288", async () => {
  const carrier: FrameInput = { kind: "body", key: "5", date, payload: ["### Issue 5: 备份", "", marker(evidence), "", ...section.payload] };
  const f = fixture(openEvidence(round.join("\n")), [evidence, section, carrier]);
  expect((await check(f.path)).report.archive).toEqual({ orphanFrames: [], unclaimedFrames: [] });
});

test("many orphan candidates retain live, backup-only and cross-frame distinctions", async () => {
  const live = { ...section, payload: ["shared", "live"] };
  const backup = { ...evidence, payload: ["shared", "backup"] };
  const orphan = { ...evidence, payload: ["shared", "split"] };
  const prefix: FrameInput = { kind: "body", key: "8", date, payload: ["shared", "backup", "shared"] };
  const suffix: FrameInput = { kind: "body", key: "9", date, payload: ["split"] };
  const misses = Array.from({ length: 32 }, (_, i) => ({ ...evidence, payload: ["shared", `missing ${i}`] }));
  const file = fixture(openEvidence("shared\nlive"), [orphan, prefix, live, backup, ...misses, suffix]);
  const { report } = await check(file.path);
  expect(report.archive).toEqual({ orphanFrames: [orphan, ...misses].map(identity), unclaimedFrames: [identity(live)] });
});

test("an expunged evidence frame remains history even if its text still stands", async () => {
  const retired: FrameInput = { ...evidence, key: "1" };
  const ledger = openEvidence(round.join("\n")).replace("\n## 怎么用", "\n<!-- issuemd:expunged: 1 -->\n\n## 怎么用");
  const f = fixture(ledger.split("\n").filter(line => !line.startsWith("| 1 | ")).join("\n"), [retired]);
  expect((await check(f.path)).report.archive).toEqual({ orphanFrames: [], unclaimedFrames: [] });
});

test("a close-note frame still inline is unclaimed, unlike a frame reached by a close-note pointer", async () => {
  const payload = serializeCloseNote("1", date, 1, ["复核正文仍在。"]);
  const note: FrameInput = { kind: "close-note", key: "1.1", date, payload };
  const f = fixture(canonical + "\n" + payload.join("\n") + "\n", [note]);
  expect((await check(f.path, true)).report.archive.unclaimedFrames).toEqual([identity(note)]);
  writeFileSync(f.path, canonical + `\n**外移记录**：已外移。\n${marker(note)}\n`);
  expect((await check(f.path)).report.archive.unclaimedFrames).toEqual([]);
});

test("a close-note pointer inside backed-up text counts as a claim", async () => {
  const payload = serializeCloseNote("1", date, 1, ["报告正文。"]);
  const note: FrameInput = { kind: "close-note", key: "1.1", date, payload };
  const backup: FrameInput = { kind: "body", key: "5", date, payload: ["备份正文。", marker(note)] };
  const f = fixture(canonical + "\n" + payload.join("\n") + "\n", [note, backup]);
  expect((await check(f.path)).report.archive).toEqual({ orphanFrames: [], unclaimedFrames: [] });
});

test("archive-aware show and list do not inherit check-only W288", async () => {
  const payload = serializeCloseNote("1", date, 1, ["已外移的复核。"]);
  const note: FrameInput = { kind: "close-note", key: "1.1", date, payload };
  const f = fixture(openEvidence(round.join("\n")) + `\n**外移记录**：已外移。\n${marker(note)}\n`, [note, evidence]);
  expect((await check(f.path)).report.archive.unclaimedFrames).toEqual([identity(evidence)]);
  for (const args of [["show", f.path, "1"], ["list", f.path, "--all", "--with-body"]]) {
    const result = await run([...args, "--json"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("已外移的复核。");
    expect(result.stdout).not.toContain("W288");
  }
});
