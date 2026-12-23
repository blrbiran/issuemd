import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate, writer } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 35, batch 1: defects found while re-verifying dogfood items against
// the current build (issuemd_dogfooding/issue-20261124.md).

const dir = tempDir("issuemd-round35-");
let seq = 0;
const fixture = writer(dir);
const write = (name: string, text: string) => { const p = join(dir, `${++seq}-${name}`); writeFileSync(p, text); return p; };

// #202: one hand-written `### 关闭复核记录 #N` heading with no marker frame
// (W273) used to make every appendix-writing verb exit 3 on the whole ledger.
const validNote = (id: string, text: string) =>
  `### 关闭复核记录 #${id}（2026-11-30）\n<!-- issuemd:close-note:v1 key=${id}.1 lines=1 -->\n~~~\n${text}\n~~~\n<!-- issuemd:close-note:end -->\n`;
const damagedLedger = () => fixture(
  `${canonical.trimEnd()}\n\n${validNote("1", "first review")}\n### 关闭复核记录 #1（2026-12-01）\n\n手写的复核段落，没有 marker。\n`,
);
const w273 = async (path: string) =>
  JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.filter((w: { code: string }) => w.code === "W273");

test("#202 editing the damaged history itself is still refused", async () => {
  const path = damagedLedger();
  const text = readFileSync(path, "utf8");
  const { closeNotesPreserved } = await import("../../src/close-note-protection.js");
  const { parseLedger } = await import("../../src/ledger.js");
  const edited = text.replace("手写的复核段落", "改过的复核段落");
  expect(closeNotesPreserved(parseLedger(text), parseLedger(edited))).toBe(false);
  const inside = text.replace("### 关闭复核记录 #1（2026-12-01）\n", "### 关闭复核记录 #1（2026-12-01）\n插入一行\n");
  expect(closeNotesPreserved(parseLedger(text), parseLedger(inside))).toBe(false);
  // Round 16 §6: the region starts at the damaged heading, the first
  // non-blank line after the last intact frame; a block before it is allowed.
  const before = text.replace("\n### 关闭复核记录 #1（2026-12-01）", "\n插入一行\n\n### 关闭复核记录 #1（2026-12-01）");
  expect(closeNotesPreserved(parseLedger(text), parseLedger(before))).toBe(true);
});

test("#202 a change after damaged history is refused at its source line with a repair hint", async () => {
  const path = damagedLedger();
  expect((await run(["close", path, "3", "--status", "已修", "--criteria", "x", "--keep-body"])).code).toBe(0);
  const line = (await w273(path))[0].line;
  const before = readFileSync(path);
  const pruned = await run(["prune", path, "3", "--dry-run"]);
  expect(pruned.code).toBe(3);
  // Round 16 §2.2: the gate names the problem that bounds the region, in the one W273 sentence.
  expect(pruned.stderr).toContain(`refusing to write; W273 at L${line} (#1): close note history is damaged (Malformed or truncated close note frame)`);
  expect(pruned.stderr).toMatch(/rename it \(for example `### 复核记录 #N`\)/);
  expect(readFileSync(path)).toEqual(before);
});

// #204: --json receipts must say each thing once and always be an envelope.
// #205: every command that parses --json says so in its usage line.

test("#199 the label overflow hint points at a command that lists labels", async () => {
  const many = Array.from({ length: 9 }, (_, index) => `**标签${index}**：x\n`).join("\n");
  const path = fixture();
  expect((await run(["body", path, "2", "--body-file", write("many.md", `${many}\n**验收判据**：y\n`)])).code).toBe(0);
  const miss = await run(["body", path, "2", "--append", "--before", "不存在的", "--body-file", write("a.md", "z\n")]);
  expect(miss.stderr).toContain(`issuemd show ${ledgerArgument(path)} 2 --json`);
  expect(miss.stderr).not.toContain("--label NAME");
});

