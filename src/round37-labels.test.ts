import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 B4 (#155): label syntax is unchanged; sentence-like bold lines are
// tagged (`sentenceLabels`) and anchoring on one prints a note. Round 39 #155
// drops them from the read-view keys and refuses them as --before anchors.
// #201/#216: an existing duplicate label can be addressed with --occurrence N.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r37-labels-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}

const WHOLE_LINE = "**第六十轮真实 team 任务实测（2026-12-01 14:40，HEAD `5e4931b`）**";
const sentences = [
  "**根因 A 已验证是「纯环境」**：TMPDIR 太长。",
  "**它依赖 PATH 里有 node。**",
  WHOLE_LINE,
  "x",
].join("\n\n");
const sentenceBody = `**现象**：p\n\n**复核记录（第十轮）**：短标签\n\n${sentences}\n\n**验收判据**\n- 甲\n`;

test("B4 show --json lists sentence-like bold in sentenceLabels; round 39 #155: they are not label keys", async () => {
  const path = await ledgerWith(sentenceBody);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  const keys = Object.keys(view.labels);
  expect(keys).toEqual(["现象", "复核记录（第十轮）", "验收判据"]);
  expect(Object.keys(view.labelBlocks)).toEqual(keys);
  expect(view.sentenceLabels).toContain("根因 A 已验证是「纯环境」");
  expect(view.sentenceLabels).toContain("它依赖 PATH 里有 node。");
  expect(view.sentenceLabels.some((label: string) => label.startsWith("第六十轮真实 team 任务实测"))).toBe(true);
  for (const label of ["现象", "复核记录（第十轮）", "验收判据"]) expect(view.sentenceLabels).not.toContain(label);
});

test("B4 list --json --with-body carries sentenceLabels with the label fields", async () => {
  const path = await ledgerWith(sentenceBody);
  const listed = JSON.parse((await run(["list", path, "--json", "--with-body", "--fields", "labels"])).stdout);
  const issue = (listed.issues ?? listed)[0];
  expect(issue.sentenceLabels).toContain("根因 A 已验证是「纯环境」");
});

test("B4 show --label on a sentence still works, with a note; round 39 #155: --before refuses it", async () => {
  const path = await ledgerWith(sentenceBody);
  const shown = await run(["show", path, "1", "--label", "根因 A 已验证是「纯环境」"]);
  expect(shown.code).toBe(0);
  expect(shown.stderr).toContain("is a sentence, not a label");
  const add = write(`a-${++seq}.md`, "**补充**：y\n");
  const before = await run(["body", path, "1", "--append", "--before", "根因 A 已验证是「纯环境」", "--body-file", add]);
  expect(before.code).toBe(2);
  expect(before.stderr).toContain("is a sentence, not a label; --before needs a label");
  const plain = await run(["show", path, "1", "--label", "现象"]);
  expect(plain.stderr).not.toContain("sentence");
});

const dupBody = "**复核记录**：first\n\n**复核记录**：second\n\n**验收判据**\n- 甲\n";
async function duplicated(): Promise<string> {
  const path = await ledgerWith("**现象**：p\n\n**验收判据**\n- 甲\n");
  const b = write(`b-${++seq}.md`, dupBody);
  expect((await run(["body", path, "1", "--body-file", b])).code).toBe(0);
  return path;
}

test("#216 show --label --occurrence 2 returns the second copy; the duplicate note names the flag", async () => {
  const path = await duplicated();
  const first = await run(["show", path, "1", "--label", "复核记录"]);
  expect(first.stderr).toContain("--occurrence N");
  const second = await run(["show", path, "1", "--label", "复核记录", "--occurrence", "2"]);
  expect(second.code).toBe(0);
  expect(second.stdout).toContain("second");
  expect(second.stdout).not.toContain("first");
  const json = JSON.parse((await run(["show", path, "1", "--label", "复核记录", "--occurrence", "2", "--json"])).stdout);
  expect(json.paragraph).toContain("second");
  const out = await run(["show", path, "1", "--label", "复核记录", "--occurrence", "3"]);
  expect(out.code).toBe(2);
  expect(out.stderr).toContain("occurs 2 times");
});

test("#201 --before with a duplicate label: refusal names --occurrence; --occurrence 2 inserts before the second", async () => {
  const path = await duplicated();
  const add = write(`a-${++seq}.md`, "**插入**：z\n");
  const refused = await run(["body", path, "1", "--append", "--before", "复核记录", "--body-file", add]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("--occurrence N");
  const ok = await run(["body", path, "1", "--append", "--before", "复核记录", "--occurrence", "2", "--body-file", add]);
  expect(ok.code).toBe(0);
  const body = (await run(["show", path, "1", "--body-only"])).stdout;
  expect(body.indexOf("first")).toBeLessThan(body.indexOf("插入"));
  expect(body.indexOf("插入")).toBeLessThan(body.indexOf("second"));
});

test("#216 --drop-block and --move-evidence accept --occurrence", async () => {
  const path = await duplicated();
  const refused = await run(["body", path, "1", "--drop-block", "复核记录", "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("--occurrence N");
  const args = ["body", path, "1", "--drop-block", "复核记录", "--occurrence", "1"];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const dropped = await run([...args, "--if-unchanged", preview.ifUnchanged]);
  expect(dropped.code).toBe(0);
  const body = (await run(["show", path, "1", "--body-only"])).stdout;
  expect(body).not.toContain("first");
  expect(body).toContain("second");

  const path2 = await duplicated();
  const moveRefused = await run(["body", path2, "1", "--move-evidence", "复核记录"]);
  expect(moveRefused.code).toBe(2);
  expect(moveRefused.stderr).toContain("--occurrence N");
  const moved = await run(["body", path2, "1", "--move-evidence", "复核记录", "--occurrence", "2"]);
  expect(moved.code).toBe(0);
  const body2 = (await run(["show", path2, "1", "--body-only"])).stdout;
  expect(body2).toContain("first");
  expect(body2).not.toContain("second");
});

test("body usage names --occurrence", async () => {
  const help = await run(["body", "--help"]);
  const usage = (help.stdout + help.stderr).split("\n").find((line) => line.startsWith("usage: issuemd body"))!;
  expect(usage).toContain("[--occurrence N]");
});

test("--occurrence without a label selector is refused", async () => {
  const path = await duplicated();
  const result = await run(["show", path, "1", "--occurrence", "2"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--occurrence");
});
