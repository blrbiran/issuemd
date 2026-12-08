import { expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { run } from "./cli.js";
import { parseArchive } from "./archive-file.js";
import { __setTestHook } from "./io.js";
import { built } from "../tests/built.js";
import { canonical, tempDir, archiveWrites } from "../tests/kit.js";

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
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
const frames = (path: string) => parseArchive(Buffer.from(read(path))).frames;
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);
const listed = async (path: string, id: string) =>
  JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout)
    .issues.find((issue: { id: string }) => issue.id === id);
const checkJson = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);
const codesOf = (json: { errors: { code: string }[]; warnings: { code: string; id?: string }[] }) =>
  [...json.errors, ...json.warnings].map((diagnostic) => diagnostic.code);

/** #1's cell has three provable items and no record (W274 material). */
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

async function moveOut(path: string, id: string, ...extra: string[]) {
  const preview = await run(["close", path, id, "--criteria-to-archive", ...extra, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["close", path, id, "--criteria-to-archive", ...extra, "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  return { preview, applied };
}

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
  for (const id of ids) await moveOut(f.path, id);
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
  for (const code of ["W278", "W279", "W274"]) expect(codes).not.toContain(code);
});

test.skipIf(!archiveWrites)('cell reads "3 条判据（全文已外移）" with --summary auto; | escaped; newline exit 2; longer warns', async () => {
  const f = await closedLedger();
  const { preview } = await moveOut(f.path, "2", "--summary", "auto");
  expect(preview.stdout).toContain("外移的判据");
  expect(read(f.path)).toContain("| 2 | 已修 | P1 | 侧栏宽度不可调 | 3 条判据（全文已外移） |");

  const g = fresh(base());
  await moveOut(g.path, "1", "--summary", "甲|乙");
  expect(read(g.path)).toContain("| 1 | 已修 | P3 | 登录页闪烁 | 甲\\|乙（全文已外移） |");
  expect((await show(g.path, "1")).criteria).toBe("甲|乙（全文已外移）");

  const h = fresh(base());
  const multi = await run(["close", h.path, "1", "--criteria-to-archive", "--summary", "a\nb", "--dry-run"]);
  expect(multi.code).toBe(2);
  expect(multi.stderr).toContain("one line");
  const long = await run(["close", h.path, "1", "--criteria-to-archive", "--summary", "这是一段比原来的判据单元格还要长得多的摘要文字", "--dry-run"]);
  expect(long.code).toBe(0);
  expect(long.stderr).toMatch(/warning: .*longer than the original cell/);
  // A gate is required.
  const ungated = await run(["close", h.path, "1", "--criteria-to-archive"]);
  expect(ungated.code).toBe(2);
  expect(read(h.path)).toBe(base());
});

test.skipIf(!archiveWrites)("reopen uses original criteria; the criteria marker goes, the frame stays", async () => {
  const f = await closedLedger();
  // #3: closed with explicit criteria, so reopen appends **关闭时判据**.
  expect((await run(["close", f.path, "3", "--status", "已修", "--criteria", "导出 3 行；人工核对"])).code).toBe(0);
  const twin = copy(f);
  for (const id of ["1", "2", "3"]) await moveOut(f.path, id);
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

test.skipIf(!archiveWrites)("sync --criteria-items skips archived cells; W274 does not count them", async () => {
  const f = fresh(base());
  const w274 = (json: { warnings: { code: string; message: string }[] }) => json.warnings.filter((warning) => warning.code === "W274");
  expect(w274(await checkJson(f.path))).toHaveLength(1);
  // A custom summary that itself looks splittable must not be recorded.
  await moveOut(f.path, "1", "--summary", "1. 甲；2. 乙");
  expect(w274(await checkJson(f.path))).toHaveLength(0);
  const sync = await run(["sync", f.path, "--criteria-items", "--dry-run"]);
  expect(sync.code).toBe(0);
  expect(sync.stdout).toBe("(no changes)\n");
  expect(sync.stderr).not.toContain("#1");
});

test.skipIf(!archiveWrites)("missing archive: criteriaItems [] with criteriaUnavailable; the summary is never split", async () => {
  const f = fresh(base());
  await moveOut(f.path, "1", "--summary", "1. 甲；2. 乙");
  unlinkSync(f.archive);
  const shown = await run(["show", f.path, "1", "--json"]);
  expect(shown.code).toBe(0);
  const view = JSON.parse(shown.stdout);
  expect(view.criteriaItems).toEqual([]);
  expect(view.criteriaUnavailable).toContain("missing");
  expect(view.criteriaJoined).toBeUndefined();
  expect(shown.stderr).toMatch(/warning: #1's criteria were moved to the archive file/);
  const entry = await listed(f.path, "1");
  expect(entry.criteriaItems).toEqual([]);
  expect(entry.criteriaUnavailable).toContain("missing");
  const reopen = await run(["reopen", f.path, "1"]);
  expect(reopen.code).toBe(3);
  const check = await checkJson(f.path);
  expect(check.warnings.some((warning: { code: string }) => warning.code === "W278")).toBe(true);
});

// Round 40 §5 (#249): the rewrite needs --replace-archived-criteria, and the
// frame it orphans is reported by W279 at once (it used to be silent).
test.skipIf(!archiveWrites)("close --criteria rewrites an archived cell: marker removed, note given", async () => {
  const f = fresh(base());
  await moveOut(f.path, "1");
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
  await moveOut(f.path, "2");
  await moveOut(f.path, "1");
  const after = await run(["show", f.path, "2", "--archived"]);
  expect(after.code).toBe(0);
  expect(after.stdout).toBe(`${before.stdout}\n**判据（外移原文）**：1. 重启后保持宽度；2. 拖拽；松手后生效；3. 双击复位\n`);
  expect(after.stderr).toMatch(/note: #2 criteria read from x\.archive\.md \(frame L\d+, sha256 [0-9a-f]{16}\)/);
  // No body of its own, but archived criteria: print just those.
  const onlyCriteria = await run(["show", f.path, "1", "--archived"]);
  expect(onlyCriteria.code).toBe(0);
  expect(onlyCriteria.stdout).toBe(`**判据（外移原文）**：${FLAT}\n`);
});

test("refusals: open id, merged row, missing id exit 2", async () => {
  const f = fresh(base());
  const open = await run(["close", f.path, "3", "--criteria-to-archive", "--dry-run"]);
  expect(open.code).toBe(2);
  expect(open.stderr).toContain("open");
  const merged = fresh(base().replace("| 5 | 决定不改 |", "| 5, 21 | 决定不改 |"));
  const split = await run(["close", merged.path, "5", "--criteria-to-archive", "--dry-run"]);
  expect(split.code).toBe(2);
  expect(split.stderr).toContain("split");
  const range = await run(["close", f.path, "8", "--criteria-to-archive", "--dry-run"]);
  expect(range.code).toBe(2);
  expect(range.stderr).toContain("split");
});

test.skipIf(!archiveWrites)("rerun is (no changes)", async () => {
  const f = await closedLedger();
  await moveOut(f.path, "2");
  const ledger = read(f.path);
  const archive = read(f.archive);
  const again = await run(["close", f.path, "2", "--criteria-to-archive", "--dry-run"]);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  const applied = await run(["close", f.path, "2", "--criteria-to-archive", "--if-unchanged", snapshot(again.stderr)]);
  expect(applied.code).toBe(0);
  expect(applied.stdout).toBe("(no changes)\n");
  expect(read(f.path)).toBe(ledger);
  expect(read(f.archive)).toBe(archive);
});

test.skipIf(!archiveWrites)("manifest: --dry-run gives plan, --if-plan applies once, stale token is 4", async () => {
  const f = await closedLedger();
  const manifest = join(f.dir, "m.json");
  writeFileSync(manifest, JSON.stringify([{ id: "2", summary: null }, { id: "1", summary: "三条|判据" }]));
  const preview = await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"]);
  expect(preview.code).toBe(0);
  const plan = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  expect(preview.stdout).toContain("外移的判据");
  const original = read(f.path);
  const stale = await run(["close", f.path, "--criteria-manifest", manifest, "--if-plan", `v1:${"0".repeat(64)}`]);
  expect(stale.code).toBe(4);
  expect(read(f.path)).toBe(original);
  const applied = await run(["close", f.path, "--criteria-manifest", manifest, "--if-plan", plan]);
  expect(applied.code).toBe(0);
  const text = read(f.path);
  expect(text).toContain("| 2 | 已修 | P1 | 侧栏宽度不可调 | 3 条判据（全文已外移） |");
  expect(text).toContain("| 1 | 已修 | P3 | 登录页闪烁 | 三条\\|判据（全文已外移） |");
  expect(frames(f.archive).filter((frame) => frame.kind === "criteria")).toHaveLength(2);
  // The same token again: the ledger moved on, so the plan no longer matches.
  const twice = await run(["close", f.path, "--criteria-manifest", manifest, "--if-plan", plan]);
  expect(twice.code).toBe(4);
  // A fresh preview of the applied batch is (no changes).
  const rerun = await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"]);
  expect(rerun.code).toBe(0);
  expect(rerun.stdout).toBe("(no changes)\n");
  // A changed manifest invalidates the plan too.
  const g = await closedLedger();
  const m2 = join(g.dir, "m.json");
  writeFileSync(m2, JSON.stringify([{ id: "2", summary: null }]));
  const p2 = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec((await run(["close", g.path, "--criteria-manifest", m2, "--dry-run"])).stderr)![1]!;
  writeFileSync(m2, JSON.stringify([{ id: "2", summary: "改了" }]));
  expect((await run(["close", g.path, "--criteria-manifest", m2, "--if-plan", p2])).code).toBe(4);
});

test("manifest: a merged row or an open id refuses the whole batch", async () => {
  const f = fresh(base().replace("| 5 | 决定不改 |", "| 5, 21 | 决定不改 |"));
  const original = read(f.path);
  const manifest = join(f.dir, "m.json");
  for (const items of [[{ id: "1", summary: null }, { id: "5", summary: null }], [{ id: "1", summary: null }, { id: "3", summary: null }]]) {
    writeFileSync(manifest, JSON.stringify(items));
    const preview = await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"]);
    expect(preview.code).toBe(2);
    expect(preview.stderr).toContain("nothing written");
  }
  for (const bad of ['[{"id": 1, "summary": null}]', '[{"id": "1"}]', '[{"id": "1", "summary": null, "x": 1}]', '[{"id": "1", "summary": null}, {"id": "1", "summary": null}]']) {
    writeFileSync(manifest, bad);
    expect((await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"])).code).toBe(2);
  }
  writeFileSync(manifest, JSON.stringify([{ id: "1", summary: "a\nb" }]));
  expect((await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"])).code).toBe(2);
  expect(read(f.path)).toBe(original);
});

test.skipIf(!archiveWrites)("manifest: an edit under the lock (after the plan check) is exit 4, nothing written", async () => {
  const f = await closedLedger();
  const manifest = join(f.dir, "m.json");
  writeFileSync(manifest, JSON.stringify([{ id: "2", summary: null }]));
  const plan = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec((await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"])).stderr)![1]!;
  const ledger = read(f.path);
  const archive = read(f.archive);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "ledger-locked") writeFileSync(manifest, JSON.stringify([{ id: "2", summary: "x" }])); });
  try {
    const result = await run(["close", f.path, "--criteria-manifest", manifest, "--if-plan", plan]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("the manifest changed since the preview");
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
  expect(read(f.path)).toBe(ledger);
  expect(read(f.archive)).toBe(archive);
});

test.skipIf(!archiveWrites)("show - (stdin) on a moved cell: criteriaUnavailable, never a split summary", async () => {
  const f = fresh(base());
  await moveOut(f.path, "1", "--summary", "1. 甲；2. 乙");
  const result = spawnSync("node", [built("bin/issuemd.js"), "show", "-", "1", "--json"], { input: read(f.path), encoding: "utf8" });
  expect(result.status).toBe(0);
  const view = JSON.parse(result.stdout);
  expect(view.criteriaItems).toEqual([]);
  expect(view.criteriaUnavailable).toContain("stdin");
});

test("review: a merge-pointer cell (并入 #N) is not criteria; exit 2, check --strict stays clean", async () => {
  const f = fresh(base());
  const before = await run(["check", f.path, "--strict"]);
  const result = await run(["close", f.path, "6", "--criteria-to-archive", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("merge pointer");
  expect(read(f.path)).toBe(base());
  const after = await run(["check", f.path, "--strict"]);
  expect(after.code).toBe(before.code);
  expect(after.code).toBe(0);
});

// Parked item 11 (T9): the merge-pointer refusal keys on the status 并入
// only. A fixed row whose criteria happen to start with "并入 #N" or cite
// "#12" is ordinary criteria and moves.
test.skipIf(!archiveWrites)("a non-并入 closed row whose criteria mention 并入 #3 and #12 moves", async () => {
  const cell = "并入 #3 的补丁后复测通过，见 #12";
  const f = fresh(base().replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |", `| 5 | 决定不改 | | 支持 IE11 | ${cell} |`));
  const preview = await run(["close", f.path, "5", "--criteria-to-archive", "--dry-run"]);
  expect({ code: preview.code, stderr: preview.stderr }).toMatchObject({ code: 0 });
  const applied = await run(["close", f.path, "5", "--criteria-to-archive", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(frames(f.archive).map((frame) => [frame.kind, frame.key, frame.payload[0]])).toEqual([["criteria", "5", cell]]);
});

test.skipIf(!archiveWrites)("review: reopen's unreadable-frame message names the close --criteria escape", async () => {
  const f = fresh(base());
  await moveOut(f.path, "1");
  unlinkSync(f.archive);
  const reopen = await run(["reopen", f.path, "1"]);
  expect(reopen.code).toBe(3);
  expect(reopen.stderr).toContain(`issuemd close '${f.path}' 1 --criteria "TEXT"`);
  expect(reopen.stderr).toContain("--skeleton does not cover criteria");
  expect(reopen.stderr).toContain(`--criteria "TEXT" --replace-archived-criteria`);
  // The named escape works.
  expect((await run(["close", f.path, "1", "--criteria", "重写的判据", "--replace-archived-criteria"])).code).toBe(0);
  expect((await run(["reopen", f.path, "1"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("review: a stale or unproven-split record refuses the move (exit 3) and names --drop-record", async () => {
  const f = await closedLedger();
  // Stale: the cell changed by hand after the record was written.
  writeFileSync(f.path, read(f.path).replace("1. 重启后保持宽度；2. 拖拽；松手后生效；3. 双击复位 |", "1. 重启后保持宽度；2. 拖拽 |"));
  const stale = await run(["close", f.path, "2", "--criteria-to-archive", "--dry-run"]);
  expect(stale.code).toBe(3);
  expect(stale.stderr).toContain("stale");
  expect(stale.stderr).toContain(`issuemd sync '${f.path}' --criteria-items --drop-record 2`);
  // Unproven: a record matching the old splitter's cut inside code.
  const cell = "1. 用 `a；2. b` 测；2. 第二条";
  const g = fresh(base().replace(`| 1 | 已修 | P3 | 登录页闪烁 | ${FLAT} |`, `| 1 | 已修 | P3 | 登录页闪烁 | ${cell} |`));
  const { serializeCriteriaItemsRecord, legacyCriteriaSplit } = await import("./criteria-items-record.js");
  const record = serializeCriteriaItemsRecord("1", "2026-11-30", cell, legacyCriteriaSplit(cell));
  writeFileSync(g.path, read(g.path).replace("## 附录\n", `## 附录\n\n${record.join("\n")}\n`));
  const unproven = await run(["close", g.path, "1", "--criteria-to-archive", "--dry-run"]);
  expect(unproven.code).toBe(3);
  expect(unproven.stderr).toContain("unproven split");
  expect(unproven.stderr).toContain("--drop-record 1");
});

test.skipIf(!archiveWrites)("review: two criteria pointers for one id are exit 3, not (no changes)", async () => {
  const f = fresh(base());
  await moveOut(f.path, "1");
  const text = read(f.path);
  const marker = /<!-- issuemd:archived kind=criteria key=1 sha256=[0-9a-f]{16} -->/.exec(text)![0];
  writeFileSync(f.path, text.replace(marker, `${marker}\n<!-- issuemd:archived kind=criteria key=1 sha256=${"a".repeat(16)} -->`));
  const result = await run(["close", f.path, "1", "--criteria-to-archive", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("2 criteria pointers");
});

test.skipIf(!archiveWrites)("review: a manifest swapped for another file under the lock is exit 4", async () => {
  const f = await closedLedger();
  const sub = join(f.dir, "sub");
  mkdirSync(sub);
  const manifest = join(sub, "m.json");
  const content = JSON.stringify([{ id: "2", summary: null }]);
  writeFileSync(manifest, content);
  const plan = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec((await run(["close", f.path, "--criteria-manifest", manifest, "--dry-run"])).stderr)![1]!;
  const ledger = read(f.path);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  // Same path, same bytes, but a different parent directory.
  __setTestHook((stage) => {
    if (stage !== "ledger-locked") return;
    renameSync(sub, join(f.dir, "old-sub"));
    mkdirSync(sub);
    writeFileSync(manifest, content);
  });
  try {
    const result = await run(["close", f.path, "--criteria-manifest", manifest, "--if-plan", plan]);
    expect(result.code).toBe(4);
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
  expect(read(f.path)).toBe(ledger);
});
