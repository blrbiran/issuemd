import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-review-fixes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const body = (text: string) => { const p = join(dir, `${seq}-b.md`); writeFileSync(p, text); return p; };

// 1. new --id self-reference must not index the pre-write ledger with a candidate line.
// Round 35 (#171): a body citing its own new id is accepted with --id, as it
// already was with default allocation; the long-body crash must stay fixed.
test("new --id quoting its own id in a long body is accepted cleanly", async () => {
  const path = fixture();
  const long = `${"**现象**：x\n\n".repeat(40)}见本台账 #21\n\n**验收判据**：1. works\n`;
  const result = await run(["new", path, "--id", "21", "--title", "self ref", "--body-file", body(long)]);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("TypeError");
});

// 2. JSON receipts keep metadata on the keep-body and dry-run paths.
test("close --keep-body --json keeps dryRun, snapshot, report and plan", async () => {
  const path = fixture();
  const json = JSON.parse((await run(["close", path, "3", "--status", "已修", "--note", "review", "--keep-body", "--dry-run", "--json"])).stdout);
  expect(json.dryRun).toBe(true);
  expect(json.snapshot).toBe(JSON.parse((await run(["show", path, "3", "--json"])).stdout).snapshot);
  expect(json.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  expect(json.report).toContain("kept 6 body line(s)");
  expect(json.diff).toContain("+");
});

test("a real keep-body close reports its post-write snapshot", async () => {
  const path = fixture();
  const json = JSON.parse((await run(["close", path, "3", "--keep-body", "--json"])).stdout);
  expect(json.dryRun).toBe(false);
  expect(json.snapshot).toBe(JSON.parse((await run(["show", path, "3", "--json"])).stdout).snapshot);
  expect(json.report).toContain("kept 6 body line(s)");
});

test("adopt --dry-run --json reports dryRun and the current snapshot", async () => {
  const path = fixture(canonical.replace("## 正文", "| 5 | 未决 | P2 | extra |\n\n## 正文"));
  const json = JSON.parse((await run(["adopt", path, "--dry-run", "--json"])).stdout);
  expect(json.dryRun).toBe(true);
  expect(json.snapshot).toBe(JSON.parse((await run(["check", path, "--json"])).stdout).snapshot);
});

test("new --json surfaces a prose skip notice", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", body("**现象**：见本台账 #21 的做法。\n\n**验收判据**：1. works\n")]);
  const json = JSON.parse((await run(["new", path, "--title", "next", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n"), "--json"])).stdout);
  expect(json.id).toBe("22");
  expect(json.report).toContain("skipped #21");
});

// 3. Pre-dispatch usage failures still carry the envelope.
test("a stray option and a bad snapshot on a write still emit JSON", async () => {
  const path = fixture();
  const stray = await run(["close", path, "2", "--json", "--title", "x", "--drop-body"]);
  expect(stray.code).toBe(2);
  expect(JSON.parse(stray.stdout)).toMatchObject({ ok: false, command: "close" });
  const bad = await run(["close", path, "2", "--json", "--if-unchanged", "zzz", "--drop-body"]);
  expect(bad.code).toBe(2);
  expect(JSON.parse(bad.stdout).ok).toBe(false);
});

// 4. Closed-note append ownership.
test("a note containing a literal appendix heading does not poison the next append", async () => {
  const path = fixture();
  expect((await run(["close", path, "1", "--note", "## 附录" , "--drop-body"])).code).toBe(0);
  const second = await run(["close", path, "1", "--note", "second", "--drop-body"]);
  expect(second.code).toBe(0);
  expect(second.stderr).toContain("note: 1.2");
});

test("an id owned by two closed rows refuses the note append", async () => {
  const dup = canonical.replace("| 1 | 已修 |", "| 1 | 已修 |")
    .replace("## 已关闭\n", "## 已关闭\n| 1 | 已修 | P3 | duplicate row | x |\n");
  const path = fixture(dup);
  const result = await run(["close", path, "1", "--note", "n", "--drop-body"]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toMatch(/owned by 2 closed rows/i);
});

// 5. Two empty canonical blocks: refuse rather than guess the destination.
test("two empty canonical blocks are skipped, not merged into the first", async () => {
  const path = fixture();
  writeFileSync(join(dir, "two.md"), "**验收判据**：\n\n**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n");
  await run(["new", path, "--title", "two empties", "--body-file", join(dir, "two.md")]);
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/skipped #21/);
  expect(readFileSync(path, "utf8")).toBe(before);
});

// 6. find must not claim complete coverage it did not have.
test("an index section without a table makes find incomplete", async () => {
  const path = fixture(canonical.replace(/\| # \| 状态 \| P \| 摘要 \|[\s\S]*?\n\n## 已关闭/, "\n## 已关闭"));
  const json = JSON.parse((await run(["find", path, "zzz", "--json"])).stdout);
  expect(json.scope.complete).toBe(false);
});

// 7. Archived preambles.
test("a kept-body archive keeps the first payload line in its preamble", async () => {
  const path = fixture();
  writeFileSync(join(dir, "pre.md"), "first\n\nsecond\n\n**验收判据**：y\n");
  await run(["new", path, "--title", "pre", "--body-file", join(dir, "pre.md")]);
  expect((await run(["close", path, "21", "--keep-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preamble).toBe("first\n\nsecond");
});

test("list --closed --with-body reports an archived preamble", async () => {
  const path = fixture();
  writeFileSync(join(dir, "pre2.md"), "alpha\n\n**验收判据**：y\n");
  await run(["new", path, "--title", "pre2", "--body-file", join(dir, "pre2.md")]);
  await run(["close", path, "21", "--keep-body"]);
  const listed = JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  const row = listed.issues.find((issue: { ids: string[] }) => issue.ids.includes("21"));
  expect(row.preamble).toBe("alpha");
});

// Minor: wording for --no-criteria.
test("--no-criteria does not claim criteria were promoted", async () => {
  const path = fixture();
  const result = await run(["close", path, "3", "--no-criteria", "--dry-run", "--drop-body"]);
  expect(result.stderr).not.toContain("criteria promoted");
  expect(result.stderr).toContain("removed 6 body line(s)");
});