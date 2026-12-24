// Round 31: `expunge` moves closed rows into `<stem>.archive.md`.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs, zhStarter } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-expunge-row-"), "ledger.md", zhStarter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (args: string[]) => {
  const result = await run(args);
  expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result;
};
const tokenOf = (stderr: string) => /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{48})/u.exec(stderr)![1]!;
const expunge = async (file: string, ...ids: string[]) => {
  const preview = await ok(["expunge", file, ...ids, "--dry-run"]);
  return ok(["expunge", file, ...ids, "--if-unchanged", tokenOf(preview.stderr), "--json"]);
};
const refuse = async (file: string, ids: string[], code: number, ...words: string[]) => {
  const before = [read(file), existsSync(archiveOf(file)) && read(archiveOf(file))];
  const result = await run(["expunge", file, ...ids, "--dry-run"]);
  expect(result.code, result.stderr).toBe(code);
  for (const word of words) expect(result.stderr).toContain(word);
  expect([read(file), existsSync(archiveOf(file)) && read(archiveOf(file))]).toEqual(before);
};
const check = async (file: string) => JSON.parse((await run(["check", file, "--json"])).stdout);
const codes = (report: any) => [...report.diagnostics.errors, ...report.diagnostics.warnings].map(({ code }: any) => code);
const BODY = "**现象**：漂移的数字\n\n更多说明\n\n**验收判据**：\n\n1. 连续三轮\n2. 没有告警\n";

/** #1 body and notes, #2 merged into #1, #3 open, #4 closed with its body kept inline. */
async function ledger() {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, BODY);
  await ok(["new", file, "--title", "第一条", "--body-file", body]);
  for (const title of ["第二条", "第三条"]) await ok(["new", file, "--title", title, "--criteria", "c"]);
  await ok(["new", file, "--title", "第四条", "--body-file", body]);
  await ok(["close", file, "1", "--status", "已修", "--note", "复核通过"]);
  await ok(["close", file, "2", "--status", "并入", "--criteria", "并入 #1"]);
  await ok(["close", file, "4", "--status", "已修", "--keep-body"]);
  return file;
}
const rowOf = (file: string, id: string) => read(file).split("\n").find((line) => line.startsWith(`| ${id} |`));

test.skipIf(!archiveWrites)("a row moves byte for byte, both markers name it, and check stays clean", async () => {
  const file = await ledger();
  const row = rowOf(file, "1")!;
  const preview = await ok(["expunge", file, "1", "--dry-run"]);
  expect(preview.stdout).toContain(`-${row}`);
  expect(preview.stderr).toMatch(/\nnext: issuemd expunge .* 1 --if-unchanged [0-9a-f]{16}-[0-9a-f]{48}\n$/u);
  const result = JSON.parse((await expunge(file, "1")).stdout);
  expect(result).toMatchObject({ ok: true, ids: ["1"], expunged: ["1"], archive: { file: "ledger.archive.md" } });
  expect(rowOf(file, "1")).toBeUndefined();
  expect(read(archiveOf(file))).toContain(`\n${row}\n`);
  expect(read(file)).toMatch(/<!-- issuemd:high-water: 4 -->\n<!-- issuemd:expunged: 1 -->\n<!-- issuemd:archived-rows: 1=[0-9a-f]{16} -->\n/u);
  const report = await check(file);
  expect(report.diagnostics.errors).toEqual([]);
  // #2 is merged into #1, whose row can still be read: not dangling.
  for (const code of ["W202", "W210", "W265", "W277", "W278", "W279", "W282", "W287"]) expect(codes(report)).not.toContain(code);
  // Another write goes on as usual and the id is never given out again.
  expect((await ok(["new", file, "--title", "第五条", "--criteria", "c"])).stdout).toContain("5");
});

test.skipIf(!archiveWrites)("a kept body and legacy attachments go into frames first; many ids in one write", async () => {
  const file = await ledger();
  await expunge(file, "4", "1", "2");
  expect(read(file)).not.toContain("更多说明");
  expect(read(file)).toMatch(/expunged: 1-2,4 -->\n<!-- issuemd:archived-rows: 1=[0-9a-f]{16},2=[0-9a-f]{16},4=[0-9a-f]{16} -->/u);
  const archive = read(archiveOf(file));
  for (const id of ["1", "2", "4"]) for (const kind of ["row", "record"]) expect(archive).toContain(`kind=${kind} key=${id} `);
  const report = await check(file);
  expect(report.diagnostics.errors).toEqual([]);
  expect(codes(report)).not.toContain("W278");
  expect(report.counts.closed).toBe(3);
  await refuse(file, ["1"], 2, "already", "issuemd show", "issuemd reopen");
});

test.skipIf(!archiveWrites)("a row without anything behind it moves too", async () => {
  const file = await ledger();
  await ok(["reopen", file, "2"]);
  await ok(["close", file, "2", "--status", "撤回", "--criteria", "不需要了", "--drop-body"]);
  expect(rowOf(file, "2")).not.toContain("kind=record");
  await expunge(file, "2");
  expect(codes(await check(file))).not.toContain("W278");
});

test.skipIf(!archiveWrites)("a repeated or crashed move reuses the frame", async () => {
  const file = await ledger();
  const before = read(file);
  await expunge(file, "1");
  const archived = read(archiveOf(file));
  writeFileSync(file, before); // the archive landed, the ledger did not
  await expunge(file, "1");
  expect(read(archiveOf(file))).toBe(archived);
  // A row that came back by hand while the markers name it: expunge finishes the job.
  const moved = read(file);
  const row = before.split("\n").find((line) => line.startsWith("| 1 |"))!;
  writeFileSync(file, moved.replace(/^(\| 2 \|)/mu, `${row}\n$1`));
  expect(codes(await check(file))).toContain("W265");
  await expunge(file, "1");
  expect(read(file)).toBe(moved);
});

test("refusals name the reason and write nothing", async () => {
  const file = await ledger();
  if (!archiveWrites) return refuse(file, ["1"], 2, "not supported on this platform");
  await refuse(file, ["3"], 2, "#3 is open");
  await refuse(file, ["99"], 1, "no such issue: 99");
  await refuse(file, ["x"], 2, "is not an issue id");
  await refuse(file, ["1", "3"], 2, "#3 is open");
  const text = read(file);
  writeFileSync(file, text.replace(/^(\| )2( \|)/mu, "$12, 7$2"));
  await refuse(file, ["7"], 2, "split");
  writeFileSync(file, `${text}\n### 关闭复核记录 #1（2026-01-01）\n<!-- issuemd:close-note:v1 key=1.9 lines=9 -->\n~~~\nx\n`);
  await refuse(file, ["1"], 3);
  // Evidence printed in 附录 by an old `move-evidence` has no place in a record.
  writeFileSync(file, `${text}\n[](#)<a id="issuemd-evidence-1"></a>\n\n### Evidence from Issue #1\n\n~~~\nx\n~~~\n`);
  await refuse(file, ["1"], 3, "#1", "Evidence from Issue #1", "The row stays");
  writeFileSync(file, text);
  writeFileSync(archiveOf(file), read(archiveOf(file)).replace("更多说明", "更改说明"));
  await refuse(file, ["1"], 3, "W278");
});

test.skipIf(!archiveWrites)("the token covers the archive file: a change after the preview is exit 4", async () => {
  const file = await ledger();
  const token = tokenOf((await ok(["expunge", file, "1", "--dry-run"])).stderr);
  await ok(["close", file, "3", "--status", "已修"]);
  expect((await run(["expunge", file, "1", "--if-unchanged", token])).code).toBe(4);
  const again = tokenOf((await ok(["expunge", file, "1", "--dry-run"])).stderr);
  writeFileSync(archiveOf(file), `${read(archiveOf(file))}\n`);
  expect((await run(["expunge", file, "1", "--if-unchanged", again])).code).toBe(4);
  expect(rowOf(file, "1")).toBeDefined();
});

test.skipIf(!archiveWrites)("ids only a kept body reserves are not freed", async () => {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, BODY.replace("更多说明", "见 #2"));
  await ok(["new", file, "--title", "甲", "--body-file", body]);
  await ok(["close", file, "1", "--status", "已修", "--keep-body"]);
  await refuse(file, ["1"], 3, "#2");
});

test.skipIf(!archiveWrites)("a range takes the closed rows in it, says what it left, and ignores ids with no row", async () => {
  const file = await ledger();
  await expunge(file, "2");
  const preview = await ok(["expunge", file, "1-9", "--dry-run", "--json"]);
  expect(JSON.parse(preview.stdout)).toMatchObject({ expunged: ["1", "4"], leftInRange: [{ id: "3", reason: "open" }] });
  expect((await ok(["expunge", file, "1-9", "--dry-run"])).stderr).toContain("; left in the table: #3 (open)\n");
  const applied = await expunge(file, "1-9");
  expect(JSON.parse(applied.stdout)).toMatchObject({ ids: ["1", "4"], expunged: ["1", "4"] });
  expect(rowOf(file, "3")).toBeDefined();
  expect(rowOf(file, "4")).toBeUndefined();
  await refuse(file, ["1-9"], 1, "no closed row to move in 1-9");
  // An id given on its own is still checked, whatever a range beside it covers.
  await refuse(file, ["1-9", "3"], 2, "#3 is open");
});

test.skipIf(!archiveWrites)("a comma list works, a shared row in a range stays, and a bad range is a usage error", async () => {
  const file = await ledger();
  await refuse(file, ["4-1"], 2, "'4-1'");
  await refuse(file, ["1-"], 2, "'1-'");
  writeFileSync(file, read(file).replace(/^(\| )2( \|)/mu, "$12, 7$2"));
  const preview = JSON.parse((await ok(["expunge", file, "1,2-4", "--dry-run", "--json"])).stdout);
  expect(preview).toMatchObject({ expunged: ["1", "4"], leftInRange: [{ id: "2", reason: "shares a row" }, { id: "3", reason: "open" }] });
});

test.skipIf(!archiveWrites)("a range passes over rows this verb cannot take, and says why; named alone they refuse", async () => {
  const file = await ledger();
  // #2 is there twice, and #4 has evidence written out in the appendix.
  const text = read(file);
  const two = text.split("\n").find((line) => line.startsWith("| 2 |"))!;
  writeFileSync(file, text.replace(two, () => `${two}\n${two}`).trimEnd() + "\n\n### Evidence from Issue #4\n\ntext\n");
  const preview = JSON.parse((await run(["expunge", file, "1-999999999", "--dry-run", "--json"])).stdout);
  expect(preview.expunged).toEqual(["1"]);
  expect(preview.leftInRange).toMatchObject([{ id: "2", reason: "appears in more than one row" }, { id: "3", reason: "open" }, { id: "4" }]);
  expect(preview.leftInRange[2].reason).toContain("its evidence is written out at L");
  await refuse(file, ["1-9", "4"], 3, "#4 cannot be expunged: its evidence is written out");
  await refuse(file, ["4-4"], 1, "no closed row to move in 4-4; left in the table: #4 (");
});
