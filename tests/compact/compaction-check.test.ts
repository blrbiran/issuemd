import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { inPlaceMarkers, parseLedger } from "../../src/ledger.js";
import { built } from "../built.js";
import { tempDir, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 38 Task 6 (spec §4.4, §8 R10): `check` reports the issues whose older
// review rounds `body --all-open --to-archive --keep-latest 1` would move, with
// the same planner, and never as a warning.

const dir = tempDir("issuemd-r38-compaction-check-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;

let files = 0;
/** A ledger whose issue i+1 body is `bodies[i]` verbatim. */
async function ledgerFile(bodies: string[]): Promise<string> {
  const path = join(dir, `l${++files}.md`);
  writeFileSync(path, template);
  for (let index = 0; index < bodies.length; index++) {
    const bodyFile = join(dir, `b${files}-${index}.md`);
    writeFileSync(bodyFile, `PLACEHOLDER-${index}\n\n**验收判据**\n- 甲\n`);
    expect((await run(["new", path, "--title", `t${index + 1}`, "--body-file", bodyFile])).code).toBe(0);
  }
  let text = readFileSync(path, "utf8");
  bodies.forEach((body, index) => {
    text = text.replace(`PLACEHOLDER-${index}\n`, body);
  });
  expect(text).not.toContain("PLACEHOLDER-");
  writeFileSync(path, text);
  return path;
}

const stamped = [`**复测记录（2026-11-01）**${stamp(1)}`, "一轮", "", `**复测记录（2026-11-02）**${stamp(2)}`, "二轮", "", `**复测记录（2026-11-03）**${stamp(3)}`, "三轮", ""].join("\n");
const unordered = "**第一轮复核**：a\n\n**第三轮复核**：b\n\n**第二轮复核**：c\n\n**2026-11-01 复测**：d\n";
const single = "**第二轮复核**：only\n";

/** The `--json` totals of `body --all-open --to-archive --keep-latest 1 --dry-run`. */
async function dryRunTotals(path: string) {
  const result = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  const items = (JSON.parse(result.stdout).items ?? []) as { id: string; order?: string; orderReason?: string; unordered?: boolean; runs: { bytes: number; blocks: unknown[] }[] }[];
  const candidates = items.filter((item) => item.runs.length > 0).map((item) => ({
    id: item.id,
    blocks: item.runs.reduce((sum, run) => sum + run.blocks.length, 0),
    bytes: item.runs.reduce((sum, run) => sum + run.bytes, 0),
  }));
  const unorderedIds = items.filter((item) => item.unordered).map((item) => ({ id: item.id, reason: item.orderReason }));
  return { candidates, unordered: unorderedIds, bytes: candidates.reduce((sum, item) => sum + item.bytes, 0) };
}

test.skipIf(!archiveWrites)("check --json.compaction matches the all-open keep-latest 1 dry run", async () => {
  const path = await ledgerFile([stamped, unordered, single, stamped]);
  const before = readFileSync(path);
  const result = await run(["check", path, "--json"]);
  expect(result.code).toBe(0);
  const { compaction } = JSON.parse(result.stdout);
  const expected = await dryRunTotals(path);
  expect(expected.candidates.map(({ id }) => id)).toEqual(["1", "4"]);
  expect(compaction.keepLatest).toBe(1);
  expect(compaction.candidates.map(({ id, blocks, bytes }: { id: string; blocks: number; bytes: number }) => ({ id, blocks, bytes }))).toEqual(expected.candidates);
  expect(compaction.candidates.map(({ order }: { order: string }) => order)).toEqual(["stamps", "stamps"]);
  expect(compaction.bytes).toBe(expected.bytes);
  expect(compaction.bytes).toBeGreaterThan(0);
  // Review Focus 4: the unordered id is named with the same reason.
  expect(compaction.unordered).toEqual([{ id: "2", reason: "conflicting evidence" }]);
  expect(expected.unordered).toEqual([{ id: "2", reason: "conflicting evidence" }]);
  expect(readFileSync(path)).toEqual(before);
});

test.skipIf(!archiveWrites)("text check puts advisory compaction before the final diagnostic summary", async () => {
  const path = await ledgerFile([stamped, unordered, single, stamped]);
  const { bytes } = await dryRunTotals(path);
  const text = await run(["check", path]);
  expect(text.code).toBe(0);
  const lines = text.stdout.trimEnd().split("\n");
  expect(lines.at(-1)).toMatch(/^0 errors, /);
  expect(lines.at(-2)).toBe(`compaction: 2 issue(s) hold ${(bytes / 1024).toFixed(1)} KiB of older rounds — issuemd body ${ledgerArgument(path)} --all-open --to-archive --keep-latest 1 --dry-run`);
  expect(text.stdout.split("compaction:").length).toBe(2);

  const quiet = await ledgerFile([unordered, single]);
  const plain = await run(["check", quiet]);
  expect(plain.stdout).not.toContain("compaction:");
  expect(plain.stdout.trimEnd().split("\n").at(-1)).toMatch(/^0 errors, /);
  const json = JSON.parse((await run(["check", quiet, "--json"])).stdout);
  expect(json.compaction).toEqual({ keepLatest: 1, candidates: [], unordered: [{ id: "1", reason: "conflicting evidence" }], skipped: [], bytes: 0 });
});

test.skipIf(!archiveWrites)("the compaction line quotes a file name that needs it", async () => {
  const path = await ledgerFile([stamped]);
  const spaced = join(dir, "my ledger.md");
  writeFileSync(spaced, readFileSync(path));
  const text = await run(["check", spaced]);
  expect(text.stdout).toContain(`issuemd body '${spaced}' --all-open`);
});

test("check - (stdin) reports the compaction line without a command to run", async () => {
  const path = await ledgerFile([stamped]);
  const piped = spawnSync("node", [built("bin/issuemd.js"), "check", "-"], { input: readFileSync(path, "utf8"), encoding: "utf8" });
  expect(piped.status).toBe(0);
  const lines = piped.stdout.trimEnd().split("\n");
  expect(lines.at(-2)).toMatch(/^compaction: 1 issue\(s\) hold [\d.]+ KiB of older rounds$/);
  expect(lines.at(-1)).toMatch(/^0 errors, /);
});

test("candidates change no warning count, no diagnostics and no --strict result", async () => {
  const withRounds = await ledgerFile([stamped, single]);
  const without = await ledgerFile([single, single]);
  for (const strict of [[], ["--strict"]]) {
    const a = await run(["check", withRounds, "--json", ...strict]);
    const b = await run(["check", without, "--json", ...strict]);
    expect(a.code).toBe(b.code);
    const [ja, jb] = [JSON.parse(a.stdout), JSON.parse(b.stdout)];
    expect(ja.compaction.candidates.length).toBe(1);
    expect(jb.compaction.candidates).toEqual([]);
    expect(ja.diagnostics.warnings.map(({ code }: { code: string }) => code)).toEqual(jb.diagnostics.warnings.map(({ code }: { code: string }) => code));
    expect(ja.diagnostics.errors).toEqual(jb.diagnostics.errors);
    expect(ja.ok).toBe(jb.ok);
    const [ta, tb] = [await run(["check", withRounds, ...strict]), await run(["check", without, ...strict])];
    expect(ta.code).toBe(tb.code);
    const summary = (stdout: string) => stdout.split("\n").find((line) => /^\d+ errors, /.test(line))!.replace(/ · [\d.]+ KiB.*$/, "");
    expect(summary(ta.stdout)).toBe(summary(tb.stdout));
  }
});

test("inPlaceMarkers is computed once per lines array, even through { ...parsed }", async () => {
  const parsed = parseLedger(readFileSync(await ledgerFile([stamped]), "utf8"));
  const first = inPlaceMarkers(parsed);
  expect(inPlaceMarkers({ ...parsed, warnings: [] })).toBe(first);
  expect(inPlaceMarkers({ ...parsed, lines: [...parsed.lines] })).not.toBe(first);
});
