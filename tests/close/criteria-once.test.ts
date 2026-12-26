// Round 33: a fixed row's long criteria are in the archive file only; the
// table shows a short text, and everything that reads the archive sees the whole.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs, zhStarter } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-criteria-once-"), "ledger.md", zhStarter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (...args: string[]) => {
  const result = await run(args);
  expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result;
};
const json = async (...args: string[]) => JSON.parse((await ok(...args, "--json")).stdout);
/** Preview, then run what the preview printed. */
const apply = async (...args: string[]) => {
  const preview = await json(...args, "--dry-run");
  return ok(...args, ...(preview.plan ? ["--if-plan", preview.plan] : ["--if-unchanged", preview.ifUnchanged]));
};
const rowOf = (file: string, id: string) => read(file).split("\n").find((line) => line.startsWith(`| ${id} |`))!;
const cellOf = (file: string, id: string) => rowOf(file, id).split(/(?<!\\)\|/u)[5]!.replace(/<!-- issuemd:archived kind=record [^>]+-->/u, "").trim();
const codes = async (file: string) => { const report = await json("check", file); return [...report.diagnostics.errors, ...report.diagnostics.warnings].map(({ code }: any) => code); };

const LONG = ["运行一次完整的回归，所有用例都应当通过，并且输出里没有任何新增的警告信息", "旧台账可以照常读取 `a | b` <!-- 注释 -->，读出的内容与升级之前逐字节一致", "文档同步"];
const BODY = `**现象**：漂移\n\n**验收判据**：\n\n${LONG.map((item, at) => `${at + 1}. ${item}`).join("\n")}\n`;

async function ledger(body = BODY) {
  const file = fixture();
  const path = join(dirname(file), "b.md");
  writeFileSync(path, body);
  await ok("new", file, "--title", "甲", "--body-file", path);
  await ok("new", file, "--title", "乙", "--criteria", "c");
  return file;
}

test.skipIf(!archiveWrites)("close leaves a short text; show gives the whole and reopen restores the same body", async () => {
  const file = await ledger();
  const before = await json("show", file, "1");
  await ok("close", file, "1");
  expect(cellOf(file, "1")).toBe("3 条判据（全文已外移）");
  const shown = await json("show", file, "1");
  expect(shown.criteriaItems).toEqual(before.criteriaItems);
  expect(shown.criteria).toContain(LONG[0]!);
  expect((await ok("show", file, "1")).stdout).toContain(LONG[2]!);
  // A listing that reads no archive has the short text; one with bodies has all of it.
  expect((await json("list", file, "--closed")).issues[0].criteria).toBe("3 条判据（全文已外移）");
  expect((await json("list", file, "--closed", "--with-body")).issues[0]).toMatchObject({ criteria: shown.criteria, criteriaItems: before.criteriaItems });
  expect((await json("find", file, "没有任何新增的警告信息")).matches.map(({ id }: any) => id)).toContain("1");
  for (const code of ["W278", "W279", "W285"]) expect(await codes(file)).not.toContain(code);
  await ok("reopen", file, "1");
  const again = await json("show", file, "1");
  expect([again.criteriaItems, again.body.text]).toEqual([before.criteriaItems, before.body.text]);
  expect(read(file)).not.toContain("关闭时判据");
});

test.skipIf(!archiveWrites)("short criteria and closing reasons stay in the table", async () => {
  const file = await ledger("**现象**：漂移\n\n**验收判据**：\n\n1. 全绿\n2. 没有告警\n");
  await ok("close", file, "1");
  expect(cellOf(file, "1")).toBe("1. 全绿；2. 没有告警");
  const reason = `等上游修好再说：${"这里写了很长的一段理由，".repeat(10)}`;
  await ok("close", file, "2", "--status", "延后", "--criteria", reason);
  expect(cellOf(file, "2")).toBe(reason);
});

test.skipIf(!archiveWrites)("one long criterion counts one, with or without a body to back up", async () => {
  const file = await ledger();
  await ok("close", file, "2", "--criteria", LONG[0]!.repeat(3), "--drop-body");
  expect(cellOf(file, "2")).toBe("1 条判据（全文已外移）");
  expect((await json("show", file, "2")).criteria).toBe(LONG[0]!.repeat(3));
  expect(await codes(file)).not.toContain("W278");
});

test.skipIf(!archiveWrites)("a closed issue is corrected and annotated on the whole text, with no extra option", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  const whole = (await json("show", file, "1")).criteria;
  expect((await ok("show", file, "1")).stderr).not.toContain("the text they replaced");
  await ok("close", file, "1", "--note", "复核通过");
  expect(cellOf(file, "1")).toBe("3 条判据（全文已外移）");
  expect(await json("show", file, "1")).toMatchObject({ criteria: whole, closeNotes: [{ key: "1.1" }] });
  // The same text again changes nothing.
  const settled = read(file);
  expect((await ok("close", file, "1", "--criteria", whole.replaceAll("|", "\\|"))).stdout).toBe("(no changes)\n");
  expect(read(file)).toBe(settled);
  const list = join(dirname(file), "c.md");
  const four = [...LONG.map((item) => item.replace(" <!-- 注释 -->", "")), "再加一条"];
  writeFileSync(list, four.map((item) => `- ${item}`).join("\n"));
  await apply("criteria", file, "1", "--criteria-file", list);
  expect(cellOf(file, "1")).toBe("4 条判据（全文已外移）");
  expect((await json("show", file, "1")).criteriaItems).toEqual(four);
  expect(await codes(file)).not.toContain("W279");
  // The body below still has the text it was closed with, and show says so.
  expect((await ok("show", file, "1")).stderr).toContain("note: #1's criteria are the ones on the '判据:' line; the body below it still has the text they replaced");
  await apply("criteria", file, "1", "--criteria", "人工验收");
  expect(cellOf(file, "1")).toBe("人工验收");
  // The earlier texts are this issue's history, not strays.
  expect(await codes(file)).not.toContain("W279");
});

test.skipIf(!archiveWrites)("without its archive file the short text is never taken for the criteria", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  writeFileSync(archiveOf(file), "");
  const shown = await run(["show", file, "1", "--json"]);
  expect(JSON.parse(shown.stdout).criteriaItems ?? []).toEqual([]);
  expect(await codes(file)).toContain("W278");
  expect((await run(["reopen", file, "1"])).code).toBe(3);
});

test.skipIf(!archiveWrites)("compact shortens rows older builds wrote, once, and only the rows", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  const whole = (await json("show", file, "1")).criteria.replaceAll("|", "\\|");
  // What builds before round 33 left: the record is there and the cell is whole.
  const old = read(file).replace("3 条判据（全文已外移）", () => whole)
    .replace("\n## 正文", `| 7 | 已修 | P2 | 没有附件 | ${LONG[0]!.repeat(3)} |\n\n## 正文`).replace("\n\n| 7 |", "\n| 7 |");
  writeFileSync(file, old);
  const items = (await json("show", file, "1")).criteriaItems;
  const preview = await json("compact", file, "--closed-records", "--dry-run");
  expect(preview.migrated).toEqual(["1", "7"]);
  expect((await ok("compact", file, "--closed-records", "--dry-run")).stderr).toMatch(/closed records: 2 issue\(s\) to file; the ledger goes from \d+\.\d to \d+\.\d KiB\n/u);
  await ok("compact", file, "--closed-records", "--if-plan", preview.plan);
  expect([cellOf(file, "1"), cellOf(file, "7")]).toEqual(["3 条判据（全文已外移）", "1 条判据（全文已外移）"]);
  const strip = (text: string) => text.split("\n").filter((line) => !/^\| [17] \|/u.test(line)).join("\n");
  expect(strip(read(file))).toBe(strip(old));
  expect((await json("show", file, "1")).criteriaItems).toEqual(items);
  expect((await json("show", file, "7")).criteria).toBe(LONG[0]!.repeat(3));
  expect((await ok("compact", file, "--closed-records", "--dry-run")).stdout).toBe("(no changes)\n");
});

test.skipIf(!archiveWrites)("check names the migration while it would save something worth the run", async () => {
  const file = await ledger();
  const add = (count: number) => writeFileSync(file, read(file).replace(/(## 已关闭[^]*?\n\|(?:---\|)+\n)/u, (head) =>
    head + Array.from({ length: count }, (_, at) => `| ${at + 100} | 已修 | P2 | 旧 | ${LONG[0]!.repeat(5)} |\n`).join("")));
  add(1);
  expect((await ok("check", file)).stdout).not.toContain("closed rows:");
  add(9);
  writeFileSync(file, read(file).replace(/\| 100 \|/u, "| 99 |"));
  expect((await ok("check", file)).stdout).toMatch(/\nclosed rows: an older format holds \d+\.\d KiB that belongs in ledger\.archive\.md — issuemd compact .*ledger\.md --closed-records --dry-run\n/u);
  await apply("compact", file, "--closed-records");
  const after = await ok("check", file);
  expect(after.stdout).not.toContain("closed rows:");
  expect((await json("check", file)).compaction.closedRowBytes).toBeUndefined();
});

test.skipIf(!archiveWrites)("a cell edited by hand gets a frame of its own; the older text stays in the archive file", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  const edited = "手工改过的判据，".repeat(12);
  writeFileSync(file, read(file).replace("3 条判据（全文已外移）", edited));
  await apply("compact", file, "--closed-records");
  expect(cellOf(file, "1")).toBe("1 条判据（全文已外移）");
  expect((await json("show", file, "1")).criteria).toBe(edited);
  expect(read(archiveOf(file))).toContain(LONG[0]!);
  for (const code of ["W278", "W279"]) expect(await codes(file)).not.toContain(code);
});

test.skipIf(!archiveWrites)("a moved row carries the short text and reads whole", async () => {
  const file = await ledger();
  const before = await json("show", file, "1");
  await ok("close", file, "1");
  const shown = await json("show", file, "1");
  await apply("expunge", file, "1");
  expect(read(archiveOf(file))).toContain("| 1 | 已修 | P2 | 甲 | 3 条判据（全文已外移） <!--");
  expect(await json("show", file, "1")).toMatchObject({ criteria: shown.criteria, criteriaItems: shown.criteriaItems });
  await ok("reopen", file, "1");
  expect((await json("show", file, "1")).criteriaItems).toEqual(before.criteriaItems);
});

test("a platform that writes no archive file keeps the whole text", async () => {
  if (archiveWrites) return;
  const file = await ledger();
  await ok("close", file, "1", "--keep-body");
  expect(cellOf(file, "1")).toContain("文档同步");
  expect(existsSync(archiveOf(file))).toBe(false);
});

test.skipIf(!archiveWrites)("a short text stands until the criteria change: another status and a note leave it alone", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  // A summary an older build let its user write.
  writeFileSync(file, read(file).replace("3 条判据（全文已外移）", "回归三条（全文已外移）"));
  await ok("status", file, "1", "延后");
  expect(cellOf(file, "1")).toBe("回归三条（全文已外移）");
  await ok("close", file, "1", "--note", "x");
  expect(cellOf(file, "1")).toBe("回归三条（全文已外移）");
  expect((await json("show", file, "1")).criteria).toContain(LONG[0]!);
});

test.skipIf(!archiveWrites)("shortening touches one line: an appendix is not added, and one that cannot be written does not matter", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  const whole = (await json("show", file, "1")).criteria.replaceAll("|", "\\|");
  const old = read(file).replace("3 条判据（全文已外移）", () => whole).replace(/\n## 附录\n[^]*$/u, "\n");
  for (const text of [old, `${old}\n## 附录\n\n甲\n\n## 附录\n\n乙\n`]) {
    writeFileSync(file, text);
    await apply("compact", file, "--closed-records");
    expect(read(file)).toBe(text.replace(whole, () => "3 条判据（全文已外移）"));
  }
});

test.skipIf(!archiveWrites)("an archive file lost for good is recorded, and the criteria can be written again", async () => {
  const file = await ledger();
  await ok("close", file, "1");
  unlinkSync(archiveOf(file));
  const shown = await ok("show", file, "1");
  expect(shown.stderr).toContain("closed record cannot be read");
  // One cause, one warning.
  expect(shown.stderr).not.toContain("has no criteria pointer");
  const lost = await apply("sync", file, "--archive-lost");
  expect(lost.stderr).toContain("write these criteria again before a reopen: #1 (issuemd close ");
  expect(cellOf(file, "1")).toBe("3 条判据（全文已丢失）");
  expect(await codes(file)).not.toContain("W278");
  expect((await run(["reopen", file, "1"])).code).toBe(2);
  await ok("close", file, "1", "--criteria", "重新写的判据");
  await ok("reopen", file, "1");
  expect((await json("show", file, "1")).criteriaItems).toEqual(["重新写的判据"]);
});

// Findings of the round 33 implementation review.
test.skipIf(!archiveWrites)("criteria that end with a backslash read the same from the archive file", async () => {
  const last = `${"路径写成反斜杠结尾，".repeat(6)}C:\\dir\\`;
  for (const items of [[last], [LONG[0]!, last]]) {
    const file = await ledger(`**现象**：x\n\n**验收判据**：\n\n${items.map((item, at) => `${at + 1}. ${item}`).join("\n")}\n`);
    const before = await json("show", file, "1");
    await ok("close", file, "1");
    expect(cellOf(file, "1")).toBe(`${items.length} 条判据（全文已外移）`);
    expect((await json("show", file, "1")).criteriaItems).toEqual(before.criteriaItems);
    await apply("close", file, "1", "--criteria", "改短");
    expect(cellOf(file, "1")).toBe("改短");
  }
});

test.skipIf(!archiveWrites)("one compact run is enough: a frame it writes reserves what it cites", async () => {
  const file = await ledger("**现象**：见 #7\n\n**验收判据**：\n\n1. 甲\n2. 乙\n");
  await ok("new", file, "--title", "丙", "--id", "12", "--criteria", "c");
  await ok("close", file, "1", "--keep-body");
  await ok("close", file, "2", "--criteria", "短", "--drop-body");
  writeFileSync(file, read(file).replace(/^(\| 2 \|.*\| )短( \|)$/mu, (_, before, after) => `${before}${LONG[0]!.repeat(2)}，见 #7${after}`));
  await apply("compact", file, "--closed-records");
  expect((await ok("compact", file, "--closed-records", "--dry-run")).stdout).toBe("(no changes)\n");
  expect(read(file)).not.toContain("见 #7");
});

test.skipIf(!archiveWrites)("check does not suggest a migration that would skip every row", async () => {
  const file = await ledger();
  const note = "> 外移内容已丢失：kind=record key=2 sha256=0123456789abcdef（ledger.archive.md 缺失，2026-01-01 由 issuemd sync --archive-lost 记录）";
  await ok("close", file, "2", "--criteria", "短", "--drop-body");
  writeFileSync(file, `${read(file).replace(/^(\| 2 \|.*\| )短( \|)$/mu, (_, before, after) => `${before}${LONG[0]!.repeat(50)}${after}`).trimEnd()}\n\n${note}\n`);
  expect((await ok("compact", file, "--closed-records", "--dry-run")).stderr).toContain("#2 has lost archive records");
  expect((await ok("check", file)).stdout).not.toContain("closed rows:");
});

// #505: a route that cannot be read keeps `compact` from rewriting any of them.
test.skipIf(!archiveWrites)("check does not count export records compact would leave alone", async () => {
  const file = await ledger();
  const bad = `<!-- issuemd:expunged-to:v2 owner="ledger.md" path="old-${"x".repeat(5000)}.md" count=1 proofs="bad" -->`;
  writeFileSync(file, read(file).replace("## 怎么用", `${bad}\n\n## 怎么用`));
  const before = await run(["check", file]);
  expect(before.stdout).not.toContain("closed rows:");
  expect(before.stdout).toContain("W287");
  expect((await json("check", file)).compaction.closedRowBytes).toBeUndefined();
  const rows = Array.from({ length: 10 }, (_, at) => `| ${at + 100} | 已修 | P2 | 旧 | ${LONG[0]!.repeat(5)} |\n`).join("");
  writeFileSync(file, read(file).replace(/(## 已关闭[^]*?\n\|(?:---\|)+\n)/u, (head) => head + rows));
  const counted = (await json("check", file)).compaction.closedRowBytes;
  expect(counted).toBeGreaterThan(4096);
  expect(counted).toBeLessThan(Buffer.byteLength(rows));
  await apply("compact", file, "--closed-records");
  expect((await json("check", file)).compaction.closedRowBytes).toBeUndefined();
});
