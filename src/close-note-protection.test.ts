import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { parseLedger } from "./ledger.js";
import { closeNotesPreserved, closeNoteProtectedLines } from "./close-note-protection.js";
import { checkParsedLedger } from "./ledger-check.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-note-protection-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
function fixture(text: string) { const path = join(dir, `${++seq}.md`); writeFileSync(path, text); return path; }
const frame = (id: string, text = "reviewed #999") => `### 关闭复核记录 #${id}（2026-11-30）\n<!-- issuemd:close-note:v1 key=${id}.1 lines=1 -->\n~~~\n${text}\n~~~\n<!-- issuemd:close-note:end -->\n`;
const withNote = (note: string) => `${canonical.trimEnd()}\n\n${note}`;

test("show exposes visible notes and complete history", async () => {
  const path = fixture(withNote(frame("1")));
  const result = await run(["show", path, "1", "--json"]);
  expect(result.code).toBe(0);
  const view = JSON.parse(result.stdout);
  expect(view.closeNotesComplete).toBe(true);
  expect(view.closeNotes).toEqual([expect.objectContaining({ key: "1.1", date: "2026-11-30", text: "reviewed #999", line: expect.any(Number) })]);
});

test("hidden history is diagnosed even when canonical sections are missing", async () => {
  const path = fixture(`# broken\n\n<!--\n${frame("1")}-->\n`);
  const result = await run(["check", path, "--json"]);
  const report = JSON.parse(result.stdout);
  expect(report.errors.some((d: {code:string}) => d.code === "E120")).toBe(true);
  expect(report.warnings).toContainEqual(expect.objectContaining({ code: "W273", id: "1" }));
});

test("automatic allocation skips an orphan note owner immediately above the maximum row", async () => {
  const path = fixture(withNote(frame("21")));
  const result = await run(["new", path, "--title", "next issue"]);
  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("22");
  expect(readFileSync(path, "utf8")).toContain(frame("21"));
});

test("show marks a hidden note incomplete", async () => {
  const path = fixture(withNote(`<!--\n${frame("1")}-->\n`));
  const result = await run(["show", path, "1", "--json"]);
  expect(result.code).toBe(0);
  const view = JSON.parse(result.stdout);
  expect(view.closeNotes).toEqual([]);
  expect(view.closeNotesComplete).toBe(false);
  expect(view.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W273", id: "1" }));
});

test("unknown note owner blocks automatic and explicit allocation", async () => {
  const source = withNote(frame("1").replace("#1（", "（").replace("key=1.1", "key=?.1"));
  const path = fixture(source);
  for (const args of [["new", path, "--title", "next issue"], ["new", path, "--title", "next issue", "--id", "21"]]) {
    const result = await run(args);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("W273");
    expect(readFileSync(path, "utf8")).toBe(source);
  }
});

test("orphan note owner cannot be explicitly reused", async () => {
  const path = fixture(withNote(frame("21")));
  const before = readFileSync(path, "utf8");
  const result = await run(["new", path, "--title", "new issue", "--id", "21"]);
  expect(result.code).not.toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("show marks history incomplete when its owner has overlapping rows", async () => {
  const duplicate = canonical.replace("| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |", "| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 1 | 已修 | P3 | 重复 | ok |");
  const path = fixture(`${duplicate.trimEnd()}\n\n${frame("1")}`);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.closeNotesComplete).toBe(false);
});

test("show marks repeated IDs within one row incomplete", async () => {
  const source = withNote(frame("1")).replace("| 1 | 已修 | P3 | 登录页闪烁", "| 1, 1 | 已修 | P3 | 登录页闪烁");
  const path = fixture(source);
  const result = await run(["show", path, "1", "--json"]);
  expect(JSON.parse(result.stdout).closeNotesComplete).toBe(false);
});

test("adopt cannot assign an orphan note to a newly migrated row", async () => {
  const path = fixture(withNote(frame("21")) + "\n## 待处理\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 21 | 未决 | P2 | legacy |\n");
  const before = readFileSync(path, "utf8");
  expect((await run(["adopt", path])).code).not.toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("adopt refuses any source structural error when note signatures exist", async () => {
  const source = withNote(frame("1")).replace("## 正文", "## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | another issue | ok |\n\n## 正文");
  const path = fixture(source);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("结构");
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("adopt remains a no-op on an unchanged orphan history", async () => {
  const source = withNote(frame("21"));
  const path = fixture(source);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("adopt refuses an ambiguous existing owner across canonical and legacy rows", async () => {
  const source = withNote(frame("1")) + "\n## 待处理\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | another issue |\n";
  const path = fixture(source);
  expect((await run(["adopt", path])).code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("reopen preserves an adjacent note and its bytes", async () => {
  const path = fixture(withNote(frame("1")));
  const result = await run(["reopen", path, "1"]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(frame("1"));
  const show = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(show.closeNotes[0].key).toBe("1.1");
});

test.each(["reopen", "prune"])("%s refuses a note adjacent to a legacy archive with no proven end", async (command) => {
  const path = fixture(withNote(`### #1 登录页闪烁（已关闭，正文保留）\nlegacy payload\n${frame("1")}`));
  const before = readFileSync(path, "utf8");
  const snapshot = JSON.parse((await run(["show", path, "1", "--json"])).stdout).snapshot;
  const args = command === "prune" ? [command, path, "1", "--confirm", "--if-unchanged", snapshot] : [command, path, "1"];
  expect((await run(args)).code).not.toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a malformed owner is reserved and reported", async () => {
  const path = fixture(withNote(frame("21").replace("key=21.1", "key=22.1")));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W273", id: "21" }));
  expect((await run(["new", path, "--title", "new issue", "--id", "22"])).code).not.toBe(0);
});

test("an unrelated body edit preserves an unchanged hidden note", async () => {
  const hidden = `<!--\n${frame("1")}-->\n`;
  const path = fixture(withNote(hidden));
  const body = fixture("**现象**：changed\n\n**验收判据**：ok\n");
  const result = await run(["body", path, "2", "--body-file", body]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(hidden);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.closeNotesComplete).toBe(false);
});

test("ambiguous legacy archive changes before a damaged signature are refused", () => {
  const source = withNote(`### #1 登录页闪烁（已关闭，正文保留）\nlegacy payload\n${frame("1")}`);
  const changed = source.replace("legacy payload", "changed payload");
  expect(closeNotesPreserved(parseLedger(source), parseLedger(changed))).toBe(false);
});

test("a changed mask cannot expose a previously hidden note", () => {
  const source = withNote(`<!--\n${frame("1")}-->\n`);
  const changed = source.replace("<!--\n### 关闭复核记录", "    \n### 关闭复核记录");
  expect(closeNotesPreserved(parseLedger(source), parseLedger(changed))).toBe(false);
});

test("sync fix-hashes preserves note bytes while repairing unrelated prose", async () => {
  const note = frame("1", "hash abcdef123456 and #21");
  const path = fixture(withNote(note).replace("侧栏固定 240px", "侧栏固定 240px abcdef123456"));
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(result.code).toBe(0);
  const content = readFileSync(path, "utf8");
  expect(content).toContain("`abcdef123456`");
  expect(content).toContain(note);
});

test("a close-note comment followed by prose and another comment does not hide diagnostics", async () => {
  const text = "<!-- issuemd:close-note:v1 key=?.1 --> 见本台账 #21 abcdef123456 <!-- note -->";
  const path = fixture(withNote(text + "\n"));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "21" }));
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W202", message: expect.stringContaining("abcdef123456") }));
});

test("a v3 tail hidden in a fence cannot suppress a visible payload hash", async () => {
  const archive = ["### #1 old（已关闭，正文保留）", "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->", "<!-- issuemd:kept-body:lines:3 -->", "### Ordinary heading", "abcdef123456", "```", "", "<!-- issuemd:kept-body:end -->", "```"].join("\n");
  const path = fixture(withNote(archive + "\n" + frame("5")));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W202", message: expect.stringContaining("abcdef123456") }));
});

test("ordinary mention of close notes does not hide later prose references", async () => {
  const path = fixture(withNote("说明关闭复核记录的使用方法。\n\n见本台账 #21\n"));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "21" }));
});

test("inline end-marker text in a counted frame cannot terminate its protected range", () => {
  const source = frame("1", "first mentions issuemd:close-note:end inline\n见本台账 #21").replace("lines=1", "lines=2");
  const ledger = parseLedger(withNote(source));
  const payloadLine = ledger.lines.findIndex((line) => line === "见本台账 #21") + 1;
  expect(closeNoteProtectedLines(ledger).has(payloadLine)).toBe(true);
});

test("unrelated appendix prose still reserves its referenced id before damaged history", async () => {
  const note = frame("1", "damaged").replaceAll("~~~\n", "");
  const path = fixture(withNote(`见本台账 #21\n\n${note}`));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "21" }));
});

test("an orphan end marker does not swallow preceding prose", async () => {
  const path = fixture(withNote("见本台账 #21 abcdef123456\n<!-- issuemd:close-note:end -->\n"));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "21" }));
});

test("fix-hashes refuses W273 even if payload introduces another appendix", async () => {
  const note = frame("1", "first\n## 附录\nabcdef123456").replace("lines=1", "lines=3").replaceAll("~~~\n", "");
  const source = withNote(note).replace("侧栏固定 240px", "侧栏固定 240px 123456abcdef");
  const path = fixture(source);
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("W273");
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("unbounded damaged payload remains searchable but blocks hash repair", async () => {
  const note = frame("1", "见本台账 #21 abcdef123456").replaceAll("~~~\n", "");
  const path = fixture(withNote(note).replace("侧栏固定 240px", "侧栏固定 240px 123456abcdef"));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "21" }));
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W202", message: expect.stringContaining("abcdef123456") }));
  const repaired = await run(["sync", path, "--fix-hashes"]);
  expect(repaired.code).toBe(3);
  expect(repaired.stderr).toContain("W273");
  expect(readFileSync(path, "utf8")).toContain(note);
  expect(readFileSync(path, "utf8")).toContain("240px 123456abcdef");
});

test("frozen note payload does not reserve a prose reference", async () => {
  const path = fixture(withNote(frame("1", "见本台账 #21 的复核结论")));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings.filter((warning: {code:string, id?:string}) => warning.code === "W271" && warning.id === "21")).toEqual([]);
  const result = await run(["new", path, "--title", "next issue"]);
  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("21");
});

test("unrelated edit keeps BOM CRLF no-final-newline and note bytes", async () => {
  const source = "﻿" + withNote(frame("1")).trimEnd().replace(/\n/g, "\r\n");
  const path = fixture(source);
  const result = await run(["rename", path, "2", "changed title"]);
  expect(result.code).toBe(0);
  const output = readFileSync(path, "utf8");
  expect(output.startsWith("﻿")).toBe(true);
  expect(output.endsWith("\n")).toBe(false);
  expect(output.replace(/\r\n/g, "")).not.toContain("\n");
  expect(output).toContain(frame("1").trimEnd().replace(/\n/g, "\r\n"));
});

test.each(["legacy", "v2", "v3"]) ("prune preserves notes on both sides of a %s archive", async (version) => {
  const header = "### #1 登录页闪烁（已关闭，正文保留）\n";
  const payload = "archived body";
  const archive = version === "legacy" ? `${header}${payload}\n<!-- issuemd:kept-body:end -->\n` : version === "v2"
    ? `${header}<!-- issuemd:kept-body:v2 -->\n<!-- issuemd:kept-body:start -->\n${payload}\n<!-- issuemd:kept-body:end -->\n`
    : `${header}<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:start -->\n<!-- issuemd:kept-body:lines:1 -->\n${payload}\n\n<!-- issuemd:kept-body:end -->\n`;
  const beforeNote = frame("5", "before");
  const afterNote = frame("1", "after");
  const path = fixture(withNote(`${beforeNote}\n${archive}\n${afterNote}`));
  const before = readFileSync(path, "utf8");
  const reopenPath = fixture(before);
  const reopened = await run(["reopen", reopenPath, "1"]);
  if (version !== "legacy") expect(reopened.code).toBe(0);
  const reopenOutput = readFileSync(reopenPath, "utf8");
  if (reopened.code !== 0) expect(reopenOutput).toBe(before);
  else {
    expect(reopenOutput).toContain(beforeNote);
    expect(reopenOutput).toContain(afterNote);
  }
  const snapshot = JSON.parse((await run(["show", path, "1", "--json"])).stdout).snapshot;
  const result = await run(["prune", path, "1", "--confirm", "--if-unchanged", snapshot]);
  if (version !== "legacy") expect(result.code).toBe(0);
  if (result.code !== 0) {
    expect(readFileSync(path, "utf8")).toBe(before);
  } else {
    const output = readFileSync(path, "utf8");
    expect(output).toContain(beforeNote);
    expect(output).toContain(afterNote);
    expect(output).not.toContain(payload);
  }
});

test("2000 legacy archives with one note signature scan promptly", () => {
  const archives = Array.from({ length: 2000 }, (_, i) => `### #${i + 1} old（已关闭，正文保留）\nold\n<!-- issuemd:kept-body:end -->`).join("\n");
  const ledger = parseLedger(`# ledger\n## 附录\n${archives}\n${frame("1")}`);
  const start = performance.now();
  closeNoteProtectedLines(ledger);
  expect(performance.now() - start).toBeLessThan(200);
});

test("8000 orphan markers are scanned within a generous linear-time budget", () => {
  const make = (n: number) => parseLedger(`# ledger\n## 附录\n${"<!-- issuemd:close-note:end -->\n".repeat(n)}`);
  const small = make(4000);
  const large = make(8000);
  const start = performance.now();
  expect(closeNoteProtectedLines(small).size).toBe(4000);
  const elapsedSmall = performance.now() - start;
  const next = performance.now();
  expect(closeNoteProtectedLines(large).size).toBe(8000);
  const elapsedLarge = performance.now() - next;
  expect(elapsedLarge).toBeLessThan(800);
  expect(elapsedLarge).toBeLessThan(Math.max(100, elapsedSmall * 4));
});

test("E120 with 4000 archives and no note signatures returns promptly", () => {
  const archives = Array.from({ length: 4000 }, (_, i) => `### #${i + 1} old（已关闭，正文保留）\nold\n<!-- issuemd:kept-body:end -->`).join("\n");
  const ledger = parseLedger(`# broken\n## 附录\n${archives}\n`);
  const start = performance.now();
  const report = checkParsedLedger(ledger, "broken.md");
  expect(report.errors.some((error) => error.code === "E120")).toBe(true);
  expect(performance.now() - start).toBeLessThan(500);
});

test("without note signatures adopt reaches the candidate bare CR check", async () => {
  const path = fixture(canonical.replace("侧栏固定 240px", "侧栏固定\r 240px"));
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("candidate containing a bare CR");
});

test("body dry-run refuses a bare CR before LF and leaves ledger unchanged", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：hello\r\r\n\n**验收判据**：ok\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "2", "--body-file", body, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("body input cannot introduce a bare CR into candidate", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：hello\rworld\n\n**验收判据**：ok\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "2", "--body-file", body]);
  expect(result.code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("adopt refuses a bare CR without rewriting any bytes", async () => {
  const source = withNote(frame("1", "review\r")).replace(/\n/g, "\r\n");
  const path = fixture(source);
  for (const args of [["adopt", path, "--dry-run"], ["adopt", path]]) {
    const result = await run(args);
    expect(result.code).toBe(2);
    expect(readFileSync(path, "utf8")).toBe(source);
  }
});

test("body edit cannot hide an existing note with an unclosed comment", async () => {
  const path = fixture(withNote(frame("1")));
  const body = fixture("**现象**：changed\n\n**验收判据**：ok\n\n<!--\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "2", "--body-file", body]);
  expect(result.code).not.toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});
