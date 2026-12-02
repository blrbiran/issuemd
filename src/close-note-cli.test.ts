import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-note-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
function fixture(content = canonical) { const path = join(dir, `${++seq}.md`); writeFileSync(path, content); return path; }

test("close with note preserves criteria and exposes the review record", async () => {
  const path = fixture();
  const result = await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--drop-body"]);
  expect(result.code).toBe(0);
  const show = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(show.criteria).toBe("重启后保持上次宽度。");
  expect(show.closeNotes).toEqual([expect.objectContaining({ key: "2.1", text: "reviewed" })]);
});

test("rejects invalid note input without changing the ledger", async () => {
  for (const text of ["", "  ", "a\nb", "a\rb", "a b", "a\u0001b", "x".repeat(16385)]) {
    const path = fixture();
    expect((await run(["close", path, "2", "--status", "已修", "--note", text, "--drop-body"])).code).toBe(2);
    expect(readFileSync(path, "utf8")).toBe(canonical);
  }
  const path = fixture();
  const notePath = fixture("﻿first\r\nsecond\n");
  expect((await run(["close", path, "2", "--status", "已修", "--note-file", notePath, "--drop-body"])).code).toBe(0);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).closeNotes[0].text).toBe("first\nsecond");
});

test("note-file keeps literal labels, headings and fences as payload", async () => {
  const path = fixture();
  const payload = "**验收判据**：literal\n### Issue 42: example\n~~~~~\n<!-- issuemd:close-note:end -->";
  const input = fixture(payload);
  expect((await run(["close", path, "2", "--status", "已修", "--note-file", input, "--drop-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.closeNotes[0].text).toBe(payload);
});

test("note-file rejects invalid UTF-8, bare CR, controls and limits", async () => {
  for (const bytes of [Buffer.from([0xff]), Buffer.from("a\rb"), Buffer.from("a\u0000b"), Buffer.from("x".repeat(16385)), Buffer.from(Array(301).fill("a").join("\n"))]) {
    const path = fixture();
    const input = fixture();
    writeFileSync(input, bytes);
    expect((await run(["close", path, "2", "--status", "已修", "--note-file", input, "--drop-body"])).code).toBe(2);
    expect(readFileSync(path, "utf8")).toBe(canonical);
  }
});

test("notes do not replace explicit no-criteria choice", async () => {
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：");
  const path = fixture(source);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--drop-body"])).code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(source);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--no-criteria", "--drop-body"])).code).toBe(0);
});

test("duplicate appendices reject note insertion without changing bytes", async () => {
  const source = `${canonical.trimEnd()}\n\n## 附录\n\nother\n`;
  const path = fixture(source);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--drop-body"])).code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test.each(["legacy", "v2", "v3"])("note insertion preserves neighboring %s archive", async (version) => {
  const header = "### #1 登录页闪烁（已关闭，正文保留）\n";
  const archive = version === "legacy" ? `${header}old body\n<!-- issuemd:kept-body:end -->\n` : version === "v2"
    ? `${header}<!-- issuemd:kept-body:v2 -->\n<!-- issuemd:kept-body:start -->\nold body\n<!-- issuemd:kept-body:end -->\n`
    : `${header}<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:start -->\n<!-- issuemd:kept-body:lines:1 -->\nold body\n\n<!-- issuemd:kept-body:end -->\n`;
  const path = fixture(`${canonical.trimEnd()}\n\n${archive}`);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--drop-body"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(archive);
});

test("note creates an automatic appendix when missing", async () => {
  const source = canonical.slice(0, canonical.indexOf("## 附录"));
  const path = fixture(source);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--drop-body"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("<!-- issuemd:appendix:auto -->");
});

test("reopen and close again allocates a distinct key for identical notes", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--note", "same", "--keep-body"])).code).toBe(0);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "same", "--drop-body"])).code).toBe(0);
  const show = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(show.closeNotes.map((note: {key:string}) => note.key).sort()).toEqual(["2.1", "2.2"]);
});

test("prune removes the kept body but retains the close note", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--keep-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect((await run(["prune", path, "2", "--confirm", "--if-unchanged", view.snapshot])).code).toBe(0);
  const after = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(after.closeNotes).toEqual([expect.objectContaining({ key: "2.1", text: "review" })]);
  expect(after.body).toBeUndefined();
});

test("unrelated damaged history does not block a provably separate note", async () => {
  const broken = "### 关闭复核记录 #5（2026-11-30）\n<!-- issuemd:close-note:v1 key=6.1 lines=1 -->\n~~~\nreviewed\n~~~\n<!-- issuemd:close-note:end -->\n";
  const path = fixture(`${canonical.trimEnd()}\n\n${broken}`);
  const result = await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--drop-body"]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(broken);
});

test("stdin note is normalized and stored by the CLI", async () => {
  const path = fixture();
  const process = Bun.spawn(["bun", "run", "bin/issuemd.ts", "close", path, "2", "--status", "已修", "--note-file", "-", "--drop-body"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  process.stdin.write("﻿first\r\nsecond\n");
  process.stdin.end();
  expect(await process.exited).toBe(0);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).closeNotes[0].text).toBe("first\nsecond");
});

test("two processes cannot both commit the same preview plan", async () => {
  const path = fixture();
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--dry-run", "--drop-body"]);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  const args = ["bun", "run", "bin/issuemd.ts", "close", path, "2", "--status", "已修", "--note", "reviewed", "--if-plan", token, "--drop-body"];
  const a = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const b = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  expect((await Promise.all([a.exited, b.exited])).sort()).toEqual([0, 4]);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).closeNotes).toHaveLength(1);
});

test("note refuses a hidden appendix rather than creating a second one", async () => {
  const source = canonical.replace("## 附录\n", "```\n## 附录\n").trimEnd() + "\n```\n";
  const path = fixture(source);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--drop-body"])).code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("plan binds the exact options even when they produce identical content", async () => {
  const path = fixture();
  // Round 40 (#265): an open-row note needs --status, so the explicit-vs-default
  // option pair is now --criteria-from-body (the default criteria source).
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--dry-run", "--drop-body"]);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  expect((await run(["close", path, "2", "--note", "reviewed", "--status", "已修", "--criteria-from-body", "--if-plan", token, "--drop-body"])).code).toBe(4);
});

test("plan mismatch exits 4 when changed options make close invalid", async () => {
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：");
  const path = fixture(source);
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "review", "--no-criteria", "--dry-run", "--drop-body"]);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--if-plan", token, "--drop-body"])).code).toBe(4);
});

test("stale plan exits 4 when an appendix becomes ambiguous", async () => {
  const path = fixture();
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "review", "--dry-run", "--drop-body"]);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  writeFileSync(path, `${canonical.trimEnd()}\n\n## 附录\n`);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--if-plan", token, "--drop-body"])).code).toBe(4);
});

test("stale plan exits 4 when the body criteria disappears", async () => {
  const path = fixture();
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "review", "--criteria-from-body", "--dry-run", "--drop-body"]);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  writeFileSync(path, canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**："));
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--criteria-from-body", "--if-plan", token, "--drop-body"])).code).toBe(4);
});

test("a literal appendix heading in an earlier note permits another note", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--note", "## 附录", "--keep-body"])).code).toBe(0);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "second", "--drop-body"])).code).toBe(0);
  const notes = JSON.parse((await run(["show", path, "2", "--json"])).stdout).closeNotes;
  expect(notes.map((note: {text: string}) => note.text).sort()).toEqual(["## 附录", "second"]);
});

test.each([
  "**验收判据**：\n\n1. 甲条。\n\n**离线复核必须全部通过。**\n\n- 乙条。",
  "**验收判据**：必须包含字面 \\| 字符。",
])("stale plan reports a guard mismatch for %s", async (replacement) => {
    const path = fixture();
    const preview = await run(["close", path, "2", "--status", "已修", "--note", "review", "--dry-run", "--drop-body"]);
    const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
    const changed = canonical.replace("**验收判据**：重启后保持上次宽度。", replacement);
    writeFileSync(path, changed);
    const result = await run(["close", path, "2", "--status", "已修", "--note", "review", "--if-plan", token, "--drop-body"]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("--if-plan no longer matches");
    expect(readFileSync(path, "utf8")).toBe(changed);
});

test("stale snapshot precedes the closed-issue note append", async () => {
  const path = fixture();
  const snapshot = JSON.parse((await run(["show", path, "2", "--json"])).stdout).snapshot;
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "review", "--if-unchanged", snapshot, "--drop-body"])).code).toBe(4);
  // dogfood #183: a later note on the closed row is not refused, so a retried
  // review note no longer needs a reopen. Round 39 #234: the retry of the same
  // note is a replay (no changes); a different note appends a new key.
  const retried = await run(["close", path, "2", "--status", "已修", "--note", "review", "--drop-body"]);
  expect(retried.code).toBe(0);
  expect(retried.stdout).toBe("(no changes)\n");
  expect(retried.stderr).toContain("note: already recorded as 2.1");
  const appended = await run(["close", path, "2", "--status", "已修", "--note", "second review", "--drop-body"]);
  expect(appended.code).toBe(0);
  expect(appended.stderr).toContain("note: 2.2");
});

test("note plan rejects changed content and stale snapshots", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const preview = await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--dry-run", "--drop-body"]);
  expect(preview.code).toBe(0);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)?.[1];
  expect(token).toBeDefined();
  expect((await run(["close", path, "2", "--status", "已修", "--note", "changed", "--if-plan", token!, "--drop-body"])).code).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(before);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--if-plan", token!, "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--if-plan", token!, "--drop-body"])).code).toBe(4);
});
