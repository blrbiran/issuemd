import { afterAll, afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 C Task 2 (spec §3.1, §3.2, §11 B1/B2/S1/S5; dogfood #246):
// `expunge` moves closed single-id rows into a plain Markdown file and records
// their ids in the expunged marker.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-expunge-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  delete process.env.ISSUEMD_TEST_HOOKS;
  delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
});
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, target: join(dir, "expunged.md"), archive: join(dir, "x.archive.md") };
};
const sha = (path: string) => existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : "absent";
const read = (path: string) => readFileSync(path, "utf8");
const gateOf = (stderr: string) => /add --if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{16})?)\)/.exec(stderr)![1]!;
const checkJson = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);
const codes = (entries: { code: string }[]) => entries.map(({ code }) => code);

const HEADER = "| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n";
const ROW1 = "| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |";
const ROW5 = "| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |";
const ROW6 = "| 6 | 并入 | | 重复的导出问题 | 并入 #3 |";

/** Preview, then apply with the preview's snapshot. */
const expunge = async (path: string, target: string, ids: string[], ...extra: string[]) => {
  const preview = await run(["expunge", path, ...ids, "--to", target, "--dry-run"]);
  if (preview.code !== 0) return { preview, applied: preview };
  const applied = await run(["expunge", path, ...ids, "--to", target, "--if-unchanged", gateOf(preview.stderr), ...extra]);
  return { preview, applied };
};

/** Run a refusal and prove neither the ledger nor the target changed. */
const refused = async (f: { path: string; target: string }, args: string[], code: number, ...words: string[]) => {
  const before = { ledger: sha(f.path), target: sha(f.target) };
  const result = await run(["expunge", f.path, ...args]);
  expect({ code: result.code, stderr: result.stderr }).toMatchObject({ code });
  for (const word of words) expect(result.stderr).toContain(word);
  expect({ ledger: sha(f.path), target: sha(f.target) }).toEqual(before);
  return result;
};

test("preview shows the rows, the target and its added bytes, and writes nothing", async () => {
  const f = fresh();
  const before = sha(f.path);
  const preview = await run(["expunge", f.path, "1", "5", "--to", f.target, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr.startsWith("preview: ")).toBe(true);
  expect(preview.stderr).toContain(ROW1);
  expect(preview.stderr).toContain(ROW5);
  expect(preview.stderr).toContain(f.target);
  const created = `# Expunged rows from x.md\n\n${HEADER}${ROW1}\n${ROW5}\n`;
  expect(preview.stderr).toContain(`+${Buffer.byteLength(created)} bytes`);
  expect(preview.stderr).toMatch(/\nnext: issuemd expunge .* --if-unchanged [0-9a-f]{16}\n$/);
  expect(preview.stdout).toContain(`-${ROW1}`);
  expect(sha(f.path)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
  const json = JSON.parse((await run(["expunge", f.path, "1", "5", "--to", f.target, "--dry-run", "--json"])).stdout);
  expect(json).toMatchObject({ ok: true, dryRun: true, expunged: ["1", "5"], target: { file: f.target, appendedRows: 2, created: true } });
  expect(json.receipt.startsWith("preview: ")).toBe(true);
});

test("success: rows leave the ledger, the marker records them, the target holds them verbatim", async () => {
  const f = fresh();
  const { applied } = await expunge(f.path, f.target, ["5", "1"]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain(`wrote ${f.path} expunged #1, #5 → ${f.target}`);
  const text = read(f.path);
  expect(text).not.toContain(ROW1);
  expect(text).not.toContain(ROW5);
  expect(text).toContain(ROW6);
  expect(text).toContain("<!-- issuemd:high-water: 20 -->\n<!-- issuemd:expunged: 1,5 -->\n");
  expect(read(f.target)).toBe(`# Expunged rows from x.md\n\n${HEADER}${ROW1}\n${ROW5}\n`);
  const report = await checkJson(f.path);
  expect(report.errors).toEqual([]);
  expect(codes(report.warnings).filter((code) => code === "W271" || code === "W265")).toEqual([]);
  const shown = await run(["show", f.path, "5"]);
  expect(shown.code).toBe(1);
  expect(shown.stderr).toContain("#5 was expunged");
  // The target is plain Markdown, not a ledger: check refuses nothing but sees no tables.
  expect(read(f.target)).not.toContain("## 索引");
});

test("--json receipt carries expunged ids and the target", async () => {
  const f = fresh();
  const { applied } = await expunge(f.path, f.target, ["5"], "--json");
  expect(applied.code).toBe(0);
  const json = JSON.parse(applied.stdout);
  expect(json).toMatchObject({ ok: true, command: "expunge", dryRun: false, expunged: ["5"], target: { file: f.target, appendedRows: 1, created: true } });
});

test("rerunning the same command with a fresh preview: already expunged, exit 2", async () => {
  const f = fresh();
  expect((await expunge(f.path, f.target, ["5"])).applied.code).toBe(0);
  await refused(f, ["5", "--to", f.target, "--dry-run"], 2, "already expunged");
});

test("a second expunge appends rows only, under the same header", async () => {
  const f = fresh();
  expect((await expunge(f.path, f.target, ["5"])).applied.code).toBe(0);
  const { applied } = await expunge(f.path, f.target, ["6"], "--json");
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).target).toMatchObject({ appendedRows: 1, created: false });
  expect(read(f.target)).toBe(`# Expunged rows from x.md\n\n${HEADER}${ROW5}\n${ROW6}\n`);
  expect(read(f.path)).toContain("<!-- issuemd:expunged: 5-6 -->");
});

test("a crash between link and unlink on creation: the leftover tmp name is removed, other links refuse", async () => {
  const f = fresh();
  expect((await expunge(f.path, f.target, ["5"])).applied.code).toBe(0);
  const tmp = join(f.dir, ".issuemd-crashed.tmp");
  linkSync(f.target, tmp);
  expect((await expunge(f.path, f.target, ["6"])).applied.code).toBe(0);
  expect(existsSync(tmp)).toBe(false);
  expect(read(f.target)).toBe(`# Expunged rows from x.md\n\n${HEADER}${ROW5}\n${ROW6}\n`);
  linkSync(f.target, join(f.dir, "shared.md"));
  await refused(f, ["1", "--to", f.target, "--dry-run"], 3, "hard link");
});

test("a crash after the target landed: rerunning finishes without duplicating rows", async () => {
  const f = fresh();
  const before = sha(f.path);
  const preview = await run(["expunge", f.path, "1", "5", "--to", f.target, "--dry-run"]);
  const repo = new URL("..", import.meta.url).pathname;
  const child = Bun.spawn(["bun", "run", `${repo}bin/issuemd.ts`, "expunge", f.path, "1", "5", "--to", f.target, "--if-unchanged", gateOf(preview.stderr)], {
    stdout: "pipe", stderr: "pipe",
    env: { ...process.env, ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_FAULT: "ledger-write" },
  });
  expect(await child.exited).not.toBe(0);
  expect(sha(f.path)).toBe(before);
  const landed = read(f.target);
  expect(landed).toBe(`# Expunged rows from x.md\n\n${HEADER}${ROW1}\n${ROW5}\n`);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  process.env.ISSUEMD_TEST_LOCK_AGE_MS = "999999999";
  expect((await run(["unlock", f.path, "--confirm"])).code).toBe(0);
  delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
  delete process.env.ISSUEMD_TEST_HOOKS;
  const { applied } = await expunge(f.path, f.target, ["1", "5"], "--json");
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).target).toMatchObject({ appendedRows: 0, created: false });
  expect(read(f.target)).toBe(landed);
  expect(read(f.path)).not.toContain(ROW1);
  expect(read(f.path)).toContain("<!-- issuemd:expunged: 1,5 -->");
});

test("an id in the marker that still has a row: check warns, expunge completes the job", async () => {
  const f = fresh(canonical.replace("# Demo Issue 台账\n", "# Demo Issue 台账\n\n<!-- issuemd:high-water: 20 -->\n<!-- issuemd:expunged: 5 -->\n"));
  const report = await checkJson(f.path);
  const w265 = report.warnings.filter((warning: { code: string }) => warning.code === "W265");
  expect(w265.length).toBe(1);
  expect(w265[0].message).toContain("#5 is in the expunged marker but still has a row");
  writeFileSync(f.target, `# Expunged rows from x.md\n\n${HEADER}${ROW5}\n`);
  const target = read(f.target);
  const { applied } = await expunge(f.path, f.target, ["5"], "--json");
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).target).toMatchObject({ appendedRows: 0, created: false });
  expect(read(f.target)).toBe(target);
  expect(read(f.path)).not.toContain(ROW5);
  expect(read(f.path)).toContain("<!-- issuemd:high-water: 20 -->\n<!-- issuemd:expunged: 5 -->\n");
  expect(codes((await checkJson(f.path)).warnings)).not.toContain("W265");
});

test("refusals: open rows, ranges, shared rows, suffixed and unknown ids", async () => {
  const f = fresh(canonical.replace(`${ROW6}\n`, `${ROW6}\n| 21, 22 | 撤回 | | 两条 | 合并记录 |\n`));
  await refused(f, ["2", "--to", f.target, "--dry-run"], 2, "#2 is open");
  await refused(f, ["8", "--to", f.target, "--dry-run"], 2, "split");
  await refused(f, ["21", "--to", f.target, "--dry-run"], 2, "split");
  await refused(f, ["4a", "--to", f.target, "--dry-run"], 2, "suffix");
  await refused(f, ["99", "--to", f.target, "--dry-run"], 1, "no such issue");
  // One bad id refuses the whole command.
  await refused(f, ["5", "2", "--to", f.target, "--dry-run"], 2, "#2 is open");
});

test("refusals: usage, the target path, and a stale snapshot", async () => {
  const f = fresh();
  await refused(f, ["5", "--dry-run"], 2, "--to");
  await refused(f, ["5", "--to", f.target], 2, "--dry-run");
  await refused(f, ["--to", f.target, "--dry-run"], 2, "usage");
  await refused(f, ["5", "--to", f.path, "--dry-run"], 2, "the ledger itself");
  await refused(f, ["5", "--to", f.archive, "--dry-run"], 2, ".archive.md");
  const other = join(f.dir, "other.md");
  writeFileSync(other, canonical);
  const otherSha = sha(other);
  await refused(f, ["5", "--to", other, "--dry-run"], 2, "issuemd ledger");
  expect(sha(other)).toBe(otherSha);
  await refused(f, ["5", "--to", join(f.dir, "missing", "t.md"), "--dry-run"], 2, "directory");
  writeFileSync(f.target, "# Expunged rows from x.md\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 9 | 撤回 | 别的 |\n");
  await refused(f, ["5", "--to", f.target, "--dry-run"], 3, "header");
  rmSync(f.target);
  const preview = await run(["expunge", f.path, "5", "--to", f.target, "--dry-run"]);
  const gate = gateOf(preview.stderr);
  expect((await run(["rename", f.path, "2", "侧栏宽度可调"])).code).toBe(0);
  await refused(f, ["5", "--to", f.target, "--if-unchanged", gate], 4, "E130");
  expect(existsSync(f.target)).toBe(false);
});

test("refusals: close notes in 附录 and in the archive file", async () => {
  const f = fresh();
  for (const note of ["第一条", "第二条"]) expect((await run(["close", f.path, "1", "--note", note])).code).toBe(0);
  await refused(f, ["1", "--to", f.target, "--dry-run"], 3, "close-note", "--notes-to-archive", "compact");
  const preview = await run(["close", f.path, "1", "--notes-to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["close", f.path, "1", "--notes-to-archive", "--keep-latest", "1", "--if-unchanged", gateOf(preview.stderr)])).code).toBe(0);
  // Remove the one frame left in 附录 by hand: only the archived note remains.
  const lines = read(f.path).split("\n");
  const start = lines.findIndex((line) => line.startsWith("### 关闭复核记录 #1"));
  const end = lines.findIndex((line, index) => index > start && line === "<!-- issuemd:close-note:end -->");
  lines.splice(start, end - start + 2);
  writeFileSync(f.path, lines.join("\n"));
  const result = await refused(f, ["1", "--to", f.target, "--dry-run"], 3, "archived close note");
  expect(result.stderr).not.toContain("--notes-to-archive");
});

test("refusals: kept body, body pointer, criteria pointer, criteria items record", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "3", "--status", "已修", "--no-criteria", "--keep-body"])).code).toBe(0);
  await refused(f, ["3", "--to", f.target, "--dry-run"], 3, "kept body", "prune");
  expect((await run(["close", f.path, "4", "--status", "已修", "--no-criteria"])).code).toBe(0);
  await refused(f, ["4", "--to", f.target, "--dry-run"], 3, "archived body");
  const moved = await run(["close", f.path, "5", "--criteria-to-archive", "--dry-run"]);
  expect((await run(["close", f.path, "5", "--criteria-to-archive", "--if-unchanged", gateOf(moved.stderr)])).code).toBe(0);
  await refused(f, ["5", "--to", f.target, "--dry-run"], 3, "criteria", "close");
  const items = join(f.dir, "c.md");
  writeFileSync(items, "- 第一条\n- 第二条\n");
  expect((await run(["criteria", f.path, "2", "--criteria-file", items])).code).toBe(0);
  expect((await run(["close", f.path, "2", "--status", "已修", "--criteria-from-body"])).code).toBe(0);
  await refused(f, ["2", "--to", f.target, "--dry-run"], 3, "criteria items record", "--drop-record");
});

test("help lists expunge", async () => {
  const help = await run(["expunge", "--help"]);
  expect(help.code).toBe(0);
  expect(help.stdout).toContain("issuemd expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S) [--json]");
  expect(help.stdout).toContain("--to <PATH>");
});
