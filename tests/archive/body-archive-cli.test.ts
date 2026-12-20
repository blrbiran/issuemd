import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __commitWithArchiveForTest } from "../commit-seam.js";
import { parseArchive } from "../../src/archive-file.js";
import { printedToken, canonical, tempDir, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { ARCHIVE_HEADER } from "../zh.js";

// Round 37 C, Task 4 (spec §5, §9, §11, §15): `body --to-archive`,
// `--all-open` and `--from-archive` end to end.

const root = tempDir("issuemd-round37-body-archive-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = printedToken;

const ROUNDS2 = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "- 步骤 a",
  "- 步骤 b",
  "",
  "**注**：Safari 也一样。",
  "",
  "**结论**：先改 CSS。",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  "",
  "**第三轮复核（2026-11-20）**：已修一半。",
];
const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const CRITERIA3 = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n";
const CRITERIA4 = "**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n";
const with2 = (text = canonical, rounds = ROUNDS2) => text.replace(CRITERIA2, CRITERIA2 + rounds.join("\n") + "\n");
/** #3: one round with only a number, one with only a date — they cannot be ordered. */
const unordered3 = (text: string) => text.replace(CRITERIA3, CRITERIA3 + [
  "",
  "**第一轮复核**：仍可复现。",
  "",
  "**2026-11-05 复核**：仍可复现。",
].join("\n") + "\n");

const moveDry = (path: string, ...extra: string[]) => run(["body", path, "2", "--to-archive", "--keep-latest", "1", "--dry-run", ...extra]);
async function apply(path: string, args: string[]) {
  const preview = await run(["body", path, ...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  return run(["body", path, ...args, "--if-unchanged", snapshot(preview.stderr)]);
}

test.skipIf(!archiveWrites)("dry-run reports excerpts and frame headers without repeating the archived payload", async () => {
  const f = fresh(with2());
  const result = await moveDry(f.path);
  expect(result.code).toBe(0);
  const lines = result.stderr.split("\n");
  const first = lines.findIndex((line) => line.startsWith("#2 move "));
  expect(lines[first]).toMatch(/^#2 move L\d+-L\d+ \(4 lines, [\d,]+ bytes\) \*\*第一轮复核（2026-11-01）\*\* \[round 1, 2026-11-01\]$/);
  expect(lines[first + 1]).toBe("     | 仍可复现，见 #3。");
  expect(lines[first + 2]).toBe("     | … 3 more lines");
  expect(result.stderr).toMatch(/#2 keep L\d+ \*\*注\*\* \[structural label\]/);
  expect(result.stderr).toMatch(/#2 move L\d+-L\d+ \(1 lines, [\d,]+ bytes\) \*\*第二轮复核（2026-11-10）\*\* \[round 2, 2026-11-10\]/);
  expect(result.stderr).toMatch(/#2 keep L\d+(-L\d+)? \*\*第三轮复核（2026-11-20）\*\* \[latest 1\]/);
  expect(result.stderr).toMatch(/#2 keep L\d+(-L\d+)? \*\*结论\*\* \[stop label\]/);
  expect(result.stderr).toMatch(/#2 total: move 2 blocks in 2 runs, [\d,]+ bytes; keep \d+; skip 0/);
  expect(read(f.path)).toBe(with2());
  expect(result.stdout).toContain("-**第一轮复核（2026-11-01）**：仍可复现，见 #3。");
  expect(result.stdout).toContain("+**外移记录**：");
  expect(result.stdout).not.toContain("+**第一轮复核");
  expect(result.stdout).not.toContain("+- 步骤 a");
  expect(result.stdout).toContain("### #2 外移的旧轮次：第一轮复核（2026-11-01）（1 块；issuemd 外置，勿手改）");
  expect(result.stdout).toMatch(/x\.archive\.md/);
  expect(result.stdout).toMatch(/4 lines, [\d,]+ bytes/);

  const json = JSON.parse((await moveDry(f.path, "--json")).stdout);
  expect(json.ok).toBe(true);
  expect(json.command).toBe("body");
  expect(json.dryRun).toBe(true);
  expect(json.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(json.items).toHaveLength(1);
  const item = json.items[0];
  expect(item.id).toBe("2");
  expect(item.runs).toHaveLength(2);
  expect(item.runs[0].blocks[0].label).toBe("第一轮复核（2026-11-01）");
  expect(item.runs[0].blocks[0].order).toEqual({ date: "2026-11-01", round: 1 });
  expect(item.runs[0].blocks[0].riding).toEqual([]);
  expect(item.runs[0].blocks[0].lines).toEqual(ROUNDS2.slice(1, 5));
  expect(item.runs[0].lines).toBe(4);
  expect(item.runs[0].bytes).toBe(Buffer.byteLength(ROUNDS2.slice(1, 5).join("\n")));
  expect(item.kept).toContainEqual({ label: "第三轮复核（2026-11-20）", reason: "latest 1" });
  expect(item.skipped).toEqual([]);
  expect(json.archive.file).toBe("x.archive.md");
  expect(json.archive.frames).toHaveLength(2);
  expect(json.archive.frames[0].kind).toBe("evidence");
  expect(Array.isArray(json.warnings)).toBe(true);
});

test.skipIf(!archiveWrites).each(["\n", "\r\n"])("adjacent evidence moves share a label and restore each byte (%j)", async (eol) => {
  const labels = ["第一轮复核（2026-11-01）", "第二轮复核（2026-11-10）", "第三轮复核（2026-11-20）"];
  const original = with2(canonical, ["", ...labels.map((label, index) => `**${label}**：证据 ${index + 1}。`).join("\n\n").split("\n")])
    .replaceAll("\n", eol);
  const f = fresh(original);
  for (const label of labels) expect((await apply(f.path, ["2", "--to-archive", "--block", label])).code).toBe(0);
  expect(read(f.path).match(/^\*\*外移记录(?: \d+)?\*\*/gm)).toHaveLength(1);
  expect(read(f.path).match(/^<!-- issuemd:archived kind=evidence /gm)).toHaveLength(3);
  expect((await run(["check", f.path, "--strict"])).code).toBe(0);
  expect((await apply(f.path, ["2", "--from-archive"])).code).toBe(0);
  expect(read(f.path)).toBe(original);
});

test.skipIf(!archiveWrites)("apply then from-archive is byte-identical", async () => {
  const original = with2();
  const f = fresh(original);
  const moved = await apply(f.path, ["2", "--to-archive", "--keep-latest", "1"]);
  expect(moved.code).toBe(0);
  const after = read(f.path);
  expect(after).not.toContain("**第一轮复核（2026-11-01）**");
  expect(after).toContain("**外移记录**：1 块旧轮次已外移到归档文件");
  expect(after).toContain("**外移记录 2**：1 块旧轮次已外移到归档文件");
  expect(after).toContain("**第三轮复核（2026-11-20）**");
  expect(parseArchive(Buffer.from(read(f.archive))).frames).toHaveLength(2);
  expect((await run(["check", f.path])).code).toBe(0);

  const restored = await apply(f.path, ["2", "--from-archive"]);
  expect(restored.code).toBe(0);
  expect(read(f.path)).toBe(original);
  expect(parseArchive(Buffer.from(read(f.archive))).frames).toHaveLength(2);
});

test.skipIf(!archiveWrites)("rerun after success is (no changes)", async () => {
  const f = fresh(with2());
  expect((await apply(f.path, ["2", "--to-archive", "--keep-latest", "1"])).code).toBe(0);
  const bytes = read(f.path);
  const archive = read(f.archive);
  const again = await moveDry(f.path);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  const real = await run(["body", f.path, "2", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(again.stderr)]);
  expect(real.code).toBe(0);
  expect(real.stdout).toBe("(no changes)\n");
  expect(read(f.path)).toBe(bytes);
  expect(read(f.archive)).toBe(archive);
});

test.skipIf(!archiveWrites)("all-open skips unordered ids", async () => {
  const f = fresh(unordered3(with2()));
  const result = await apply(f.path, ["--all-open", "--to-archive", "--keep-latest", "1"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/#3 .*unordered/);
  const after = read(f.path);
  expect(after).not.toContain("**第一轮复核（2026-11-01）**");
  expect(after).toContain("**第一轮复核**：仍可复现。");
  expect(after).toContain("**2026-11-05 复核**：仍可复现。");
  expect(parseArchive(Buffer.from(read(f.archive))).frames).toHaveLength(2);
});

test("single id with unordered rounds is 3 and names the pair and --block", async () => {
  const f = fresh(unordered3(canonical));
  const result = await run(["body", f.path, "3", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("**第一轮复核**");
  expect(result.stderr).toContain("**2026-11-05 复核**");
  expect(result.stderr).toContain("--block");
});

test("all-open: structural error in one id writes nothing", async () => {
  // #4's old round has a label no frame heading can carry ('-->').
  const text = with2().replace(CRITERIA4, CRITERIA4 + [
    "",
    "**第一轮复核（2026-11-01）a-->b**：旧。",
    "",
    "**第二轮复核（2026-11-10）**：新。",
  ].join("\n") + "\n");
  const f = fresh(text);
  const preview = await run(["body", f.path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(preview.code).toBe(3);
  expect(preview.stderr).toContain("#4");
  // There is no apply token for a refused preview; a read snapshot cannot apply it.
  const current = JSON.parse((await run(["show", f.path, "2", "--json"])).stdout).snapshot as string;
  const real = await run(["body", f.path, "--all-open", "--to-archive", "--keep-latest", "1", "--if-unchanged", current]);
  expect(real.code).toBe(4);
  expect(read(f.path)).toBe(text);
  expect(() => read(f.archive)).toThrow();
});

test("requires --dry-run or --if-unchanged", async () => {
  const f = fresh(with2());
  expect((await run(["body", f.path, "2", "--to-archive", "--keep-latest", "1"])).code).toBe(2);
  expect((await run(["body", f.path, "2", "--from-archive"])).code).toBe(2);
  expect((await run(["body", f.path, "--all-open", "--to-archive", "--keep-latest", "1"])).code).toBe(2);
  expect(read(f.path)).toBe(with2());
});

test("option rules are usage errors", async () => {
  const f = fresh(with2());
  const body = join(f.dir, "b.md");
  writeFileSync(body, "x\n");
  const cases: string[][] = [
    ["2", "--to-archive", "--from-archive", "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "1", "--body-file", body, "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "1", "--append", "--body-file", body, "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "1", "--move-evidence", "注", "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "1", "--drop-block", "注", "--dry-run"],
    ["--to-archive", "--keep-latest", "1", "--from-manifest", body, "--dry-run"],
    ["2", "--from-archive", "--body-file", body, "--dry-run"],
    ["2", "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"],
    ["--all-open", "--to-archive", "--dry-run"],
    ["--all-open", "--to-archive", "--block", "第一轮复核（2026-11-01）", "--dry-run"],
    ["2", "--to-archive", "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "1", "--block", "第一轮复核（2026-11-01）", "--dry-run"],
    ["2", "--to-archive", "--block", "第一轮复核（2026-11-01）", "--block", "第二轮复核（2026-11-10）", "--occurrence", "1", "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "0", "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "x", "--dry-run"],
    ["2", "--to-archive", "--keep-latest", "1", "--keep", "不存在的标签", "--dry-run"],
    ["2", "--keep-latest", "1", "--dry-run"],
    ["2", "--from-archive", "--keep-latest", "1", "--dry-run"],
  ];
  for (const args of cases) {
    const result = await run(["body", f.path, ...args]);
    if (result.code !== 2) throw new Error(`${args.join(" ")}: exit ${result.code}: ${result.stderr}`);
  }
  expect(read(f.path)).toBe(with2());
});

test.skipIf(!archiveWrites)("--block and --keep are repeatable", async () => {
  const f = fresh(with2());
  const blocks = await run(["body", f.path, "2", "--to-archive", "--block", "第一轮复核（2026-11-01）", "--block", "**第三轮复核（2026-11-20）**", "--dry-run", "--json"]);
  expect(blocks.code).toBe(0);
  const item = JSON.parse(blocks.stdout).items[0];
  expect(item.runs.flatMap((r: { blocks: { label: string }[] }) => r.blocks.map((b) => b.label)))
    .toEqual(["第一轮复核（2026-11-01）", "第三轮复核（2026-11-20）"]);
  const keeps = await run(["body", f.path, "2", "--to-archive", "--keep-latest", "1", "--keep", "第一轮复核（2026-11-01）", "--keep", "第二轮复核（2026-11-10）", "--dry-run"]);
  expect(keeps.code).toBe(0);
  expect(keeps.stdout).toBe("(no changes)\n");
});

test("closed id --to-archive is 2; --from-archive on a closed id is 2", async () => {
  const f = fresh(with2());
  expect((await run(["body", f.path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"])).code).toBe(2);
  expect((await run(["body", f.path, "1", "--from-archive", "--dry-run"])).code).toBe(2);
  expect((await run(["body", f.path, "99", "--to-archive", "--keep-latest", "1", "--dry-run"])).code).toBe(1);
});

test.skipIf(!archiveWrites)("--from-archive with a missing frame is 3", async () => {
  const f = fresh(with2());
  expect((await apply(f.path, ["2", "--to-archive", "--keep-latest", "1"])).code).toBe(0);
  const moved = read(f.path);
  writeFileSync(f.archive, ARCHIVE_HEADER("x.md").join("\n") + "\n");
  const result = await run(["body", f.path, "2", "--from-archive", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("W278");
  expect(read(f.path)).toBe(moved);
});

test.skipIf(!archiveWrites)("an older archive copy lacking an earlier run of the same id is refused (relied by sha)", async () => {
  // Move round 1 and 2 (keeping two), then lose the archive, then move again.
  const f = fresh(with2());
  expect((await apply(f.path, ["2", "--to-archive", "--block", "第一轮复核（2026-11-01）"])).code).toBe(0);
  const archive = read(f.archive);
  expect(parseArchive(Buffer.from(archive)).frames).toHaveLength(1);
  // An older copy: header only, without the frame the ledger points to.
  writeFileSync(f.archive, ARCHIVE_HEADER("x.md").join("\n") + "\n");
  const before = read(f.path);
  const preview = await run(["body", f.path, "2", "--to-archive", "--block", "第二轮复核（2026-11-10）", "--dry-run"]);
  expect(preview.code).toBe(3);
  expect(preview.stderr).toContain("W278");
  expect(read(f.path)).toBe(before);
});

test.skipIf(!archiveWrites)("beforePublish runs under the lock; a returned string is exit 3 and nothing is written", async () => {
  const text = with2();
  const f = fresh(text);
  let seen: string[] | undefined;
  const { result } = await __commitWithArchiveForTest(f.path, (_ledger, lines) => ({
    candidate: lines.map((line) => line === "**第三轮复核（2026-11-20）**：已修一半。" ? "**第三轮复核（2026-11-20）**：已修。" : line),
    frames: [{ kind: "evidence", key: "2", date: "2026-12-02", payload: ["x"], label: "l", blocks: 1 }],
  }), false, {
    beforePublish: (lockedLines) => {
      seen = lockedLines;
      return "conservation failed (test)";
    },
  });
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("conservation failed (test)");
  expect(seen).toEqual(text.replace(/\n$/, "").split("\n"));
  expect(read(f.path)).toBe(text);
  expect(() => read(f.archive)).toThrow();
});

// Parked item 3 (T4b): a merged open row is named as skipped only when one of
// its ids has a body with round blocks — otherwise there is nothing to skip.
test.skipIf(!archiveWrites)("all-open names a merged open row as skipped only when its body has round blocks", async () => {
  const merged = (text: string) => text.replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", "| 3, 4 | 部分解决 | P2 | 导出 CSV 丢空行 |\n");
  const quiet = fresh(merged(with2()));
  const plain = await run(["body", quiet.path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(plain.code).toBe(0);
  expect(plain.stderr).not.toContain("skip: the ids share open row");
  expect(plain.stderr).toContain("#2 move ");

  const loud = fresh(merged(with2(canonical.replace(CRITERIA4, CRITERIA4 + "\n**第一轮复核（2026-11-01）**：旧。\n\n**第二轮复核（2026-11-10）**：新。\n"))));
  const named = await run(["body", loud.path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(named.code).toBe(0);
  expect(named.stderr).toMatch(/#3, 4 skip: the ids share open row L\d+; split it first \(/);
  expect(named.stderr).toContain(`split it first (issuemd split ${ledgerArgument(loud.path)} ID)`);
});

// Parked item 5 (T4d): an archive file that cannot even be looked up (the
// directory cannot be listed) is a refusal like every other archive read, not
// an uncaught exception.
test.skipIf(!archiveWrites)("--from-archive refuses when the archive file cannot be looked up", async () => {
  const text = with2().replace("## 附录\n", "## 复核记录\n\n- 旧记录\n\n## 附录\n");
  const f = fresh(text);
  expect((await apply(f.path, ["2", "--to-archive", "--keep-latest", "1"])).code).toBe(0);
  const s = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect((await run(["section", f.path, "复核记录", "--to-archive", "--if-unchanged", snapshot(s.stderr)])).code).toBe(0);
  chmodSync(f.dir, 0o100); // files open by name; the directory cannot be listed
  try {
    const body = await run(["body", f.path, "2", "--from-archive", "--dry-run"]);
    expect(body.code).toBe(3);
    expect(body.stderr).toMatch(/evidence pointer block\(s\) but .*EACCES.*nothing restored/);
    const section = await run(["section", f.path, "复核记录", "--from-archive", "--dry-run"]);
    expect(section.code).toBe(3);
    expect(section.stderr).toMatch(/pointer block\(s\) but .*EACCES.*nothing restored/);
  } finally {
    chmodSync(f.dir, 0o700);
  }
});
