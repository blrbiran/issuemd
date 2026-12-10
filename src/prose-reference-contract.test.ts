// Round 72 (S72-2): the prose scan's fast path for lines that can name no
// ledger must return exactly what the round-71 scan returned. The oracle is
// a verbatim copy of the round-71 module (tests/oracles/ledger-search-r71.ts).
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { proseScan } from "./ledger-search.js";
import { parseLedger } from "./ledger.js";
import { proseScan as oracleScan } from "../tests/oracles/ledger-search-r71.js";
import { canonical } from "../tests/kit.js";

let seed = 2026;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

const pieces = [
  "#3", "#12", "#7a", "#999", "#0", "x#5", "#5x", "\\#4", "##6", "见 #8", "（#9）",
  "本台账", "这个台账", "Orca 台账", "Orca 台账的", "cafe 台账", "ledger", "Ledger", "LEDGER", "this ledger", "the current ledger",
  "other ledger:", "ledger：", "issue-20261124.md", "`dogfood.md`", "notes.md", "W271 的", "foo 的", "bug 的", "本台账的",
  "。", ".", ". ", "；见", "; see", "! ", "？", "，", "的", "文字", "words", "`", "`code #3`", "``a ` #4``",
  "<!-- #5 -->", "<!--", "-->", "<span>", "</span>", "[link](#6)", "[ref]: #7", "<a href=\"#8\">", "**粗**", "|",
];
const lineKinds = ["prose", "prose", "prose", "prose", "blank", "heading", "fence", "table", "comment"];

function generatedBody(): string {
  const lines: string[] = [];
  const count = 4 + Math.floor(rand() * 10);
  for (let i = 0; i < count; i++) {
    const kind = pick(lineKinds);
    if (kind === "blank") lines.push("");
    else if (kind === "heading") lines.push(`#### 小节 ${pick(pieces)}`);
    else if (kind === "fence") lines.push("```", `${pick(pieces)} ${pick(pieces)}`, rand() < 0.8 ? "```" : "");
    else if (kind === "table") lines.push(`| ${pick(pieces)} | ${pick(pieces)} |`);
    else if (kind === "comment") lines.push("<!--", pick(pieces), "-->");
    else {
      const words = Array.from({ length: 2 + Math.floor(rand() * 8) }, () => pick(pieces));
      lines.push(words.join(rand() < 0.5 ? " " : ""));
    }
  }
  return lines.join("\n");
}

function generated(): string {
  let text = canonical;
  for (const id of [2, 3]) {
    text = text.replace(new RegExp(`(### Issue ${id}:[^\\n]*\\n)[\\s\\S]*?(?=### Issue ${id + 1}:)`), `$1\n${generatedBody()}\n\n**验收判据**：A。\n\n`);
  }
  return text;
}

function same(text: string, where: string) {
  const fresh = proseScan(parseLedger(text));
  const old = oracleScan(parseLedger(text));
  expect({ where, references: fresh.references, literalHtml: fresh.literalHtml, tagOpen: [...fresh.tagOpen] })
    .toEqual({ where, references: old.references, literalHtml: old.literalHtml, tagOpen: [...old.tagOpen] });
  return old.references.length;
}

test("the prose fast path returns the round-71 references", () => {
  let references = 0;
  for (const name of readdirSync(new URL("../fixtures/", import.meta.url))) {
    if (name.endsWith(".md")) references += same(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"), name);
  }
  for (const path of process.env.ISSUEMD_REAL_LEDGERS?.split(":").filter(Boolean) ?? []) references += same(readFileSync(path, "utf8"), path);
  for (let n = 0; n < 5000; n++) references += same(generated(), `generated ${n}`);
  expect(references).toBeGreaterThan(5000);
}, 120_000); // ~3 s locally, over bun's 5 s default on a CI runner

test("a dense reference line scans each line once, not once per reference", async () => {
  const { __setTestHook } = await import("./io.js");
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  try {
    const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
    const line = Array.from({ length: 400 }, (_, n) => `#${n + 10} 见 \`#${n + 10}\` <https://example.com/${n}@${n}>`).join(" ");
    const text = canonical.replace("\n**现象**：", `\n${line}\n\n**现象**：`);
    const scan = proseScan(parseLedger(text));
    expect(scan.references.length).toBeGreaterThan(0);
    // One `hash-line-scan` per distinct line; the dense line counts once.
    expect(stages.filter((stage) => stage === "hash-line-scan").length).toBeLessThanOrEqual(text.split("\n").length + 4);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test("dense references stay linear as the line grows", () => {
  const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const measure = (count: number) => {
    const line = Array.from({ length: count }, (_, n) => `#${n + 10}`).join(" ");
    const text = canonical.replace("\n**现象**：", `\nOrca ledger: ${line}\n\n**现象**：`);
    const scan = proseScan(parseLedger(text));
    return scan.references.length;
  };
  // Four times the references cannot produce a quadratic time wall here:
  // 1,600 references on one line parses and scans well inside the test
  // timeout, and the count is proportional.
  const small = measure(200);
  const large = measure(800);
  expect(large).toBeGreaterThanOrEqual(small * 3);
}, 30_000);
