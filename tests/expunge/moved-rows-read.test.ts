// Round 32: a closed issue is a closed issue. Whether its row is in the table
// or in the companion changes the size of the file, not what a reader gets.
import { expect, test } from "bun:test";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { run } from "../../src/cli.js";
import { built } from "../built.js";
import { archiveWrites, tempDir, writerInDirs, zhStarter } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-moved-rows-read-"), "ledger.md", zhStarter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (...args: string[]) => {
  const result = await run(args);
  expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result;
};
const apply = async (...args: string[]) => {
  const preview = await ok(...args, "--dry-run");
  const [, flag, token] = /(--if-unchanged|--if-plan) (\S+)\n?$/u.exec(preview.stderr.trimEnd())!;
  await ok(...args, flag!, token!);
};
const json = async (...args: string[]) => JSON.parse((await run([...args, "--json"])).stdout);

/** 1–6 closed in several ways, 7 open; 2 has a status the ledger does not declare, 7 depends on 1. */
async function ledger() {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, "**现象**：漂移的数字\n\n**验收判据**：\n\n1. 连续三轮\n2. 没有告警\n");
  await ok("new", file, "--title", "第一条", "--body-file", body, "--priority", "P1");
  for (const at of [2, 3, 4, 5, 6, 7]) await ok("new", file, "--title", `第 ${at} 条`, "--criteria", `判据 ${at}`, ...(at % 2 ? ["--priority", "P2"] : []));
  await apply("relate", file, "7", "--depends-on", "1");
  await ok("close", file, "1", "--status", "已修", "--note", "复核通过");
  for (const id of ["2", "4", "5"]) await ok("close", file, id, "--status", "已修", "--criteria", `结果 ${id}`);
  await ok("close", file, "3", "--status", "撤回", "--criteria", "不需要");
  await ok("close", file, "6", "--status", "并入", "--criteria", "并入 #1");
  writeFileSync(file, read(file).replace(/^\| 2 \| 已修 \|/mu, "| 2 | 历史词 |"));
  return file;
}

const LISTS = [["--closed"], ["--all"], ["--status", "已修"], ["--status", "历史词", "--closed"], ["--status", "已修,撤回"], ["--closed", "--priority", "P1,P2"],
  ["--closed", "--expand"], ["--closed", "--ids-only"], ["--closed", "--with-body"], ["--all", "--with-body", "--fields", "criteriaItems,closeNotes,criteriaBlocks,labelBlocks"], ["--closed", "--relations"], ["--relations"], []];

/** What a reader gets, without where it is: line numbers, the file it came from, the snapshot. */
const placeless = (value: unknown): unknown => Array.isArray(value) ? value.map(placeless)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !["line", "end", "payloadLine", "recordPointerLine", "frameLine", "archiveFile", "snapshot", "diagnostics"].includes(key)).map(([key, item]) => [key, placeless(item)]))
    : value;
const byId = (report: any) => {
  const sort = (items: any[] | undefined) => items && [...items].sort((a, b) => String(a.id ?? a).localeCompare(String(b.id ?? b)));
  return { ...report, issues: sort(report.issues), ids: sort(report.ids) };
};

test.skipIf(!archiveWrites)("every count and list reads the same before and after rows are moved", async () => {
  const file = await ledger();
  const views = async () => ({
    text: (await ok("counts", file)).stdout, counts: (await json("counts", file)).counts, checked: (await json("check", file)).counts,
    lists: await Promise.all(LISTS.map(async (args) => [args.join(" "), placeless(byId(await json("list", file, ...args)))])),
    listText: (await Promise.all([["--closed"], ["--all"]].map(async (args) => (await ok("list", file, ...args)).stdout.split("\n").sort()))),
    shown: await Promise.all(["1", "2", "3", "5", "6"].map(async (id) => placeless(await json("show", file, id)))),
  });
  const before = await views();
  expect(before.counts.closed).toBe(6);
  await apply("expunge", file, "5", "1");
  await apply("expunge", file, "3", "2");
  expect(read(file)).not.toMatch(/^\| [1235] \|/mu);
  const after = await views();
  for (const key of Object.keys(before) as (keyof typeof before)[]) expect(after[key] as unknown, key).toEqual(before[key]);
  const listed = await run(["list", file, "--closed"]);
  expect(listed.stderr).toBe("");
});

test.skipIf(!archiveWrites)("JSON names the file and line that hold a moved row", async () => {
  const file = await ledger();
  await apply("expunge", file, "5", "1");
  await apply("expunge", file, "3");
  const frames = read(archiveOf(file)).split("\n");
  const { issues } = await json("list", file, "--closed", "--with-body");
  expect(issues.map(({ id }: any) => id)).toEqual(["2", "4", "6", "1", "3", "5"]);
  for (const issue of issues) {
    const moved = ["1", "3", "5"].includes(issue.id);
    expect(issue.archiveFile).toBe(moved ? "ledger.archive.md" : undefined);
    const shown = await json("show", file, issue.id);
    expect({ table: shown.table, archiveFile: shown.archiveFile }).toEqual({ table: "closed", archiveFile: issue.archiveFile });
    expect((moved ? frames : read(file).split("\n"))[shown.line - 1]).toStartWith(`| ${issue.id} |`);
  }
  const plain = await json("list", file, "--all");
  expect(plain.issues.filter((issue: any) => issue.archiveFile).map((issue: any) => [issue.id, issue.table])).toEqual([["1", "closed"], ["3", "closed"], ["5", "closed"]]);
  const { matches } = await json("find", file, "第 3 条");
  expect(matches.map(({ id, table, where }: any) => ({ id, table, where }))).toEqual([{ id: "3", table: "closed", where: "archive-file" }]);
});

test.skipIf(!archiveWrites)("open views neither read nor mention the companion", async () => {
  const file = await ledger();
  await apply("expunge", file, "1");
  rmSync(archiveOf(file));
  const listed = await run(["list", file]);
  expect({ code: listed.code, stderr: listed.stderr }).toEqual({ code: 0, stderr: "" });
  expect((await json("list", file)).unreadableRows).toBeUndefined();
});

test.skipIf(!archiveWrites)("rows that cannot be read are named, and the total still holds", async () => {
  const file = await ledger();
  await apply("expunge", file, "1", "3");
  const text = read(file);
  const marker = text.split("\n").findIndex((line) => line.includes("issuemd:archived-rows:")) + 1;
  const expectGap = async (reason: string, at = file, stdin?: string) => {
    const go = (args: string[]) => stdin === undefined ? run(args) : spawnSync("node", [built("bin/issuemd.js"), ...args], { input: stdin, encoding: "utf8" });
    expect((await go(["counts", at])).stdout).toContain("closed 6 (2 unreadable)");
    const { counts } = JSON.parse((await go(["counts", at, "--json"])).stdout);
    expect({ closed: counts.closed, unreadable: counts.closedUnreadable }).toEqual({ closed: 6, unreadable: 2 });
    const listed = await go(["list", at, "--closed", "--json"]);
    const report = JSON.parse(listed.stdout);
    expect(report.issues.map(({ id }: any) => id)).toEqual(["2", "4", "5", "6"]);
    expect(report.unreadableRows).toEqual([{ line: marker, ids: ["1", "3"], reason: expect.stringContaining(reason) }]);
    expect(listed.stderr).toMatch(/^warning: the rows of #1, #3 are in .* and cannot be read: /u);
  };
  const archive = read(archiveOf(file));
  rmSync(archiveOf(file));
  await expectGap("'ledger.archive.md' is not beside the ledger");
  await expectGap("stdin", "-", text);
  writeFileSync(archiveOf(file), archive.replace(/(\| 3 \| 撤回)/u, "$1x"));
  const { counts } = await json("counts", file);
  expect({ closed: counts.closed, unreadable: counts.closedUnreadable }).toEqual({ closed: 6, unreadable: 1 });
  const unknown = await run(["list", file, "--status", "没有这个词"]);
  expect(unknown.code).toBe(2);
  expect(unknown.stderr).toContain("the row of #3 is in");
});

test.skipIf(!archiveWrites)("a damaged archived-rows marker is E133, not a silent loss", async () => {
  const file = await ledger();
  await apply("expunge", file, "1");
  writeFileSync(file, read(file).replace(/(archived-rows: 1)=/u, "$1:"));
  const { counts, diagnostics } = await json("counts", file);
  expect(counts.closed).toBe(5);
  expect(diagnostics.errors.map(({ code }: any) => code)).toContain("E133");
});

test.skipIf(!archiveWrites)("JSON reads name the renamed companion to copy, as check does", async () => {
  const file = await ledger();
  await apply("expunge", file, "1", "3");
  renameSync(archiveOf(file), join(dirname(file), "other.archive.md"));
  for (const args of [["counts"], ["list", "--closed"]]) {
    const { diagnostics } = await json(args[0]!, file, ...args.slice(1));
    const lost = diagnostics.warnings.find(({ code }: any) => code === "W278");
    expect(lost.message, args.join(" ")).toContain("copy 'other.archive.md' to 'ledger.archive.md'");
  }
  const { diagnostics } = await json("list", file, "--closed", "--with-body");
  expect(diagnostics.warnings.find(({ code }: any) => code === "W294")).toMatchObject({ file: "ledger.archive.md", ids: expect.arrayContaining(["1", "3"]) });
  expect(diagnostics.warnings.some(({ code }: any) => code === "W278")).toBe(false);
});

test.skipIf(!archiveWrites)("a filter only open rows can match leaves the companion alone", async () => {
  const file = await ledger();
  await apply("expunge", file, "1");
  rmSync(archiveOf(file));
  const report = await json("list", file, "--status", "未决");
  expect(report.issues.map(({ id }: any) => id)).toEqual(["7"]);
  expect(report.diagnostics.warnings.map(({ code }: any) => code)).not.toContain("W278");
});
