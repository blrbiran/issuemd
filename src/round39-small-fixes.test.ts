import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 39 §5.5–§5.7 and §12 item 4: #234 note replay, #236 manifest record
// lines, #243 show --json miss envelope, #255 body --append hint, #124 (views agree).

const root = mkdtempSync(join(tmpdir(), "issuemd-round39-small-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, manifest: join(dir, "m.json") };
};
const read = (path: string) => readFileSync(path, "utf8");
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);
const noteKeys = async (path: string, id: string) =>
  ((await show(path, id)).closeNotes as { key: string; text: string }[]).map(({ key, text }) => `${key}=${text}`);

test("#234 same note on a closed id twice is no change", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "2", "--drop-body"])).code).toBe(0);
  expect((await run(["close", f.path, "2", "--note", "复核：通过"])).code).toBe(0);
  expect(await noteKeys(f.path, "2")).toEqual(["2.1=复核：通过"]);
  const before = sha(f.path);

  // The dogfood repro passes the row's own --status; that is no field change.
  for (const extra of [[], ["--status", "已修"]]) {
    const again = await run(["close", f.path, "2", "--note", "复核：通过", ...extra]);
    expect(again.code).toBe(0);
    expect(again.stdout).toBe("(no changes)\n");
    expect(again.stderr).toContain("note: already recorded as 2.1");
    expect(sha(f.path)).toBe(before);
  }
  // The preview says the same and has nothing to apply.
  const preview = await run(["close", f.path, "2", "--note", "复核：通过", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toBe("(no changes)\n");
  expect(preview.stderr).toContain("already recorded as 2.1");
  expect(preview.stderr).not.toContain("next:");
  expect(preview.stderr).not.toContain("plan:");
  for (const dry of [[], ["--dry-run"]]) {
    const json = await run(["close", f.path, "2", "--note", "复核：通过", "--json", ...dry]);
    expect(json.code).toBe(0);
    const body = JSON.parse(json.stdout);
    expect(body).toMatchObject({ ok: true, command: "close", duplicate: true, noChanges: true });
    expect(body.report).toContain("already recorded as 2.1");
    expect(body.nextCommand).toBeUndefined();
  }
  // A note file with the same text is the same note.
  const file = join(f.dir, "n.md");
  writeFileSync(file, "复核：通过\n");
  expect((await run(["close", f.path, "2", "--note-file", file])).stdout).toBe("(no changes)\n");
  expect(sha(f.path)).toBe(before);

  // A different note still writes a new frame; only the latest frame counts.
  expect((await run(["close", f.path, "2", "--note", "第二次复核"])).stderr).toContain("note: 2.2");
  expect((await run(["close", f.path, "2", "--note", "复核：通过"])).stderr).toContain("note: 2.3");
  expect(await noteKeys(f.path, "2")).toEqual(["2.1=复核：通过", "2.2=第二次复核", "2.3=复核：通过"]);
});

test("#234 an open-row close --note is never deduplicated (close → reopen → same note closes)", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "2", "--status", "已修", "--drop-body", "--note", "关闭理由"])).code).toBe(0);
  expect((await run(["reopen", f.path, "2"])).code).toBe(0);
  const closed = await run(["close", f.path, "2", "--status", "已修", "--drop-body", "--note", "关闭理由"]);
  expect(closed.code).toBe(0);
  expect(closed.stdout).not.toBe("(no changes)\n");
  expect((await show(f.path, "2")).status).toBe("已修");
  expect(await noteKeys(f.path, "2")).toEqual(["2.1=关闭理由", "2.2=关闭理由"]);
  // Once closed, the same note is the supplement branch and is a replay.
  const again = await run(["close", f.path, "2", "--note", "关闭理由"]);
  expect(again.stdout).toBe("(no changes)\n");
  expect(again.stderr).toContain("already recorded as 2.2");
});

test("#236 recordLines are original lines", async () => {
  const text = canonical
    .replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：\n\n1. 重启后保持宽度\n2. 双击复位")
    .replace("**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。", "**验收判据**：\n\n1. 三行空行仍为三行\n2. 表头不变\n3. 编码为 UTF-8");
  const f = fresh(text);
  expect((await run(["close", f.path, "2"])).code).toBe(0);
  expect((await run(["close", f.path, "3"])).code).toBe(0);
  const lines = read(f.path).split("\n");
  const markerLine = (id: string) => lines.findIndex((line) => line.startsWith(`<!-- issuemd:criteria-items:v1 id=${id} `)) + 1;
  const endLine = (id: string) => lines.findIndex((line, index) => index >= markerLine(id) && line === "<!-- issuemd:criteria-items:end -->") + 1;
  const linesFor = async (order: string[]) => {
    writeFileSync(f.manifest, JSON.stringify(order.map((id) => ({ id, summary: null }))));
    const preview = await run(["close", f.path, "--criteria-manifest", f.manifest, "--dry-run", "--json"]);
    expect(preview.code).toBe(0);
    const items = JSON.parse(preview.stdout).items as { id: string; recordLines: [number, number] }[];
    const text = await run(["close", f.path, "--criteria-manifest", f.manifest, "--dry-run"]);
    return { byId: Object.fromEntries(items.map((item) => [item.id, item.recordLines])), text: text.stdout + text.stderr };
  };
  const forward = await linesFor(["2", "3"]);
  const backward = await linesFor(["3", "2"]);
  expect(forward.byId).toEqual(backward.byId);
  for (const id of ["2", "3"]) {
    const [start, end] = forward.byId[id]!;
    // The heading sits right above the marker; the range ends at the end marker.
    expect(start + 1).toBe(markerLine(id));
    expect(lines[start - 1]).toStartWith(`### 关闭判据记录 #${id}`);
    expect(end).toBe(endLine(id));
    expect(forward.text).toContain(`record at L${start}-L${end} moves with it`);
    expect(backward.text).toContain(`record at L${start}-L${end} moves with it`);
  }
  expect(forward.byId["2"]).not.toEqual(forward.byId["3"]);
});

test("#243 show --json miss gives an envelope", async () => {
  const f = fresh();
  const missing = await run(["show", f.path, "9999", "--json"]);
  expect(missing.code).toBe(1);
  expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, code: 1, command: "show", id: "9999", error: "issuemd show: no such issue: 9999" });
  expect(missing.stderr).toContain("no such issue: 9999");
  // The error field is the whole stderr text, hints included, as for write verbs.
  const cited = fresh(canonical.replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |", "| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n| # | 备注 |\n|---|---|\n| 77 | 外部引用 |"));
  const citedMiss = await run(["show", cited.path, "77", "--json"]);
  expect(JSON.parse(citedMiss.stdout).error).toBe(citedMiss.stderr.trimEnd());
  const bad = await run(["show", f.path, "4-x", "--json"]);
  expect(bad.code).toBe(2);
  expect(JSON.parse(bad.stdout)).toMatchObject({ ok: false, code: 2, command: "show", id: "4-x" });
  expect(bad.stderr).not.toBe("");
  const bodyOnly = await run(["show", f.path, "9999", "--body-only"]);
  expect(bodyOnly.code).toBe(1);
  expect(bodyOnly.stdout).toBe("");
  // Text mode is unchanged.
  expect(await run(["show", f.path, "9999"])).toMatchObject({ code: 1, stdout: "(no such issue: 9999)\n" });
});

test("#255 body --append without --body-file names it", async () => {
  const f = fresh();
  const result = await run(["body", f.path, "2", "--append"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("pass --body-file PATH (stdin: --body-file -)");
  expect(result.stderr).not.toContain("usage:");
  // Extra positionals are still a usage problem.
  const extra = await run(["body", f.path, "2", "3", "--append"]);
  expect(extra.code).toBe(2);
  expect(extra.stderr).not.toContain("pass --body-file");
});

test("#124 cell and criteriaItems agree when a fence follows the criteria list", async () => {
  // Round 39 fix round 1: the round 38 rule stands (fenced lines are items in
  // both views); check the shapes where a cut would have dropped criteria.
  const parts = (cell: string) => cell.split("；").map((part) => part.replace(/^\d+\.\s*/, ""));
  for (const [tail, expected] of [
    ["\n```\ncode\n```\n\n补充说明。\n", ["甲。", "乙。", "code"]],
    ["```\ncode\n```\n   续行。\n", ["甲。", "乙。", "code", "续行。"]],
    ["\n```\ncode\n```\n\n**补充判据**：丙。\n", ["甲。", "乙。", "code"]],
  ] as const) {
    const f = fresh();
    const body = join(f.dir, "b.md");
    writeFileSync(body, `**现象**\n\nx\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n${tail}`);
    expect((await run(["body", f.path, "2", "--body-file", body])).code).toBe(0);
    const open = await show(f.path, "2");
    expect(open.criteriaItems).toEqual([...expected]);
    expect(parts(open.criteria)).toEqual([...expected]);
    expect((await run(["close", f.path, "2", "--keep-body"])).code).toBe(0);
    const closed = await show(f.path, "2");
    expect(parts(closed.criteria)).toEqual([...expected]);
    expect(closed.criteriaItems).toEqual([...expected]);
  }
});
