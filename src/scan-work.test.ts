import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { __setTestHook } from "./io.js";
import { archiveInventory, archiveMasks, parseLedger } from "./ledger.js";
import { bodyVisibility } from "./scan.js";
import { checkParsedLedger } from "./ledger-check.js";

const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

function countFenceRequests(run: () => void): number {
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let requests = 0;
  __setTestHook((stage) => { if (stage === "fence-scan-request") requests++; });
  try {
    run();
    return requests;
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
}

test("parsing and inventory share the same whole-ledger fence scan", () => {
  const requests = countFenceRequests(() => {
    const ledger = parseLedger(canonical);
    expect(ledger.errors).toEqual([]);
    expect(archiveInventory(ledger).masks.fenced).toHaveLength(ledger.lines.length);
  });
  expect(requests).toBe(1);
});

test("body-heavy diagnostics do not rederive the same criteria visibility per diagnostic", () => {
  const rows = Array.from({ length: 550 }, (_, i) => `| ${i + 100} | 未决 | P2 | 主题 ${i} |`).join("\n");
  const bodies = Array.from({ length: 550 }, (_, i) =>
    `### Issue ${i + 100}: 主题 ${i}\n\n**现象**：正文。\n\n**验收判据**\n\n1. 保留结果。\n`,
  ).join("\n");
  const ledger = parseLedger(canonical.replace("\n\n## 已关闭", `\n${rows}\n\n## 已关闭`).replace("\n## 附录", `\n${bodies}\n## 附录`));
  const requests = countFenceRequests(() => {
    const report = checkParsedLedger(ledger, "ledger.md");
    expect(report.errors).toEqual([]);
    expect(report.counts.open).toBe(553);
  });
  expect(requests).toBeLessThanOrEqual(6000);
});

test("an already-derived archive mask keeps its original fence view", () => {
  const lines = ["```", "text"];
  const original = [true, true];
  const cached = archiveMasks(lines, original);
  expect(archiveMasks(lines)).toBe(cached);
  expect(archiveMasks(lines, [false, false])).toBe(cached);
  expect(cached.fenced).toBe(original);
});

test("a body without a comment opener keeps its text without reading fence state", () => {
  const lines = ["### Issue 2: 样例", "`跨行", "代码`", "文本 -->"];
  let reads = 0;
  const fenced = new Proxy([false, false, false, false], {
    get(target, property, receiver) {
      reads++;
      return Reflect.get(target, property, receiver);
    },
  });
  const view = bodyVisibility(lines, fenced);
  expect(view).toEqual({ text: lines, hidden: [false, false, false, false] });
  expect(view.text).not.toBe(lines);
  expect(reads).toBe(0);
});

test("literal comment openers in multiline code do not hide the next comment", () => {
  const lines = ["`literal", "<!--`", "visible <!-- hidden --> text"];
  expect(bodyVisibility(lines, [false, false, false])).toEqual({
    text: ["`literal", "<!--`", "visible  text"], hidden: [false, false, false],
  });
});
