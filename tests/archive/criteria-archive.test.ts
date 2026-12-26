import { expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { run } from "../../src/cli.js";
import { parseArchive } from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { built } from "../built.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { legacyCloseForm } from "../kit.js";
import { legacyCriteriaMoved } from "../legacy-archive.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 37 C, Task 9 (spec §4.3, §6.2, §6.3, §15): long closed criteria
// cells move to the archive file; every read path keeps reading the original.

const root = tempDir("issuemd-round37-criteria-archive-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
/** A copy of a ledger and its archive file in a new directory. */
const copy = (from: { dir: string }) => {
  const dir = join(root, `${++seq}`);
  cpSync(from.dir, dir, { recursive: true });
  return { dir, path: join(dir, "x.md"), archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const frames = (path: string) => parseArchive(Buffer.from(read(path))).frames;
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);
const listed = async (path: string, id: string) =>
  JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout)
    .issues.find((issue: { id: string }) => issue.id === id);
const checkJson = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);
const codesOf = (json: { diagnostics: { errors: { code: string }[]; warnings: { code: string; id?: string }[] } }) =>
  [...json.diagnostics.errors, ...json.diagnostics.warnings].map((diagnostic) => diagnostic.code);

/** #1's cell has three provable items and no record. */
const FLAT = "1. 甲；2. 乙；3. 丙";
const base = () => canonical
  .replace("| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |", `| 1 | 已修 | P3 | 登录页闪烁 | ${FLAT} |`)
  .replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：\n\n1. 重启后保持宽度\n2. 拖拽；松手后生效\n3. 双击复位");

/** canonical + #2 closed by default (body frame + criteria items record). */
async function closedLedger() {
  const f = fresh(base());
  const closed = await run(["close", f.path, "2"]);
  expect(closed.code).toBe(0);
  expect(read(f.path)).toContain("### 关闭判据记录 #2");
  return f;
}

const moveOut = legacyCriteriaMoved;

test.skipIf(!archiveWrites)("summary none keeps the moved marker and the original criteria readable", async () => {
  const f = await closedLedger();
  const before = (await show(f.path, "2")).criteriaItems;
  moveOut(f.path, "2", "");
  const after = await show(f.path, "2");
  expect(after.criteria).toBe("（全文已外移）");
  expect(after.criteriaItems).toEqual(before);
  expect(codesOf(await checkJson(f.path))).not.toContain("W278");
  unlinkSync(f.archive);
  expect(codesOf(await checkJson(f.path))).toContain("W294");
});

test.skipIf(!archiveWrites)("criteriaItems unchanged after move (with record, without record, kept body)", async () => {
  const f = await closedLedger();
  // #3 closed with --keep-body: its items come from the kept body's occurrences.
  expect((await run(["close", f.path, "3", "--keep-body"])).code).toBe(0);
  const ids = ["1", "2", "3"];
  const before = new Map<string, unknown>();
  for (const id of ids) {
    const view = await show(f.path, id);
    before.set(id, view.criteriaItems);
    expect((await listed(f.path, id)).criteriaItems).toEqual(view.criteriaItems);
  }
  expect(before.get("1")).toEqual(["甲", "乙", "丙"]);
  expect(before.get("2")).toEqual(["重启后保持宽度", "拖拽；松手后生效", "双击复位"]);
  for (const id of ids) moveOut(f.path, id);
  for (const id of ids) {
    const view = await show(f.path, id);
    expect(view.criteria).toEndWith("（全文已外移）");
    expect(view.criteriaItems).toEqual(before.get(id));
    expect(view.criteriaArchived).toMatchObject({ file: "x.archive.md" });
    expect(view.criteriaArchived.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(view.criteriaUnavailable).toBeUndefined();
    const entry = await listed(f.path, id);
    expect(entry.criteria).toBe(view.criteria);
    expect(entry.criteriaItems).toEqual(view.criteriaItems);
  }
  // The record moved with the cell: it is in the frame, not in 附录.
  const text = read(f.path);
  expect(text).not.toContain("### 关闭判据记录 #2");
  const frame = frames(f.archive).find((candidate) => candidate.kind === "criteria" && candidate.key === "2")!;
  expect(frame.heading).toBe("### #2 外移的判据（issuemd 外置，勿手改）");
  expect(frame.payload[0]).toBe("1. 重启后保持宽度；2. 拖拽；松手后生效；3. 双击复位");
  expect(frame.payload[1]).toBe("");
  expect(frame.payload[2]).toStartWith("### 关闭判据记录 #2（");
  expect(frames(f.archive).find((candidate) => candidate.kind === "criteria" && candidate.key === "1")!.payload).toEqual([FLAT]);
  for (const id of ids) expect(text).toMatch(new RegExp(`<!-- issuemd:archived kind=criteria key=${id} sha256=[0-9a-f]{16} -->`));
  const codes = codesOf(await checkJson(f.path));
  for (const code of ["W278", "W279"]) expect(codes).not.toContain(code);
});

test.skipIf(!archiveWrites)("reopen uses original criteria; the criteria marker goes, the frame stays", async () => {
  const f = await closedLedger();
  // #3: closed with explicit criteria, so reopen appends **关闭时判据**.
  expect((await run(["close", f.path, "3", "--status", "已修", "--criteria", "导出 3 行；人工核对"])).code).toBe(0);
  const twin = copy(f);
  for (const id of ["1", "2", "3"]) moveOut(f.path, id);
  for (const id of ["1", "2", "3"]) {
    expect((await run(["reopen", f.path, id])).code).toBe(0);
    expect((await run(["reopen", twin.path, id])).code).toBe(0);
  }
  // Byte for byte what reopening the unmoved ledger gives.
  expect(read(f.path)).toBe(read(twin.path));
  expect(read(f.path)).toContain("**关闭时判据**：导出 3 行；人工核对");
  expect(read(f.path)).not.toContain("kind=criteria");
  expect(frames(f.archive).filter((frame) => frame.kind === "criteria")).toHaveLength(3);
  const codes = codesOf(await checkJson(f.path));
  for (const code of ["W278", "W279"]) expect(codes).not.toContain(code);
});

test.skipIf(!archiveWrites)("missing archive: criteriaItems [] with criteriaUnavailable; the summary is never split", async () => {
  const f = fresh(base());
  moveOut(f.path, "1", "1. 甲；2. 乙");
  unlinkSync(f.archive);
  const shown = await run(["show", f.path, "1", "--json"]);
  expect(shown.code).toBe(0);
  const view = JSON.parse(shown.stdout);
  expect(view.criteriaItems).toEqual([]);
  expect(view.criteriaUnavailable).toContain("not beside the ledger");
  expect(view.criteriaJoined).toBeUndefined();
  expect(shown.stderr).toMatch(/warning: #1's criteria were moved to the archive file/);
  const entry = await listed(f.path, "1");
  expect(entry.criteriaItems).toEqual([]);
  expect(entry.criteriaUnavailable).toContain("not beside the ledger");
  const reopen = await run(["reopen", f.path, "1"]);
  expect(reopen.code).toBe(3);
  const check = await checkJson(f.path);
  expect(check.diagnostics.warnings.some((warning: { code: string }) => warning.code === "W294")).toBe(true);
});

// Round 40 §5 (#249): the rewrite needs --replace-archived-criteria, and the
// frame it orphans is reported by W279 at once (it used to be silent).
test.skipIf(!archiveWrites)("close --criteria rewrites an archived cell: marker removed, note given", async () => {
  const f = fresh(base());
  moveOut(f.path, "1");
  expect((await run(["close", f.path, "1", "--criteria", "新的判据"])).code).toBe(2);
  const rewrite = await run(["close", f.path, "1", "--criteria", "新的判据", "--replace-archived-criteria"]);
  expect(rewrite.code).toBe(0);
  expect(rewrite.stderr).toMatch(/#1 criteria were archived; the new cell replaces the short summary, the archived frame [0-9a-f]{16} stays/);
  const text = read(f.path);
  expect(text).toContain("| 1 | 已修 | P3 | 登录页闪烁 | 新的判据 |");
  expect(text).not.toContain("kind=criteria");
  expect(frames(f.archive).filter((frame) => frame.kind === "criteria")).toHaveLength(1);
  const view = await show(f.path, "1");
  expect(view.criteriaItems).toEqual(["新的判据"]);
  expect(view.criteriaArchived).toBeUndefined();
  const codes = codesOf(await checkJson(f.path));
  expect(codes).not.toContain("W278");
  expect(codes).toContain("W279");
});

test.skipIf(!archiveWrites)("show --archived on a closed id prints the original criteria after the body", async () => {
  const f = await closedLedger();
  const before = await run(["show", f.path, "2", "--archived"]);
  expect(before.code).toBe(0);
  moveOut(f.path, "2");
  moveOut(f.path, "1");
  const after = await run(["show", f.path, "2", "--archived"]);
  expect(after.code).toBe(0);
  expect(after.stdout).toBe(`${before.stdout}\n**判据（外移原文）**：1. 重启后保持宽度；2. 拖拽；松手后生效；3. 双击复位\n`);
  expect(after.stderr).toMatch(/note: #2 criteria read from x\.archive\.md \(frame L\d+, sha256 [0-9a-f]{16}\)/);
  // No body of its own, but archived criteria: print just those.
  const onlyCriteria = await run(["show", f.path, "1", "--archived"]);
  expect(onlyCriteria.code).toBe(0);
  expect(onlyCriteria.stdout).toBe(`**判据（外移原文）**：${FLAT}\n`);
});

test.skipIf(!archiveWrites)("show - (stdin) on a moved cell: criteriaUnavailable, never a split summary", async () => {
  const f = fresh(base());
  moveOut(f.path, "1", "1. 甲；2. 乙");
  const result = spawnSync("node", [built("bin/issuemd.js"), "show", "-", "1", "--json"], { input: read(f.path), encoding: "utf8" });
  expect(result.status).toBe(0);
  const view = JSON.parse(result.stdout);
  expect(view.criteriaItems).toEqual([]);
  expect(view.criteriaUnavailable).toContain("stdin");
});

test.skipIf(!archiveWrites)("review: reopen's unreadable-frame message names the close --criteria escape", async () => {
  const f = fresh(base());
  moveOut(f.path, "1");
  unlinkSync(f.archive);
  const reopen = await run(["reopen", f.path, "1"]);
  expect(reopen.code).toBe(3);
  expect(reopen.stderr).toContain(`issuemd close ${ledgerArgument(f.path)} 1 --criteria "TEXT"`);
  expect(reopen.stderr).toContain("--skeleton does not cover criteria");
  expect(reopen.stderr).toContain(`--criteria "TEXT" --replace-archived-criteria`);
  // The named escape works.
  expect((await run(["close", f.path, "1", "--criteria", "重写的判据", "--replace-archived-criteria"])).code).toBe(0);
  expect((await run(["reopen", f.path, "1"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("review: reopen refuses two criteria pointers for one id (exit 3)", async () => {
  const f = fresh(base());
  moveOut(f.path, "1");
  const text = read(f.path);
  const marker = /<!-- issuemd:archived kind=criteria key=1 sha256=[0-9a-f]{16} -->/.exec(text)![0];
  writeFileSync(f.path, text.replace(marker, `${marker}\n<!-- issuemd:archived kind=criteria key=1 sha256=${"a".repeat(16)} -->`));
  const result = await run(["reopen", f.path, "1", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("2 criteria pointers");
});
