#!/usr/bin/env node
/**
 * Deterministic synthetic ledgers for scaling measurements (round 72).
 *
 *   node scripts/scale-fixture.mjs OUT.md SIZE_KB [SEED]
 *
 * The shape follows the real dogfood ledgers: a status table, an index of open
 * rows, a closed table, and bodies with bold labels, `#N` prose references,
 * ledger mentions, inline and fenced code, HTML comments, review rounds and a
 * numbered criteria list. The output is a valid ledger (`check` has no error);
 * it is generated, so it holds no real data and may be committed or shared.
 */
import { readFileSync, writeFileSync } from "node:fs";

const [out, sizeArg, seedArg = "72"] = process.argv.slice(2);
const targetKb = Number(sizeArg);
if (!out || !Number.isFinite(targetKb) || targetKb <= 0) {
  console.error("usage: scale-fixture.mjs OUT.md SIZE_KB [SEED]");
  process.exit(2);
}

let state = Number(seedArg) >>> 0 || 1;
const rand = () => {
  // xorshift32: deterministic across Node versions.
  state ^= state << 13; state >>>= 0;
  state ^= state >>> 17;
  state ^= state << 5; state >>>= 0;
  return state / 0x100000000;
};
const pick = (list) => list[Math.floor(rand() * list.length)];

const words = ["侧栏", "导出", "滚动", "缓存", "索引", "归档", "判据", "复核", "锁", "预演", "令牌", "正文", "围栏", "注释", "列表", "表格"];
const english = ["render", "parser", "token", "frame", "cursor", "buffer", "window", "stream"];
const sentence = (maxRef) => {
  const parts = [];
  const count = 3 + Math.floor(rand() * 6);
  for (let i = 0; i < count; i++) {
    const roll = rand();
    if (roll < 0.15) parts.push(`#${1 + Math.floor(rand() * maxRef)}`);
    else if (roll < 0.22) parts.push(`\`${pick(english)}()\``);
    else if (roll < 0.26) parts.push(`<!-- ${pick(words)} -->`);
    else if (roll < 0.3) parts.push(`本台账的 #${1 + Math.floor(rand() * maxRef)}`);
    else if (roll < 0.33) parts.push(`Orca 台账的 #${1 + Math.floor(rand() * 500)}`);
    else if (roll < 0.6) parts.push(pick(words));
    else parts.push(pick(english));
  }
  return `${parts.join(" ")}。`;
};

// The guide and status blocks must match the canonical ones (E112), so take
// the canonical fixture's preamble verbatim.
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const header = canonical.slice(0, canonical.indexOf("## 索引")).replace("# Demo Issue 台账", "# Scale 台账");
const statuses = ["未决", "部分解决", "观察"];
const closedStatuses = ["已修", "延后", "决定不改", "撤回"];

// Each open issue adds ~0.75 KB (body + rows) on average; pick the counts from the target size.
const openCount = Math.max(3, Math.round((targetKb * 1024) / 750));
const closedCount = openCount * 2;
const total = openCount + closedCount;
const openIds = [];
const closedIds = [];
for (let id = 1; id <= total; id++) (id % 3 === 0 ? openIds : closedIds).push(id);
while (openIds.length < openCount) openIds.push(openIds.length + total + 1);

const title = (id) => `${pick(words)}${pick(words)} 问题 ${id}`;
const titles = new Map([...openIds, ...closedIds].map((id) => [id, title(id)]));
const maxRef = total;

const index = openIds.map((id) => `| ${id} | ${pick(statuses)} | P${1 + Math.floor(rand() * 3)} | ${titles.get(id)} |`);
const closed = closedIds.map((id) => `| ${id} | ${pick(closedStatuses)} | | ${titles.get(id)} | \`${(id * 2654435761 >>> 0).toString(16).slice(0, 7)}\`：验证 ${pick(words)} |`);

const bodies = openIds.map((id) => {
  const lines = [`### Issue ${id}: ${titles.get(id)}`, ""];
  lines.push(`**现象**：${sentence(maxRef)}`);
  lines.push(`**根因**：${sentence(maxRef)} ${sentence(maxRef)}`);
  if (rand() < 0.4) lines.push("", "```ts", `const ${pick(english)} = ${Math.floor(rand() * 100)}; // #${id} # not a ref`, "```", "");
  if (rand() < 0.3) lines.push("<!--", `内部记录 ${sentence(maxRef)}`, "-->");
  const rounds = Math.floor(rand() * 4);
  for (let r = 1; r <= rounds; r++) lines.push("", `**第${r}轮复核（2026-11-${String(10 + r).padStart(2, "0")}）**：${sentence(maxRef)}`);
  lines.push("", "**验收判据**：");
  const items = 1 + Math.floor(rand() * 4);
  for (let i = 1; i <= items; i++) lines.push(`${i}. ${sentence(maxRef)}`);
  return lines.join("\n");
});

const text = `${header}## 索引

| # | 状态 | P | 摘要 |
|---|---|---|---|
${index.join("\n")}

## 已关闭

| # | 状态 | P | 摘要 | 判据 |
|---|---|---|---|---|
${closed.join("\n")}

## 正文

${bodies.join("\n\n")}
`;
writeFileSync(out, text);
console.log(`${out}: ${Buffer.byteLength(text)} bytes, ${openIds.length} open, ${closedIds.length} closed`);
