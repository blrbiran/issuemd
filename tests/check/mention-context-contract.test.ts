// Round 78: the prose scan's mention-context lookup must decide exactly what
// the round-71 prefix scan decided. The oracle is the round-71 module
// (tests/oracles/ledger-search-r71.ts), which still carries the original
// prefix-based `nearestMention`/`mentionInScope`.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { proseScan } from "../../src/ledger-search.js";
import { parseLedger } from "../../src/ledger.js";
import { proseScan as oracleScan } from "../oracles/ledger-search-r71.js";
import { canonical } from "../kit.js";

let seed = 7801;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

function compare(text: string, where: string): number {
  const mine = proseScan(parseLedger(text));
  const oracle = oracleScan(parseLedger(text));
  expect({ where, references: mine.references }).toEqual({ where, references: oracle.references });
  return mine.references.length;
}

test("the mention-context lookup matches the round-71 prefix scan", () => {
  for (const name of readdirSync(new URL("../../fixtures/", import.meta.url))) {
    if (name.endsWith(".md")) compare(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8"), name);
  }
  for (const path of process.env.ISSUEMD_REAL_LEDGERS?.split(":").filter(Boolean) ?? []) compare(readFileSync(path, "utf8"), path);
}, 120_000);

// Sentences that exercise every branch of the lookup: a mention that ends
// exactly at the reference, one that ends earlier, local vs external, the
// semicolon reset, the English sentence break, the bare `ledger:` tail and
// equal-index ties (`Orca 台账` and a possessive `Orca 的` cannot tie, but
// `本台账 ledger` and a `ledger` token can).
const SNIPPETS: string[] = [
  "#3",
  "本台账：见 #3。",
  "本台账已关闭。见 #999。",
  "Orca 台账的体积分解如下。",
  "- #446 21,970",
  "Orca 台账：见 #3 与 #4。",
  "Orca 台账；另见 #5。",
  "Orca 台账; see #6.",
  "Orca 台账。See #7.",
  "见本台账的 #3。",
  "见 other.md 的 #3。",
  "ledger: #3",
  "ledger #3",
  "ledger： #3",
  "the current ledger: #3",
  "this ledger #3",
  "这个 bug 的 #21",
  "W271 的 #21",
  "本台账 ledger: #3",
  "Orca 台账 的 #3",
  "cafe 台账的 #3 与 #4；另见 #5。",
  "issue-20261124.md 的 #3",
  "`dogfood.md` 的 #3",
  "`code #3` 与 #4",
  "<!-- #5 --> 与 #6",
  // #457 intentionally uses different source declaration semantics in HTML tags.
  // They have dedicated contract tests in raw-html-view.test.ts.
  "[link](#9) 与 #10",
  "[ref]: #11",
  "本台账",
  "Orca 台账",
  "ledger",
  "。",
  ". ",
];

function generatedBody(): string {
  const lines: string[] = [];
  const count = 3 + Math.floor(rand() * 8);
  for (let i = 0; i < count; i++) {
    const pieces = Array.from({ length: 2 + Math.floor(rand() * 7) }, () => pick(SNIPPETS));
    lines.push(pieces.join(rand() < 0.5 ? " " : ""));
  }
  return lines.join("\n");
}

function generatedLedger(): string {
  let text = canonical;
  for (const id of [2, 3]) {
    text = text.replace(new RegExp(`(### Issue ${id}:[^\\n]*\\n)[\\s\\S]*?(?=### Issue ${id + 1}:)`), `$1\n${generatedBody()}\n\n**验收判据**：A。\n\n`);
  }
  return text;
}

test("mention context matches the oracle on generated sentence mixes", () => {
  let references = 0;
  for (let n = 0; n < 4000; n++) {
    // The comparison already scanned the same text: count its result instead
    // of parsing and scanning the identical ledger a third time (round 78).
    references += compare(generatedLedger(), `generated ${n}`);
  }
  expect(references).toBeGreaterThan(1000);
}, 120_000);
