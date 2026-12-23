import { expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { parseArchive } from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { printedToken, canonical, tempDir, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 37 C, Task 10 (spec §10): `issuemd compact` — criteria, section and
// body evidence moves in one preview and one commit.

const root = tempDir("issuemd-round37-compact-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const copy = (from: { dir: string }) => {
  const dir = join(root, `${++seq}`);
  cpSync(from.dir, dir, { recursive: true });
  return { dir, path: join(dir, "x.md"), archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = printedToken;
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
const ALL = ["--section", "复核记录", "--bodies", "keep-latest=1"];

async function compact(path: string, args: string[]) {
  const preview = await run(["compact", path, ...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["compact", path, ...args, "--if-plan", planOf(preview.stderr)]);
  return { preview, applied };
}

test.skipIf(!archiveWrites)("compact combines sections and bodies in one write", async () => {
  const f = fresh(ledger());
  const twin = copy(f);
  const original = read(f.path);
  const { applied } = await compact(f.path, ALL);
  expect(applied.code).toBe(0);
  // One write, one new snapshot.
  expect(applied.stderr.split("\n").filter((line) => line.startsWith("wrote "))).toHaveLength(1);
  const all = frames(f.archive);
  expect(all.map((frame) => frame.kind)).toEqual(["section", "evidence"]);
  const text = read(f.path);
  expect(text).toContain("<!-- issuemd:archived kind=section ");
  expect(text).toContain("<!-- issuemd:archived kind=evidence key=2 ");
  expect(text).toContain("**第三轮复核（2026-11-20）**：已修一半。");
  expect(text).not.toContain("- 步骤 a");
  const checked = JSON.parse((await run(["check", f.path, "--json"])).stdout);
  expect(checked.diagnostics.errors).toEqual([]);
  expect(checked.diagnostics.warnings.map((w: { code: string }) => w.code)).not.toContain("W278");

  // The same two verbs one by one give the same bytes.
  const s = await run(["section", twin.path, "复核记录", "--to-archive", "--dry-run"]);
  expect((await run(["section", twin.path, "复核记录", "--to-archive", "--if-unchanged", snapshot(s.stderr)])).code).toBe(0);
  const b = await run(["body", twin.path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", twin.path, "--all-open", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(b.stderr)])).code).toBe(0);
  expect(read(f.path)).toBe(read(twin.path));
  expect(read(f.archive)).toBe(read(twin.archive));

  // Moving each part back restores the ledger byte for byte.
  const r1 = await run(["body", f.path, "2", "--from-archive", "--dry-run"]);
  expect((await run(["body", f.path, "2", "--from-archive", "--if-unchanged", snapshot(r1.stderr)])).code).toBe(0);
  const r2 = await run(["section", f.path, "复核记录", "--from-archive", "--dry-run"]);
  expect((await run(["section", f.path, "复核记录", "--from-archive", "--if-unchanged", snapshot(r2.stderr)])).code).toBe(0);
  expect(read(f.path)).toBe(original);
});

test("any part refused → nothing written, every refusal named", async () => {
  const f = fresh(ledger());
  const original = read(f.path);
  const result = await run(["compact", f.path, "--section", "不存在", "--section", "也不存在", "--bodies", "keep-latest=1", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("nothing written");
  expect(result.stderr).toContain("no visible section '## 也不存在'");
  expect(result.stderr).toContain("no visible section '## 不存在'");
  expect(read(f.path)).toBe(original);
  expect(existsSync(f.archive)).toBe(false);

  // A structural refusal anywhere makes it exit 3.
  const g = fresh(ledger().replace("## 附录\n", "## 坏节\n\n<!-- 未闭合\n\n文本\n\n## 附录\n"));
  const bad = await run(["compact", g.path, "--section", "不存在", "--section", "坏节", "--dry-run"]);
  expect(bad.code).toBe(3);
  expect(bad.stderr).toContain("no visible section '## 不存在'");
  expect(bad.stderr).toContain("unclosed comment or HTML block in it hides");
});

test.skipIf(!archiveWrites)("--if-plan stale → 4; the ledger edited after the preview → 4", async () => {
  const f = fresh(ledger());
  const original = read(f.path);
  const preview = await run(["compact", f.path, ...ALL, "--dry-run"]);
  expect(preview.code).toBe(0);
  const plan = planOf(preview.stderr);
  expect((await run(["compact", f.path, ...ALL, "--if-plan", `v1:${"0".repeat(64)}`])).code).toBe(4);
  // Different options are a different plan.
  expect((await run(["compact", f.path, "--section", "复核记录", "--if-plan", plan])).code).toBe(4);
  writeFileSync(f.path, original.replace("**第一轮复核（2026-11-01）**：仍可复现", "**第一轮复核（2026-11-01）**：已修改"));
  expect((await run(["compact", f.path, ...ALL, "--if-plan", plan])).code).toBe(4);
  writeFileSync(f.path, original);
  expect(existsSync(f.archive)).toBe(false);

  // The unchanged plan still applies.
  expect((await run(["compact", f.path, ...ALL, "--if-plan", plan])).code).toBe(0);
});

test.skipIf(!archiveWrites)("dry-run shows the merged list, the ledger diff and frame headers only", async () => {
  const f = fresh(ledger());
  const original = read(f.path);
  const result = await run(["compact", f.path, ...ALL, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(read(f.path)).toBe(original);
  expect(existsSync(f.archive)).toBe(false);
  // Merged list, in the fixed order section → bodies.
  const at = (pattern: RegExp) => result.stderr.split("\n").findIndex((line) => pattern.test(line));
  const s = at(/^section "复核记录": move L\d+–L\d+ \(5 lines/);
  const b = at(/^#2 move L\d+-L\d+ .*\*\*第一轮复核（2026-11-01）\*\*/);
  expect(s).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(s);
  expect(result.stderr).toMatch(/#2 total: move 2 blocks in 1 runs/);
  expect(result.stderr).toMatch(/plan: v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}/);
  // stdout: the ledger diff, then each new frame's heading — no payload diff.
  expect(result.stdout).toContain("-- 步骤 a");
  expect(result.stdout).toContain("archive x.archive.md (new file): append 2 frame(s)");
  expect(result.stdout).not.toContain("+- 步骤 a");
  expect(result.stdout).not.toContain("<!-- issuemd:frame");
});

test.skipIf(!archiveWrites)("--json merges the items of the two parts", async () => {
  const f = fresh(ledger());
  const json = JSON.parse((await run(["compact", f.path, ...ALL, "--dry-run", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.command).toBe("compact");
  expect(json.dryRun).toBe(true);
  expect(json.plan).toMatch(/^v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
  expect(json.items.map((item: { kind: string }) => item.kind)).toEqual(["section", "evidence"]);
  expect(json.items[0]).toMatchObject({ kind: "section", title: "复核记录", lines: 5 });
  expect(json.items[1]).toMatchObject({ kind: "evidence", id: "2" });
  expect(json.items[1].runs).toHaveLength(1);
  expect(json.archive).toMatchObject({ file: "x.archive.md", created: true });
  expect(json.archive.frames).toHaveLength(2);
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

test.skipIf(!archiveWrites)("review: plan-gated previews say --if-plan TOKEN, not --if-unchanged", async () => {
  const f = fresh(ledger());
  const preview = await run(["compact", f.path, ...ALL, "--dry-run"]);
  expect(preview.stderr).toContain(`add --if-plan ${planOf(preview.stderr)}`);
  expect(preview.stderr).not.toContain("add --if-unchanged");
  const none = await run(["compact", fresh(canonical).path, "--dry-run"]);
  // Nothing to apply: the snapshot line says so (round 41 A13).
  expect(none.stdout).toStartWith("(no changes)");
  expect(none.stderr).toContain("(no changes to apply)");
  expect(none.stderr).not.toContain("add --if-unchanged");
});

test("review: a duplicate --section title names the section --occurrence route", async () => {
  const f = fresh(ledger().replace("## 附录\n", "## 复核记录\n\n第二份。\n\n## 附录\n"));
  const result = await run(["compact", f.path, "--section", "复核记录", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(`issuemd section ${ledgerArgument(f.path)} "复核记录" --to-archive --occurrence N`);
});

test.skipIf(!archiveWrites)("review: nothing to move still carries plan in --json; --keep repeats are one", async () => {
  const f = fresh(canonical);
  const json = JSON.parse((await run(["compact", f.path, "--bodies", "keep-latest=1", "--dry-run", "--json"])).stdout);
  expect(json.noChanges).toBe(true);
  expect(json.plan).toMatch(/^v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
  const g = fresh(ledger());
  const result = await run(["compact", g.path, "--bodies", "keep-latest=1", "--keep", "不存在", "--keep", "**不存在**", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr.match(/\*\*不存在\*\*/gu)).toHaveLength(1);
});


test("compact explains that nothing was selected, even if rounds are available", async () => {
  const before = ledger();
  const f = fresh(before);
  const text = await run(["compact", f.path, "--dry-run"]);
  expect(text.code).toBe(0);
  expect(text.stderr).toContain("no part selected");
  for (const flag of ["--bodies", "--section"]) expect(text.stderr).toContain(flag);
  const json = await run(["compact", f.path, "--dry-run", "--json"]);
  expect(JSON.parse(json.stdout)).toMatchObject({ ok: true, dryRun: true, noChanges: true, reason: "no-parts", selectedParts: [], items: [] });
  expect(read(f.path)).toBe(before);
  expect(existsSync(f.archive)).toBe(false);
});
