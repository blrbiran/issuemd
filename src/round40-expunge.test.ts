import { afterAll, afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
const gateOf = (stderr: string) => /add --if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{32})?)\)/.exec(stderr)![1]!;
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
  expect(preview.stderr).toMatch(/\nnext: issuemd expunge .* --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}\n$/);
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

// ---- attachments go with the row (controller ruling on Task 2) ----------

/** The `## Attachments of #ID` section of a target, up to the next H2 or EOF. */
const sectionOf = (text: string, id: string) => {
  const start = text.indexOf(`## Attachments of #${id}\n`);
  if (start < 0) return undefined;
  const next = text.indexOf("\n## ", start + 1);
  return text.slice(start, next < 0 ? undefined : next + 1);
};
/** A close-note frame's lines (heading through end marker). */
const frameOf = (text: string, key: string) => {
  const lines = text.split("\n");
  const marker = lines.findIndex((line) => line.startsWith(`<!-- issuemd:close-note:v1 key=${key} `));
  const end = lines.findIndex((line, index) => index > marker && line === "<!-- issuemd:close-note:end -->");
  return lines.slice(marker - 1, end + 1).join("\n");
};
const idWarnings = (report: { warnings: { code: string; id?: string; message: string }[] }, id: string, ...wanted: string[]) =>
  report.warnings.filter((warning) => wanted.includes(warning.code) && (warning.id === id || warning.message.includes(`#${id} `)));

test("a default-closed id (body pointer) expunges; the pointer line moves into the target", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "4", "--status", "已修", "--no-criteria"])).code).toBe(0);
  expect((await run(["close", f.path, "3", "--status", "已修", "--no-criteria"])).code).toBe(0);
  const before = read(f.path);
  const pointer = before.split("\n").find((line) => line.startsWith("<!-- issuemd:archived kind=body key=4 "))!;
  const other = before.split("\n").find((line) => line.startsWith("<!-- issuemd:archived kind=body key=3 "))!;
  const archive = sha(f.archive);
  const { applied } = await expunge(f.path, f.target, ["4"], "--json");
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout)).toMatchObject({ attachments: [{ id: "4", blocks: 1, lines: 1 }], target: { appendedRows: 1, appendedAttachments: 1, created: true } });
  const after = read(f.path);
  expect(after).not.toContain(pointer);
  expect(after).toContain(other);
  expect(sha(f.archive)).toBe(archive);
  expect(sectionOf(read(f.target), "4")).toBe(`## Attachments of #4\n\n\`\`\`\n${pointer}\n\`\`\`\n`);
  const report = await checkJson(f.path);
  expect(report.errors).toEqual([]);
  expect(idWarnings(report, "4", "W278", "W279")).toEqual([]);
  expect(codes(report.warnings)).not.toContain("W279");
});

test("close notes in 附录 and moved close notes go with the id; another id's notes stay byte for byte", async () => {
  const f = fresh();
  for (const [id, note] of [["1", "第一条"], ["1", "第二条"], ["1", "第三条"], ["5", "五号"]] as const) {
    expect((await run(["close", f.path, id, "--note", note])).code).toBe(0);
  }
  const preview = await run(["close", f.path, "1", "--notes-to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["close", f.path, "1", "--notes-to-archive", "--keep-latest", "1", "--if-unchanged", gateOf(preview.stderr)])).code).toBe(0);
  const before = read(f.path);
  const kept = frameOf(before, "1.3");
  const lines = before.split("\n");
  const label = lines.findIndex((line) => line.startsWith("**外移记录**"));
  const pointerBlock = lines.slice(label, label + 3).join("\n");
  expect(pointerBlock).toContain("key=1.2");
  const five = frameOf(before, "5.1");
  const archive = sha(f.archive);
  const { applied } = await expunge(f.path, f.target, ["1"]);
  expect(applied.code).toBe(0);
  const after = read(f.path);
  expect(after).not.toContain("关闭复核记录 #1（");
  expect(after).not.toContain("kind=close-note key=1.");
  expect(after).not.toContain("**外移记录**");
  expect(frameOf(after, "5.1")).toBe(five);
  expect(sha(f.archive)).toBe(archive);
  const section = sectionOf(read(f.target), "1")!;
  expect(section).toContain(`\n${pointerBlock}\n`);
  expect(section).toContain(`\n${kept}\n`);
  const report = await checkJson(f.path);
  expect(report.errors).toEqual([]);
  expect(idWarnings(report, "1", "W278", "W279")).toEqual([]);
  expect(codes(report.warnings)).not.toContain("W279");
  expect(codes(report.warnings)).not.toContain("W278");
  // The moved frames stay in the archive file as history.
  expect(read(f.archive)).toContain("key=1.1");
});

test("a kept body, a criteria pointer and a criteria items record go with their ids", async () => {
  // Round 42 A2: row 6 merges into #3, so #3 cannot leave the ledger alone.
  const f = fresh(canonical.replace(`${ROW6}\n`, ""));
  expect((await run(["close", f.path, "3", "--status", "已修", "--no-criteria", "--keep-body"])).code).toBe(0);
  const moved = await run(["close", f.path, "5", "--criteria-to-archive", "--dry-run"]);
  expect((await run(["close", f.path, "5", "--criteria-to-archive", "--if-unchanged", gateOf(moved.stderr)])).code).toBe(0);
  const items = join(f.dir, "c.md");
  writeFileSync(items, "- 第一条\n- 第二条\n");
  expect((await run(["criteria", f.path, "2", "--criteria-file", items])).code).toBe(0);
  expect((await run(["close", f.path, "2", "--status", "已修", "--criteria-from-body"])).code).toBe(0);
  const before = read(f.path).split("\n");
  const keptStart = before.findIndex((line) => /^### #3 /.test(line));
  const keptEnd = before.findIndex((line, index) => index > keptStart && line === "<!-- issuemd:kept-body:end -->");
  const keptBody = before.slice(keptStart, keptEnd + 1).join("\n");
  const recordStart = before.findIndex((line) => line.startsWith("<!-- issuemd:criteria-items:v1 id=2 ")) - 1;
  const recordEnd = before.findIndex((line) => line === "<!-- issuemd:criteria-items:end -->");
  const record = before.slice(recordStart, recordEnd + 1).join("\n");
  const criteriaPointer = before.find((line) => line.startsWith("<!-- issuemd:archived kind=criteria key=5 "))!;
  const { applied } = await expunge(f.path, f.target, ["2", "3", "5"]);
  expect(applied.code).toBe(0);
  const after = read(f.path);
  for (const gone of [keptBody, record, criteriaPointer]) expect(after).not.toContain(gone);
  const target = read(f.target);
  expect(sectionOf(target, "3")).toContain(`\n${keptBody}\n`);
  expect(sectionOf(target, "2")).toContain(`\n${record}\n`);
  expect(sectionOf(target, "5")).toContain(`\n${criteriaPointer}\n`);
  const report = await checkJson(f.path);
  expect(report.errors).toEqual([]);
  expect(codes(report.warnings)).not.toContain("W279");
  expect(codes(report.warnings)).not.toContain("W278");
  expect(read(f.path)).toContain("<!-- issuemd:expunged: 2-3,5 -->");
});

test("a crash after the target landed with attachments: the rerun does not duplicate them", async () => {
  const f = fresh();
  for (const note of ["第一条", "第二条"]) expect((await run(["close", f.path, "1", "--note", note])).code).toBe(0);
  const before = sha(f.path);
  const preview = await run(["expunge", f.path, "1", "--to", f.target, "--dry-run"]);
  expect(preview.code).toBe(0);
  const repo = new URL("..", import.meta.url).pathname;
  const child = Bun.spawn(["bun", "run", `${repo}bin/issuemd.ts`, "expunge", f.path, "1", "--to", f.target, "--if-unchanged", gateOf(preview.stderr)], {
    stdout: "pipe", stderr: "pipe",
    env: { ...process.env, ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_FAULT: "ledger-write" },
  });
  expect(await child.exited).not.toBe(0);
  expect(sha(f.path)).toBe(before);
  const landed = read(f.target);
  expect(sectionOf(landed, "1")).toBeDefined();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  process.env.ISSUEMD_TEST_LOCK_AGE_MS = "999999999";
  expect((await run(["unlock", f.path, "--confirm"])).code).toBe(0);
  delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
  delete process.env.ISSUEMD_TEST_HOOKS;
  const { applied } = await expunge(f.path, f.target, ["1"], "--json");
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).target).toMatchObject({ appendedRows: 0, appendedAttachments: 0, created: false });
  expect(read(f.target)).toBe(landed);
  expect(read(f.path)).not.toContain("关闭复核记录 #1（");
});

test("later rows join the target's table; attachment sections stay after it", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "1", "--note", "一号"])).code).toBe(0);
  expect((await expunge(f.path, f.target, ["1"])).applied.code).toBe(0);
  expect((await expunge(f.path, f.target, ["5"])).applied.code).toBe(0);
  const text = read(f.target);
  expect(text.startsWith(`# Expunged rows from x.md\n\n${HEADER}${ROW1}\n${ROW5}\n\n## Attachments of #1\n`)).toBe(true);
});

test("refusals: a symlink --to is exit 3, a damaged close-note history is exit 3", async () => {
  const f = fresh();
  const real = join(f.dir, "real.md");
  writeFileSync(real, "x\n");
  symlinkSync(real, f.target);
  await refused(f, ["5", "--to", f.target, "--dry-run"], 3, "symbolic link");
  const g = fresh(`${canonical}\n### 关闭复核记录 #1（2026-11-30）\n<!-- issuemd:close-note:v1 key=1.1 lines=9 -->\n~~~\n坏\n~~~\n<!-- issuemd:close-note:end -->\n`);
  await refused(g, ["5", "--to", g.target, "--dry-run"], 3, "W273");
});

test("a row quoted inside an earlier attachment is still written to the table", async () => {
  // Round 42 A2: row 6 merges into #3, so #3 cannot leave the ledger alone.
  const f = fresh(canonical.replace(`${ROW6}\n`, ""));
  const quote = join(f.dir, "q.md");
  writeFileSync(quote, `**引用**：\n${ROW5}\n`);
  expect((await run(["body", f.path, "3", "--append", "--body-file", quote])).code).toBe(0);
  expect((await run(["close", f.path, "3", "--status", "已修", "--no-criteria", "--keep-body"])).code).toBe(0);
  expect((await expunge(f.path, f.target, ["3"])).applied.code).toBe(0);
  expect(read(f.target)).toContain(`${ROW5}\n`);
  const { applied } = await expunge(f.path, f.target, ["5"], "--json");
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).target).toMatchObject({ appendedRows: 1 });
  const text = read(f.target);
  // The row joins the table, above the attachment section that quotes it.
  const table = text.slice(0, text.indexOf("## Attachments of #3\n"));
  expect(table.endsWith(`${ROW5}\n\n`)).toBe(true);
  expect(table.split("\n").filter((line) => line === ROW5).length).toBe(1);
  expect(read(f.path)).not.toContain(ROW5);
});

test("a section quoted inside another attachment's fence neither skips nor blocks the real one", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "5", "--note", "五号"])).code).toBe(0);
  // What expunge would write for #5, learned on a copy.
  const copy = fresh(read(f.path));
  expect((await expunge(copy.path, copy.target, ["5"])).applied.code).toBe(0);
  const section = read(copy.target).slice(read(copy.target).indexOf("## Attachments of #5\n"));
  const quoted = (body: string) => `# Expunged rows from x.md\n\n${HEADER}| 9 | 撤回 | | 别的 | 无 |\n\n## Attachments of #9\n\n\`\`\`\`\n${body}\`\`\`\`\n`;
  writeFileSync(f.target, quoted(section));
  const first = await expunge(f.path, f.target, ["5"], "--json");
  expect(first.applied.code).toBe(0);
  expect(JSON.parse(first.applied.stdout).target).toMatchObject({ appendedRows: 1, appendedAttachments: 1 });
  expect(read(f.target).endsWith(`\n${section}`)).toBe(true);
  const h = fresh();
  expect((await run(["close", h.path, "5", "--note", "五号"])).code).toBe(0);
  writeFileSync(h.target, quoted(section.replace("五号", "别的内容")));
  const second = await expunge(h.path, h.target, ["5"], "--json");
  expect(second.applied.code).toBe(0);
  expect(JSON.parse(second.applied.stdout).target).toMatchObject({ appendedAttachments: 1 });
});

test("the whole ledger after expunging an id with a close note: the original minus the row, plus the markers", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "1", "--note", "一号复核"])).code).toBe(0);
  expect((await expunge(f.path, f.target, ["1"])).applied.code).toBe(0);
  const expected = canonical
    .replace(`${ROW1}\n`, "")
    .replace("`issuemd check <file>`\n", "`issuemd check <file>`\n<!-- issuemd:high-water: 20 -->\n<!-- issuemd:expunged: 1 -->\n" +
      '<!-- issuemd:expunged-to: 1 path="expunged.md" -->\n');
  expect(read(f.path)).toBe(expected);
});

test("whitespace-only lines next to an attachment stay in the ledger; an unwritable --to directory names --to", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "1", "--note", "一号复核"])).code).toBe(0);
  const text = read(f.path).replace("<!-- issuemd:close-note:end -->\n\n", "<!-- issuemd:close-note:end -->\n  \n");
  writeFileSync(f.path, text);
  expect((await expunge(f.path, f.target, ["1"])).applied.code).toBe(0);
  expect(read(f.path)).toContain("\n  \n");
  const locked = join(f.dir, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o500);
  try {
    const result = await refused(f, ["5", "--to", join(locked, "t.md"), "--dry-run"], 2, "--to");
    expect(result.stderr).toContain("not writable");
  } finally {
    chmodSync(locked, 0o700);
  }
});

test("help lists expunge", async () => {
  const help = await run(["expunge", "--help"]);
  expect(help.code).toBe(0);
  expect(help.stdout).toContain("issuemd expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S) [--json] (records ledger-relative PATH)");
  expect(help.stdout).toContain("--to <PATH>");
});
