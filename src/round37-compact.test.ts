import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { parseArchive } from "./archive-file.js";
import { __setTestHook } from "./io.js";

// Round 37 C, Task 10 (spec §10): `issuemd compact` — criteria, section and
// body evidence moves in one preview and one commit.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-compact-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md"), manifest: join(dir, "m.json") };
};
const copy = (from: { dir: string }) => {
  const dir = join(root, `${++seq}`);
  cpSync(from.dir, dir, { recursive: true });
  return { dir, path: join(dir, "x.md"), archive: join(dir, "x.archive.md"), manifest: join(dir, "m.json") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
const planOf = (stderr: string) => /plan: (v[23]:\S+)/.exec(stderr)![1]!;
const frames = (path: string) => parseArchive(Buffer.from(read(path))).frames;

const ROUNDS2 = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "- 步骤 a",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  "",
  "**第三轮复核（2026-11-20）**：已修一半。",
];
const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const SECTION = ["第一段，提到 #4。", "", "### 2026-11-01", "", "- a"];
/** canonical + #2 rounds + `## 复核记录` before 附录. */
const ledger = (text = canonical) => text
  .replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n")
  .replace("## 附录\n", `## 复核记录\n\n${SECTION.join("\n")}\n\n## 附录\n`);
const MANIFEST = JSON.stringify([{ id: "5", summary: "只支持常青" }]);
const ALL = (f: { manifest: string }) => ["--criteria-manifest", f.manifest, "--section", "复核记录", "--bodies", "keep-latest=1"];

async function compact(path: string, args: string[]) {
  const preview = await run(["compact", path, ...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["compact", path, ...args, "--if-plan", planOf(preview.stderr)]);
  return { preview, applied };
}

test("compact combines criteria, sections and bodies in one write", async () => {
  const f = fresh(ledger());
  writeFileSync(f.manifest, MANIFEST);
  const twin = copy(f);
  const original = read(f.path);
  const { applied } = await compact(f.path, ALL(f));
  expect(applied.code).toBe(0);
  // One write, one new snapshot.
  expect(applied.stderr.split("\n").filter((line) => line.startsWith("wrote "))).toHaveLength(1);
  const all = frames(f.archive);
  expect(all.map((frame) => frame.kind)).toEqual(["criteria", "section", "evidence"]);
  const text = read(f.path);
  expect(text).toContain("| 5 | 决定不改 | | 支持 IE11 | 只支持常青（全文已外移） |");
  expect(text).toContain("<!-- issuemd:archived kind=section ");
  expect(text).toContain("<!-- issuemd:archived kind=evidence key=2 ");
  expect(text).toContain("**第三轮复核（2026-11-20）**：已修一半。");
  expect(text).not.toContain("- 步骤 a");
  const checked = JSON.parse((await run(["check", f.path, "--json"])).stdout);
  expect(checked.errors).toEqual([]);
  expect(checked.warnings.map((w: { code: string }) => w.code)).not.toContain("W278");

  // The same three verbs one by one give the same bytes.
  const plan = planOf((await run(["close", twin.path, "--criteria-manifest", twin.manifest, "--dry-run"])).stderr);
  expect((await run(["close", twin.path, "--criteria-manifest", twin.manifest, "--if-plan", plan])).code).toBe(0);
  const criteriaOnly = read(twin.path);
  const s = await run(["section", twin.path, "复核记录", "--to-archive", "--dry-run"]);
  expect((await run(["section", twin.path, "复核记录", "--to-archive", "--if-unchanged", snapshot(s.stderr)])).code).toBe(0);
  const b = await run(["body", twin.path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", twin.path, "--all-open", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(b.stderr)])).code).toBe(0);
  expect(read(f.path)).toBe(read(twin.path));
  expect(read(f.archive)).toBe(read(twin.archive));

  // Moving each part back restores the ledger byte for byte (the criteria
  // cell has no restore verb: compare with the criteria-only ledger).
  const r1 = await run(["body", f.path, "2", "--from-archive", "--dry-run"]);
  expect((await run(["body", f.path, "2", "--from-archive", "--if-unchanged", snapshot(r1.stderr)])).code).toBe(0);
  const r2 = await run(["section", f.path, "复核记录", "--from-archive", "--dry-run"]);
  expect((await run(["section", f.path, "复核记录", "--from-archive", "--if-unchanged", snapshot(r2.stderr)])).code).toBe(0);
  expect(read(f.path)).toBe(criteriaOnly);
  expect(criteriaOnly.replace("只支持常青（全文已外移）", "产品裁决：只支持常青浏览器").replace(/\n## 附录\n\n<!-- issuemd:archived kind=criteria key=5 sha256=[0-9a-f]{16} -->\n/, "\n## 附录\n"))
    .toBe(original);
});

test("any part refused → nothing written, every refusal named", async () => {
  const f = fresh(ledger());
  const original = read(f.path);
  writeFileSync(f.manifest, JSON.stringify([{ id: "2", summary: null }]));
  const result = await run(["compact", f.path, "--criteria-manifest", f.manifest, "--section", "不存在", "--bodies", "keep-latest=1", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("nothing written");
  expect(result.stderr).toContain("#2 is open");
  expect(result.stderr).toContain("no visible section '## 不存在'");
  expect(read(f.path)).toBe(original);
  expect(existsSync(f.archive)).toBe(false);

  // A structural refusal anywhere makes it exit 3.
  const g = fresh(ledger().replace("## 附录\n", "## 坏节\n\n<!-- 未闭合\n\n文本\n\n## 附录\n"));
  writeFileSync(g.manifest, JSON.stringify([{ id: "2", summary: null }]));
  const bad = await run(["compact", g.path, "--criteria-manifest", g.manifest, "--section", "坏节", "--dry-run"]);
  expect(bad.code).toBe(3);
  expect(bad.stderr).toContain("#2 is open");
  expect(bad.stderr).toContain("unclosed fence, comment or HTML block");

  // A manifest that cannot be read is named alongside the other refusals.
  writeFileSync(f.manifest, "[{\"id\": 5}]");
  const unreadable = await run(["compact", f.path, "--criteria-manifest", f.manifest, "--section", "不存在", "--dry-run"]);
  expect(unreadable.code).toBe(2);
  expect(unreadable.stderr).toContain("\"id\" must be a string");
  expect(unreadable.stderr).toContain("不存在");
});

test("--if-plan stale → 4; the ledger or the manifest edited after the preview → 4", async () => {
  const f = fresh(ledger());
  writeFileSync(f.manifest, MANIFEST);
  const original = read(f.path);
  const preview = await run(["compact", f.path, ...ALL(f), "--dry-run"]);
  expect(preview.code).toBe(0);
  const plan = planOf(preview.stderr);
  expect((await run(["compact", f.path, ...ALL(f), "--if-plan", `v1:${"0".repeat(64)}`])).code).toBe(4);
  // Different options are a different plan.
  expect((await run(["compact", f.path, "--criteria-manifest", f.manifest, "--section", "复核记录", "--if-plan", plan])).code).toBe(4);
  writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: "改了" }]));
  expect((await run(["compact", f.path, ...ALL(f), "--if-plan", plan])).code).toBe(4);
  writeFileSync(f.manifest, MANIFEST);
  writeFileSync(f.path, original.replace("**第一轮复核（2026-11-01）**：仍可复现", "**第一轮复核（2026-11-01）**：已修改"));
  expect((await run(["compact", f.path, ...ALL(f), "--if-plan", plan])).code).toBe(4);
  writeFileSync(f.path, original);
  expect(existsSync(f.archive)).toBe(false);

  // The manifest changes under the lock, after the early plan check.
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "ledger-locked") writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: "x" }])); });
  try {
    const result = await run(["compact", f.path, ...ALL(f), "--if-plan", plan]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("the manifest changed since the preview");
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
  expect(read(f.path)).toBe(original);
  expect(existsSync(f.archive)).toBe(false);

  // The unchanged plan still applies.
  writeFileSync(f.manifest, MANIFEST);
  expect((await run(["compact", f.path, ...ALL(f), "--if-plan", plan])).code).toBe(0);
});

test("dry-run shows the merged list, the ledger diff and frame headers only", async () => {
  const f = fresh(ledger());
  writeFileSync(f.manifest, MANIFEST);
  const original = read(f.path);
  const result = await run(["compact", f.path, ...ALL(f), "--dry-run"]);
  expect(result.code).toBe(0);
  expect(read(f.path)).toBe(original);
  expect(existsSync(f.archive)).toBe(false);
  // Merged list, in the fixed order criteria → section → bodies.
  const at = (pattern: RegExp) => result.stderr.split("\n").findIndex((line) => pattern.test(line));
  const c = at(/^#5 criteria → x\.archive\.md: cell "只支持常青（全文已外移）"/);
  const s = at(/^section "复核记录": move L\d+–L\d+ \(5 lines/);
  const b = at(/^#2 move L\d+-L\d+ .*\*\*第一轮复核（2026-11-01）\*\*/);
  expect(c).toBeGreaterThanOrEqual(0);
  expect(s).toBeGreaterThan(c);
  expect(b).toBeGreaterThan(s);
  expect(result.stderr).toMatch(/#2 total: move 2 blocks in 1 runs/);
  expect(result.stderr).toMatch(/plan: v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}/);
  // stdout: the ledger diff, then each new frame's heading — no payload diff.
  expect(result.stdout).toContain("-- 步骤 a");
  expect(result.stdout).toContain("archive x.archive.md (new file): append 3 frame(s)");
  expect(result.stdout).toContain("外移的判据");
  expect(result.stdout).not.toContain("+- 步骤 a");
  expect(result.stdout).not.toContain("<!-- issuemd:frame");
});

test("--json merges the items of the three parts", async () => {
  const f = fresh(ledger());
  writeFileSync(f.manifest, MANIFEST);
  const json = JSON.parse((await run(["compact", f.path, ...ALL(f), "--dry-run", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.command).toBe("compact");
  expect(json.dryRun).toBe(true);
  expect(json.plan).toMatch(/^v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
  expect(json.items.map((item: { kind: string }) => item.kind)).toEqual(["criteria", "section", "evidence"]);
  expect(json.items[0]).toMatchObject({ kind: "criteria", id: "5", summary: "只支持常青（全文已外移）" });
  expect(json.items[1]).toMatchObject({ kind: "section", title: "复核记录", lines: 5 });
  expect(json.items[2]).toMatchObject({ kind: "evidence", id: "2" });
  expect(json.items[2].runs).toHaveLength(1);
  expect(json.archive).toMatchObject({ file: "x.archive.md", created: true });
  expect(json.archive.frames).toHaveLength(3);
});

test("no options or nothing to move → (no changes), exit 0; usage errors exit 2", async () => {
  const f = fresh(canonical);
  const bare = await run(["compact", f.path, "--dry-run"]);
  expect(bare.code).toBe(0);
  expect(bare.stdout).toBe("(no changes)\n");
  const none = await run(["compact", f.path, "--bodies", "keep-latest=1", "--dry-run"]);
  expect(none.code).toBe(0);
  expect(none.stdout).toBe("(no changes)\n");
  expect(read(f.path)).toBe(canonical);
  expect(existsSync(f.archive)).toBe(false);

  for (const args of [
    ["--bodies", "keep-latest=1"], // no gate
    ["--bodies", "keep-latest=0", "--dry-run"],
    ["--bodies", "latest=1", "--dry-run"],
    ["--keep", "**第三轮复核**", "--dry-run"], // --keep without --bodies
    ["--bodies", "keep-latest=1", "--dry-run", "--if-plan", `v1:${"0".repeat(64)}`],
    ["--bodies", "keep-latest=1", "--if-plan", "nope"],
    ["--bodies", "keep-latest=1", "--dry-run", "--if-unchanged", "0123456789abcdef"],
  ]) {
    const result = await run(["compact", f.path, ...args]);
    expect(result.code).toBe(2);
  }
  const help = await run(["--help"]);
  expect(help.stdout).toContain("issuemd compact FILE");
  const own = await run(["compact", "--help"]);
  expect(own.stdout).toContain("--bodies");
});

test("--bodies skips unordered ids and merged rows, as --all-open does", async () => {
  const text = ledger()
    .replace("**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n", "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n**第一轮复核**：仍可复现。\n\n**2026-11-05 复核**：仍可复现。\n");
  const f = fresh(text);
  const result = await run(["compact", f.path, "--bodies", "keep-latest=1", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/#3 skip: unordered/);
  expect(result.stderr).toMatch(/#2 move /);
});

test("review: the receipt names only ids that moved; skipped ids are not listed", async () => {
  const text = ledger()
    .replace("**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n", "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n**第一轮复核**：仍可复现。\n\n**2026-11-05 复核**：仍可复现。\n");
  const f = fresh(text);
  const { applied } = await compact(f.path, ["--bodies", "keep-latest=1"]);
  expect(applied.code).toBe(0);
  const receipt = applied.stderr.split("\n").find((line) => line.startsWith("wrote "))!;
  expect(receipt).toContain("compact: 1 frame(s) moved to x.archive.md (#2)");
  expect(receipt).not.toContain("#3");
  expect(receipt).not.toContain("#4");
});

test("review: plan-gated previews say --if-plan TOKEN, not --if-unchanged", async () => {
  const f = fresh(ledger());
  writeFileSync(f.manifest, MANIFEST);
  const preview = await run(["compact", f.path, ...ALL(f), "--dry-run"]);
  expect(preview.stderr).toContain(`add --if-plan ${planOf(preview.stderr)}`);
  expect(preview.stderr).not.toContain("add --if-unchanged");
  const none = await run(["compact", fresh(canonical).path, "--dry-run"]);
  // Nothing to apply: the snapshot line says so (round 41 A13).
  expect(none.stdout).toStartWith("(no changes)");
  expect(none.stderr).toContain("(no changes to apply)");
  expect(none.stderr).not.toContain("add --if-unchanged");
  const close = await run(["close", f.path, "--criteria-manifest", f.manifest, "--dry-run"]);
  expect(close.code).toBe(0);
  expect(close.stderr).toContain(`add --if-plan ${planOf(close.stderr)}`);
  expect(close.stderr).not.toContain("add --if-unchanged");
  // The single-id verb stays snapshot-gated.
  const single = await run(["close", f.path, "5", "--criteria-to-archive", "--dry-run"]);
  expect(single.stderr).toContain("add --if-unchanged");
});

test("review: a duplicate --section title names the section --occurrence route", async () => {
  const f = fresh(ledger().replace("## 附录\n", "## 复核记录\n\n第二份。\n\n## 附录\n"));
  const result = await run(["compact", f.path, "--section", "复核记录", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(`issuemd section '${f.path}' "复核记录" --to-archive --occurrence N`);
});

test("review: nothing to move still carries plan in --json; --keep repeats are one", async () => {
  const f = fresh(canonical);
  const json = JSON.parse((await run(["compact", f.path, "--bodies", "keep-latest=1", "--dry-run", "--json"])).stdout);
  expect(json.noChanges).toBe(true);
  expect(json.plan).toMatch(/^v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
  const g = fresh(ledger());
  const result = await run(["compact", g.path, "--bodies", "keep-latest=1", "--keep", "不存在", "--keep", "**不存在**", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr.split("\n").filter((line) => line === "#2 note: --keep **不存在** is not a round head here; ignored")).toHaveLength(1);
});
