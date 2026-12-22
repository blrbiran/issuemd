// Round 72 (S72-2): the prose scan's fast path for lines that can name no
// ledger must return exactly what the round-71 scan returned. The oracle is
// a verbatim copy of the round-71 module (tests/oracles/ledger-search-r71.ts).
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { ledgerAllocationReferences, proseScan } from "../../src/ledger-search.js";
import { archiveInventory, parseLedger } from "../../src/ledger.js";
import { legacyProseMasks } from "../../src/markdown-blocks.js";
import { multilineInlineCodeRanges } from "../../src/scan.js";
import { proseScan as oracleScan } from "../oracles/ledger-search-r71.js";
import { canonical } from "../kit.js";

let seed = 2026;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

const pieces = [
  "#3", "#12", "#7a", "#999", "#0", "x#5", "#5x", "\\#4", "##6", "见 #8", "（#9）",
  "本台账", "这个台账", "Orca 台账", "Orca 台账的", "cafe 台账", "ledger", "Ledger", "LEDGER", "this ledger", "the current ledger",
  "other ledger:", "ledger：", "issue-20261124.md", "`dogfood.md`", "notes.md", "W271 的", "foo 的", "bug 的", "本台账的",
  "。", ".", ". ", "；见", "; see", "! ", "？", "，", "的", "文字", "words", "`", "`code #3`", "``a ` #4``",
  "inline <!-- #5 -->", "<!--", "-->", "[link](#6)", "[ref]: #7", "**粗**", "|",
  // Starting a line with an HTML tag/comment is tested in raw-html-view;
  // the retired oracle predates the #453/#457 block classification.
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
  const ledger = parseLedger(text);
  const fresh = proseScan(ledger);
  const old = oracleScan(parseLedger(text));
  expect({ where, literalHtml: fresh.literalHtml }).toEqual({ where, literalHtml: old.literalHtml });
  const masks = legacyProseMasks(ledger.lines, archiveInventory(ledger).masks);
  const visible = ledger.lines.map((line, i) => masks.fenced[i] || masks.comments[i] || old.literalHtml[i] ? "" : line);
  if (multilineInlineCodeRanges(visible, masks.fenced).size === 0) {
    expect({ where, references: fresh.references, tagOpen: [...fresh.tagOpen] })
      .toEqual({ where, references: old.references, tagOpen: [...old.tagOpen] });
  } else {
    // A corrected multiline view can uncover references or improve their
    // source declarations; no old within-ledger reservation may disappear.
    const byPosition = new Map(ledgerAllocationReferences(ledger).filter((r) => !r.external).map((r) => [`${r.line}:${r.start}`, r]));
    for (const r of old.references) if (!r.external) {
      const retained = byPosition.get(`${r.line}:${r.start}`);
      expect({ where, id: retained?.id, external: retained?.external, local: r.local ? retained?.local : undefined })
        .toEqual({ where, id: r.id, external: undefined, local: r.local });
    }
  }
  return old.references.length;
}

test("the prose fast path returns the round-71 references", () => {
  let references = 0;
  for (const name of readdirSync(new URL("../../fixtures/", import.meta.url))) {
    if (name.endsWith(".md")) references += same(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8"), name);
  }
  for (const path of process.env.ISSUEMD_REAL_LEDGERS?.split(":").filter(Boolean) ?? []) references += same(readFileSync(path, "utf8"), path);
  for (let n = 0; n < 5000; n++) references += same(generated(), `generated ${n}`);
  expect(references).toBeGreaterThan(5000);
}, 120_000); // ~3 s locally, over bun's 5 s default on a CI runner

test("dense reference lines share visibility and consecutive named references share prefix scans", async () => {
  const { __setTestHook } = await import("../../src/io.js");
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  try {
    const canonical = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
    const line = Array.from({ length: 400 }, (_, n) => `#${n + 10} 见 \`#${n + 10}\` <https://example.com/${n}@${n}>`).join(" ");
    const text = canonical.replace("\n**现象**：", `\n${line}\n\n**现象**：`);
    const scan = proseScan(parseLedger(text));
    expect(scan.references.length).toBeGreaterThanOrEqual(400);
    const scans = stages.filter((stage) => stage === "hash-line-scan").length;
    expect(scans).toBeGreaterThan(0);
    expect(scans).toBeLessThanOrEqual(text.split("\n").length);

    const ids = Array.from({ length: 1_024 }, (_, n) => `#${n + 10}`).join(" ");
    const named = canonical.replace("\n**现象**：", `\nOrca ledger: ${ids}\n\n**现象**：`);
    stages.length = 0;
    const references = proseScan(parseLedger(named)).references;
    expect(references.filter(({ external }) => external === "Orca")).toHaveLength(1_024);
    const prefixes = stages.filter((stage) => stage === "reference-prefix-scan").length;
    expect(prefixes).toBeGreaterThan(0);
    expect(prefixes).toBeLessThanOrEqual(named.split("\n").length);

    const namedLines = Array.from({ length: 120 }, (_, i) => `Orca ledger: #${i + 120}`).join("\n");
    const projection = (prefix: string) => {
      stages.length = 0;
      const source = canonical.replace("\n**现象**：", `\n${prefix}${namedLines}\n\n**现象**：`);
      const result = proseScan(parseLedger(source));
      expect(result.references.filter(({ external }) => external === "Orca")).toHaveLength(120);
      return stages.filter((stage) => stage === "reference-prefix-scan" || stage === "hash-line-scan").length;
    };
    expect(projection("lead `open\n` then `closed`\n\n")).toBe(projection(""));
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});
