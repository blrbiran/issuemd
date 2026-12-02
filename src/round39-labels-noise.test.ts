import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { hashSpans } from "./hash-scan.js";
import { isSentenceLikeLabel } from "./ledger-edit.js";

// Round 39 task 12 (§7, §12 item 1): sentence bold is not an addressable label
// in the read views and `--before` (#155); a numbered review label is not a
// sentence (#252); an all-letter hex word is not a hash (#27); a write that
// introduces a duplicate label says so (W206/W275); the open flat `.criteria`
// is renumbered from criteriaItems (#123).

const dir = mkdtempSync(join(tmpdir(), "issuemd-r39-labels-"));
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

const SENTENCE = "根因 A 已验证是「纯环境」";
const sentenceBody = [
  "**现象**：p",
  "",
  "**复核记录（第十轮）**：短标签",
  "",
  `**${SENTENCE}**：TMPDIR 太长。`,
  "",
  "后续一行。",
  "",
  "**验收判据**",
  "- 甲",
  "",
  "**它依赖 PATH 里有 node。**",
  "",
  "尾巴。",
  "",
].join("\n");

test("#155 sentence bold is not a label key in show --json; its text folds into the previous block", async () => {
  const path = await ledgerWith(sentenceBody);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  // The sentence after 验收判据 keeps its own key (controller ruling).
  expect(Object.keys(view.labels)).toEqual(["现象", "复核记录（第十轮）", "验收判据", "它依赖 PATH 里有 node。"]);
  expect(Object.keys(view.labelBlocks)).toEqual(Object.keys(view.labels));
  expect(view.labels["验收判据"]).toBe("甲");
  expect(view.labels["复核记录（第十轮）"]).toContain(SENTENCE);
  expect(view.labels["复核记录（第十轮）"]).toContain("后续一行。");
  expect(view.labelBlocks["复核记录（第十轮）"]).toContain(`**${SENTENCE}**：TMPDIR 太长。`);
  expect(view.labelBlocks["复核记录（第十轮）"]).toContain("后续一行。");
  expect(view.sentenceLabels).toEqual([SENTENCE, "它依赖 PATH 里有 node。"]);
  // The criteria still end at the sentence (shared layer unchanged).
  expect(view.criteria).toBe("甲");
  expect(view.criteriaItems).toEqual(["甲"]);
});

test("#155 list --json --with-body uses the same label view", async () => {
  const path = await ledgerWith(sentenceBody);
  const listed = JSON.parse((await run(["list", path, "--json", "--with-body", "--fields", "labels,labelBlocks"])).stdout);
  const issue = (listed.issues ?? listed)[0];
  expect(Object.keys(issue.labels)).toEqual(["现象", "复核记录（第十轮）", "验收判据", "它依赖 PATH 里有 node。"]);
  expect(issue.labels["复核记录（第十轮）"]).toContain(SENTENCE);
  expect(issue.sentenceLabels).toContain(SENTENCE);
});

test("#155 a sentence before every label keeps its own key (controller ruling)", async () => {
  const path = await ledgerWith(`**${SENTENCE}**：开头。\n\n**现象**：p\n\n**验收判据**\n- 甲\n`);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(Object.keys(view.labels)).toEqual([SENTENCE, "现象", "验收判据"]);
  expect(view.labels[SENTENCE]).toBe("开头。");
  expect(view.preamble).toBeUndefined();
  expect(view.sentenceLabels).toEqual([SENTENCE]);
});

test("#155 --before a sentence is refused; --label still reads it with a note", async () => {
  const path = await ledgerWith(sentenceBody);
  const before = readFileSync(path, "utf8");
  const add = write(`a-${++seq}.md`, "**补充**：y\n");
  const refused = await run(["body", path, "1", "--append", "--before", SENTENCE, "--body-file", add]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain(`'${SENTENCE}' is a sentence, not a label; --before needs a label`);
  expect(readFileSync(path, "utf8")).toBe(before);
  const shown = await run(["show", path, "1", "--label", SENTENCE]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("TMPDIR 太长。");
  expect(shown.stderr).toContain("is a sentence, not a label");
  const ok = await run(["body", path, "1", "--append", "--before", "验收判据", "--body-file", add]);
  expect(ok.code).toBe(0);
  expect(ok.stderr).not.toContain("sentence");
});

test("#155 a stamped sentence label stays a label (keys, --before)", async () => {
  const path = await ledgerWith("**现象**：p\n\nSEED\n\n**验收判据**\n- 甲\n");
  writeFileSync(path, readFileSync(path, "utf8").replace("SEED", "**它依赖 PATH 里有 node。** <!-- issuemd:seq 3 2026-12-02 -->\n\n复测。"));
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(Object.keys(view.labels)).toContain("它依赖 PATH 里有 node。");
  expect(view.sentenceLabels).toEqual([]);
  const add = write(`a-${++seq}.md`, "**补充**：y\n");
  const shown = await run(["show", path, "1", "--label", "它依赖 PATH 里有 node。"]);
  expect(shown.code).toBe(0);
  expect(shown.stderr).not.toContain("sentence");
  const before = await run(["body", path, "1", "--append", "--before", "它依赖 PATH 里有 node。", "--body-file", add]);
  expect(before.code).toBe(0);
  expect(before.stderr).not.toContain("sentence");
});

test("#155 a name a stamped label carries is not listed in sentenceLabels", async () => {
  const path = await ledgerWith("**现象**：p\n\nSEED\n\n**验收判据**\n- 甲\n");
  writeFileSync(path, readFileSync(path, "utf8").replace("SEED", "**它依赖 PATH 里有 node。** <!-- issuemd:seq 3 2026-12-02 -->\n\n复测。\n\n**它依赖 PATH 里有 node。**\n\n旧的。"));
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.sentenceLabels).toEqual([]);
  expect(Object.keys(view.labels)).toContain("它依赖 PATH 里有 node。");
});

test("#252 numbered review label is not a sentence", async () => {
  expect(isSentenceLikeLabel("复核记录（2026-12-02） 2")).toBe(false);
  expect(isSentenceLikeLabel("复核记录（2026-12-02）")).toBe(false);
  expect(isSentenceLikeLabel("它依赖 PATH 里有 node。")).toBe(true);
  const path = await ledgerWith("**现象**：p\n\n**复核记录（2026-12-02）**：一\n\n**复核记录（2026-12-02） 2**：二\n\n**验收判据**\n- 甲\n");
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.sentenceLabels).not.toContain("复核记录（2026-12-02） 2");
  expect(Object.keys(view.labels)).toContain("复核记录（2026-12-02） 2");
});

test("#27 all-letter hex is not a hash; a hex run with a digit still is", async () => {
  expect(hashSpans("deadbeef cafebabe facade0").map(({ hash }) => hash)).toEqual(["facade0"]);
  const path = await ledgerWith("**现象**：deadbeef 与 cafebabe 只是单词；01a207f9 与 a1b2c3d 是提交。\n\n**验收判据**\n- 甲\n");
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const hashes = report.warnings.filter(({ code }: { code: string }) => code === "W202").map(({ message }: { message: string }) => message);
  expect(hashes.some((message: string) => message.includes("deadbeef"))).toBe(false);
  expect(hashes.some((message: string) => message.includes("cafebabe"))).toBe(false);
  expect(hashes.some((message: string) => message.includes("01a207f9"))).toBe(true);
  expect(hashes.some((message: string) => message.includes("a1b2c3d"))).toBe(true);
});

const codes = (result: { stdout: string }) => (JSON.parse(result.stdout).warnings ?? []).map(({ code }: { code: string }) => code);

test("duplicate labels warned on write: new --body-file", async () => {
  const path = write(`${++seq}.md`, template);
  const advice = write(`b-${++seq}.md`, "**建议**：一\n\n**建议**：二\n\n**验收判据**\n- 甲\n");
  const made = await run(["new", path, "--title", "t1", "--body-file", advice, "--json"]);
  expect(made.code).toBe(0);
  expect(codes(made)).toContain("W275");
  const criteria = write(`b-${++seq}.md`, "**现象**：p\n\n**验收判据**\n- 甲\n\n**验收判据**\n- 乙\n");
  const second = await run(["new", path, "--title", "t2", "--body-file", criteria, "--json"]);
  expect(second.code).toBe(0);
  expect(codes(second)).toContain("W206");
});

test("duplicate labels warned on write: body --body-file, only when introduced", async () => {
  const path = await ledgerWith("**现象**：p\n\n**验收判据**\n- 甲\n");
  const dup = write(`b-${++seq}.md`, "**建议**：一\n\n**建议**：二\n\n**验收判据**\n- 甲\n");
  const replaced = await run(["body", path, "1", "--body-file", dup, "--json"]);
  expect(replaced.code).toBe(0);
  expect(codes(replaced)).toContain("W275");
  const again = write(`b-${++seq}.md`, "**建议**：一\n\n**建议**：二\n\n**验收判据**\n- 甲乙\n");
  const unchanged = await run(["body", path, "1", "--body-file", again, "--json"]);
  expect(unchanged.code).toBe(0);
  expect(codes(unchanged)).not.toContain("W275");
});

test("#123 flat criteria renumbered from criteriaItems", async () => {
  const path = await ledgerWith("**现象**\n\n先给一组旧判据：\n\n**验收判据**\n\n1. OLD-A\n2. OLD-B\n\n**根因**\n\n再给一组新判据：\n\n**验收判据**\n\n1. NEW-A\n");
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["OLD-A", "OLD-B", "NEW-A"]);
  expect(view.criteria).toBe("1. OLD-A；2. OLD-B；3. NEW-A");
  const listed = JSON.parse((await run(["list", path, "--json", "--with-body"])).stdout);
  expect((listed.issues ?? listed)[0].criteria).toBe("1. OLD-A；2. OLD-B；3. NEW-A");
  // A single block keeps its own text.
  const single = await ledgerWith("**现象**：p\n\n**验收判据**\n- 甲\n- 乙\n");
  expect(JSON.parse((await run(["show", single, "1", "--json"])).stdout).criteria).toBe("甲；乙");
});

test("#155 controller ruling: a sentence after a criteria block keeps its own key; criteria label unchanged", async () => {
  const body = "**现象**：p\n\n**验收判据**\n- 甲\n\n**它依赖 PATH 里有 node。**\n\n尾巴。\n";
  const path = await ledgerWith(body);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(Object.keys(view.labels)).toEqual(["现象", "验收判据", "它依赖 PATH 里有 node。"]);
  expect(view.labels["验收判据"]).toBe("甲");
  expect(view.labels["验收判据"]).toBe(view.criteria);
  expect(view.labelBlocks["验收判据"]).toEqual(["**验收判据**", "- 甲"]);
  expect(view.labels["它依赖 PATH 里有 node。"]).toBe("尾巴。");
  expect(view.sentenceLabels).toEqual(["它依赖 PATH 里有 node。"]);
  // An alias criteria label is protected the same way.
  const alias = await ledgerWith("**现象**：p\n\n**判据**\n- 甲\n\n**它依赖 PATH 里有 node。**\n\n尾巴。\n");
  const aliased = JSON.parse((await run(["show", alias, "1", "--json"])).stdout);
  expect(Object.keys(aliased.labels)).toContain("它依赖 PATH 里有 node。");
  expect(aliased.labels["判据"]).not.toContain("node");
});

test("#155 controller ruling: a sentence after a non-criteria block folds", async () => {
  const path = await ledgerWith("**现象**：p\n\n**它依赖 PATH 里有 node。**\n\n尾巴。\n\n**验收判据**\n- 甲\n");
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(Object.keys(view.labels)).toEqual(["现象", "验收判据"]);
  expect(view.labels["现象"]).toContain("尾巴。");
});
