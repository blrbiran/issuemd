import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { planEvidenceMove } from "./compaction.js";
import { movesFreeNothing } from "./drop.js";
import { parseLedger } from "./ledger.js";

// Round 38 §4.4 (final review item 1): `check` proves the common case — the
// batch frees no reserved id — without parsing the candidate. The proof must
// decline whenever text outside a run could read differently once it is gone,
// or a `#N` in a run is reserved only by context the archive frame loses; the
// full comparison then decides, so skip-and-name stays exactly as before.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-check-speed-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;

let files = 0;
async function ledgerFile(body: string): Promise<string> {
  const sub = join(dir, `d${++files}`);
  mkdirSync(sub);
  const path = join(sub, "ledger.md");
  writeFileSync(path, template);
  const bodyFile = join(sub, "b.md");
  writeFileSync(bodyFile, "PLACEHOLDER\n\n**验收判据**\n- 甲\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  writeFileSync(path, readFileSync(path, "utf8").replace("PLACEHOLDER\n", body));
  return path;
}

const rounds = (lead: string[], old: string) =>
  [...lead, `**复测记录（2026-11-01）**${stamp(1)}`, old, "", `**复测记录（2026-11-02）**${stamp(2)}`, "二轮", ""].join("\n");

function proves(path: string): boolean {
  const ledger = parseLedger(readFileSync(path, "utf8"));
  const plan = planEvidenceMove(ledger, "1", { keepLatest: 1, keep: [] });
  if ("error" in plan) throw new Error(plan.error);
  expect(plan.runs.length).toBe(1);
  return movesFreeNothing(ledger, plan.runs.map((entry) => ({ ...entry, key: "1" })));
}

test("a plain old round, or one citing a filed id, is proved free of reservations", async () => {
  expect(proves(await ledgerFile(rounds([], "一轮，见 #1")))).toBe(true);
  expect(proves(await ledgerFile(rounds(["前言。"], "一轮")))).toBe(true);
});

test("an HTML tag opened mid-line does not end the paragraph for code-span pairing", async () => {
  // The tag-open line stays paragraph text for the code-span scanner, so the
  // unclosed backtick above it could pair with the pointer line and free #2.
  const path = await ledgerFile(rounds(["前言 `x", "#2 a", "文 <span title=\"q", "\">尾"], "一轮"));
  expect(proves(path)).toBe(false);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.compaction.skipped.map((entry: { id: string }) => entry.id)).toContain("1");
});

test("context carried in from the line above declines the proof", async () => {
  // An unclosed code span or a link destination could pair with the pointer line.
  expect(proves(await ledgerFile(rounds(["前言 `未闭合"], "一轮")))).toBe(false);
  expect(proves(await ledgerFile(rounds(["见 [文档]("], "一轮")))).toBe(false);
  // A cited table inside the run: the proof declines and the full comparison
  // decides (round 39 #248: its evidence frame keeps the ids reserved).
  expect(proves(await ledgerFile(rounds([], "| # | 摘要 |\n|---|---|\n| 485 | 旧引用 |")))).toBe(false);
});

test("a #N reserved only by the paragraph above: proof declines, and check still skips and names it", async () => {
  // `本台账：` makes the run's `#900` local (reserved above the ceiling); the
  // archive frame, read alone, loses that declaration and would free it.
  const path = await ledgerFile(rounds(["本台账："], "一轮 #900"));
  expect(proves(path)).toBe(false);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.compaction.skipped).toEqual([{ id: "1", reason: "would free referenced ids", ids: ["#900"] }]);
  expect(json.compaction.candidates).toEqual([]);
});
