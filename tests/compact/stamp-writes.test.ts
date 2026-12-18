import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { run } from "../../src/cli.js";
import { roundBlocks } from "../../src/compaction.js";
import { parseLedger } from "../../src/ledger.js";
import { printedToken, tempDir, archiveWrites, pinnedDate, skipOnWin32, WIN32 } from "../kit.js";

// Round 38 Task 4 (spec §4.2, §8 R3/R5/R6/R8, §9 Q1/Q5/Q6/Q8): `body --append`
// and `narrow --note` stamp the round they write.

const dir = tempDir("issuemd-r38-stamp-writes-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
// Round 74 (spec §6): the date the stamps carry is pinned, so a golden
// harvest on any day records the same cases.
const D = "2026-12-08";
pinnedDate(D);
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} ${D} -->`;
const snapshot = printedToken;

let files = 0;
async function ledgerFile(body: string): Promise<string> {
  const path = join(dir, `l${++files}.md`);
  const bodyFile = join(dir, `b${files}.md`);
  writeFileSync(path, template);
  writeFileSync(bodyFile, SEED);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  // `new --body-file` strips copied stamps; seed the stamped body in place.
  writeFileSync(path, readFileSync(path, "utf8").replace(SEED, body.endsWith("\n") ? body : `${body}\n`));
  return path;
}
const SEED = "SEED-BODY\n";
async function append(path: string, text: string, ...extra: string[]) {
  const input = join(dir, `a${++files}.md`);
  writeFileSync(input, text);
  return run(["body", path, "1", "--body-file", input, "--append", ...extra]);
}
async function keepLatest(path: string, n = 1) {
  const result = await run(["body", path, "1", "--to-archive", "--keep-latest", String(n), "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  return { result, json: JSON.parse(result.stdout) };
}
const movedLabels = (json: any): string[] => json.items.flatMap((item: any) => item.runs.flatMap((r: any) => r.blocks.map((b: any) => b.label)));
const keptLabels = (json: any): string[] => json.items.flatMap((item: any) => item.kept.map((k: any) => k.label));
const stamps = (text: string) => [...text.matchAll(/<!-- issuemd:seq (\d+) /gu)].map((m) => Number(m[1]));

const CRITERIA_BODY = "**现象**：p\n\n**验收判据**\n\n- 甲\n";

test.skipIf(!archiveWrites)("three appends stamp 1, 2, 3 but structural labels do not become archival rounds", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "第一次复测通过。\n")).code).toBe(0);
  expect((await append(path, "**它依赖 PATH 里有 node。**\n\n第二次。\n")).code).toBe(0);
  expect((await append(path, "**x**：第三次\n")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**复测记录（${D}）**：${stamp(1)}`);
  expect(text).toContain(`**它依赖 PATH 里有 node。**${stamp(2)}`);
  expect(text).toContain(`**x**：第三次${stamp(3)}`);
  const { result, json } = await keepLatest(path);
  expect(json.items[0].order).toBe("stamps");
  expect(movedLabels(json)).toEqual([]);
  expect(keptLabels(json)).toEqual(expect.arrayContaining([`复测记录（${D}）`, "它依赖 PATH 里有 node。", "x"]));
  expect(result.stdout).not.toContain("unordered");
});

test("the injected label is dated and takes 2, 3 suffixes on a clash", async () => {
  const path = await ledgerFile(`**现象**：p\n\n**复测记录（${D}）**：a\n\n**复测记录（${D}） 2**：b\n\n**验收判据**\n\n- 甲\n`);
  expect((await append(path, "新的一轮。\n")).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**复测记录（${D}） 3**：${stamp(1)}\n\n新的一轮。`);
});

test.skipIf(!archiveWrites)("--before the topmost round ranks the new block newest (acceptance 2)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  expect((await append(path, "**第2轮复测**：b\n")).code).toBe(0);
  expect((await append(path, "**第0轮复测**：c\n", "--before", "第1轮复测")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**第0轮复测**：c${stamp(3)}`);
  expect(text.indexOf("第0轮复测")).toBeLessThan(text.indexOf("第1轮复测"));
  const { json } = await keepLatest(path);
  expect(json.items[0].order).toBe("stamps");
  expect(keptLabels(json)).toContain("第0轮复测");
  expect(movedLabels(json).sort()).toEqual(["第1轮复测", "第2轮复测"]);
});

test("the stamp skips a stop label and lands on the first round label (R6)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**结论**：通过\n\n**第9轮复测**：x\n")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**结论**：通过\n");
  expect(text).toContain(`**第9轮复测**：x${stamp(1)}`);
  expect(stamps(text)).toEqual([1]);
});

test("every round label in one append carries the same number", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第9轮复测**：a\n\n**第10轮复测**：b\n")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**第9轮复测**：a${stamp(1)}`);
  expect(text).toContain(`**第10轮复测**：b${stamp(1)}`);
});

test("a label-less continuation after a non-criteria block is not stamped", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  expect((await append(path, "more text\n")).code).toBe(0);
  expect(stamps(readFileSync(path, "utf8"))).toEqual([1]);
});

test("an append whose only labels are continuations is not stamped (§9 Q1)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  expect((await append(path, "**补充**：y\n")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**补充**：y\n");
  expect(stamps(text)).toEqual([1]);
});

test.skipIf(!archiveWrites)("--before a 补充 into an older block does not make it newest (§9 Q8)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  expect((await append(path, "**第2轮复测**：b\n")).code).toBe(0);
  expect((await append(path, "**补充**：late\n", "--before", "第2轮复测")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**补充**：late\n");
  expect(stamps(text)).toEqual([1, 2]);
  const { json } = await keepLatest(path);
  expect(keptLabels(json)).toContain("第2轮复测");
  expect(movedLabels(json)).toEqual(["第1轮复测"]);
});

test("narrow --note writes a dated, stamped **复核记录（date）** (§9 Q5)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  const narrowed = await applyReviewed(["narrow", path, "1", "--criteria", "乙", "--note", "收窄判据"]);
  expect(narrowed.code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**复核记录（${D}）**：收窄判据${stamp(2)}`);
  expect(text).not.toContain(`${D} 收窄判据`);
});

test.skipIf(!archiveWrites)("seq continues past archived blocks (R3)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  for (const n of [1, 2, 3]) expect((await append(path, `**第${n}轮复测**：r${n}\n`)).code).toBe(0);
  const preview = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(preview.code).toBe(0);
  const real = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(preview.stderr)]);
  expect(real.code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("第1轮复测**：r1");
  // Archive the newest too: the open body then holds no stamp at all.
  const preview2 = await run(["body", path, "1", "--to-archive", "--block", "第3轮复测", "--dry-run"]);
  expect(preview2.code).toBe(0);
  expect((await run(["body", path, "1", "--to-archive", "--block", "第3轮复测", "--if-unchanged", snapshot(preview2.stderr)])).code).toBe(0);
  expect(stamps(readFileSync(path, "utf8"))).toEqual([]);
  const next = await append(path, "**第4轮复测**：r4\n");
  expect(next.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**第4轮复测**：r4${stamp(4)}`);
});

test("seq counts in-ledger evidence frames (--move-evidence, §9 Q6)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  expect((await append(path, "**第2轮复测**：b\n")).code).toBe(0);
  expect((await run(["body", path, "1", "--move-evidence", "第2轮复测"])).code).toBe(0);
  expect((await run(["body", path, "1", "--move-evidence", "第1轮复测"])).code).toBe(0);
  expect((await append(path, "**第3轮复测**：c\n")).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**第3轮复测**：c${stamp(3)}`);
});

test.skipIf(!archiveWrites)("an unreadable archive leaves the append unstamped with one note (R3)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  for (const n of [1, 2]) expect((await append(path, `**第${n}轮复测**：r${n}\n`)).code).toBe(0);
  const preview = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(preview.stderr)])).code).toBe(0);
  const archive = path.replace(/\.md$/u, ".archive.md");
  const raw = readFileSync(archive, "utf8");
  writeFileSync(archive, raw.slice(0, raw.lastIndexOf("<!-- issuemd:archive:end -->")));
  const next = await append(path, "**第3轮复测**：r3\n");
  expect(next.code).toBe(0);
  expect(next.stderr).toMatch(/note: .*not stamped/u);
  expect(next.stderr.match(/not stamped/gu)?.length).toBe(1);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**第3轮复测**：r3\n");
  expect(stamps(text)).toEqual([2]);
});

test("a missing archive without pointers is silent", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  const first = await append(path, "**第1轮复测**：a\n");
  expect(first.code).toBe(0);
  expect(first.stderr).not.toContain("not stamped");
});

test("a label line ending in a hard break is not stamped (R5)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  const result = await append(path, "**第1轮复测**：a  \nb\n");
  expect(result.code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**第1轮复测**：a  \nb\n");
  expect(stamps(text)).toEqual([]);
});

test("an injected block that lost its stamp is still a round head (R8)", async () => {
  const path = await ledgerFile("**现象**：p\n\n**第1轮复测（2026-11-01）**：old\n\n**验收判据**\n\n- 甲\n");
  expect((await append(path, "新一轮。\n", "--before", "验收判据")).code).toBe(0);
  const stamped = readFileSync(path, "utf8");
  expect(stamped).toContain(`**复测记录（${D}）**：${stamp(1)}`);
  writeFileSync(path, stamped.replace(stamp(1), ""));
  const { blocks } = roundBlocks(parseLedger(readFileSync(path, "utf8")), "1");
  const injected = blocks.find((block) => block.label === `复测记录（${D}）`);
  expect(injected).toBeDefined();
  expect(blocks.flatMap((block) => block.riding)).not.toContain(`复测记录（${D}）`);
});

// Round 38 Task 5 (spec §8 R7/R9, §9 Q4): body replacement and the manifest
// keep stamps honest — restore, drop or strip — before every other check.

const S1 = " <!-- issuemd:seq 1 2026-11-01 -->";
const S2 = " <!-- issuemd:seq 2 2026-11-02 -->";
const STAMPED_BODY = `**现象**：p\n\n**验收判据**\n\n- 甲\n\n**第1轮复测**：a${S1}\n\n**第2轮复测**：b${S2}\n`;
const unstamp = (text: string) => text.replace(/ <!-- issuemd:seq \d+ \d{4}-\d{2}-\d{2} -->/gu, "");
async function bodyOnly(path: string): Promise<string> {
  const shown = await run(["show", path, "1", "--body-only"]);
  expect(shown.code).toBe(0);
  return shown.stdout;
}
async function replace(path: string, text: string, ...extra: string[]) {
  const input = join(dir, `r${++files}.md`);
  writeFileSync(input, text);
  return run(["body", path, "1", "--body-file", input, ...extra]);
}
const codes = (json: any): string[] => (json.warnings ?? []).map((w: any) => w.code);

test("a show --body-only round trip changes nothing and reports no stamps", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const before = readFileSync(path, "utf8");
  const result = await replace(path, await bodyOnly(path), "--json");
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
  const json = JSON.parse(result.stdout);
  expect(json.stamps).toBeUndefined();
  expect(result.stderr).not.toContain("stamps:");
});

test("replace without stamps restores them on unique labels (Review Focus 2)", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const edited = unstamp(await bodyOnly(path)).replace("：b", "：b 改");
  const preview = await replace(path, edited, "--dry-run");
  expect(preview.stderr).toContain("stamps: restored 2, dropped 0, stripped 0\n");
  // The diff shows the prose edit only: restored stamps are not changes.
  expect(preview.stdout).toContain(`+**第2轮复测**：b 改${S2}\n`);
  expect(preview.stdout).not.toContain("-**第1轮复测**");
  const result = await replace(path, edited, "--json");
  expect(result.code).toBe(0);
  const json = JSON.parse(result.stdout);
  expect(json.stamps).toEqual({ restored: 2, dropped: 0, stripped: 0 });
  // Restoration is not a block change, a shrink or a criteria loss.
  expect(codes(json)).not.toContain("W280");
  expect(codes(json)).not.toContain("W276");
  expect(json.blocks?.removed ?? []).toEqual([]);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**第1轮复测**：a${S1}\n`);
  expect(text).toContain(`**第2轮复测**：b 改${S2}\n`);
});

test("a replace that only drops stamps restores them and writes nothing", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const before = readFileSync(path, "utf8");
  const result = await replace(path, unstamp(await bodyOnly(path)), "--json");
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 2, dropped: 0, stripped: 0 });
});

test("a duplicated label name is not restored; its stamps count as dropped (R7)", async () => {
  const path = await ledgerFile(`**现象**：p\n\n**复测**：a${S1}\n\n**复测**：b${S2}\n`);
  const result = await replace(path, "**现象**：p\n\n**复测**：a\n\n**复测**：b 改\n", "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 0, dropped: 2, stripped: 0 });
  expect(stamps(readFileSync(path, "utf8"))).toEqual([]);
});

test("a foreign or extra copy of a stamp is stripped; a moved stamp is kept (§9 Q4)", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const shown = await bodyOnly(path);
  const edited = shown
    .replace("**第1轮复测**：a", "**旧复测**：a")
    .replace(`**第2轮复测**：b${S2}`, `**第2轮复测**：b${S2}\n\n**第3轮复测**：c${S2}\n\n**第4轮复测**：d <!-- issuemd:seq 99 2026-11-03 -->`);
  const result = await replace(path, edited, "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 0, dropped: 0, stripped: 2 });
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**旧复测**：a${S1}\n`);
  expect(text).toContain("**第3轮复测**：c\n");
  expect(text).toContain("**第4轮复测**：d\n");
  expect(text).not.toContain("seq 99");
});

test("restoring by name yields when the stamp already sits elsewhere", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const edited = (await bodyOnly(path)).replace(`**第1轮复测**：a${S1}`, "**第1轮复测**：a").replace(`b${S2}`, `b${S1}`);
  const result = await replace(path, edited, "--json");
  expect(result.code).toBe(0);
  // S1 moved to 第2轮复测; 第1轮复测 cannot get it back; S2 is gone.
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 0, dropped: 1, stripped: 0 });
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**第1轮复测**：a\n");
  expect(text).toContain(`**第2轮复测**：b${S1}\n`);
});

test("stamp text in a fence or comment is neither a stamp nor stripped", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const quoted = `\n\`\`\`\n**x**：q <!-- issuemd:seq 7 2026-11-07 -->\n\`\`\`\n\n<!--\n**y**：q <!-- issuemd:seq 8 2026-11-08 -->\n-->\n`;
  const edited = `${(await bodyOnly(path)).trimEnd()}\n${quoted}`;
  const result = await replace(path, edited, "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toBeUndefined();
  const text = readFileSync(path, "utf8");
  expect(text).toContain("seq 7 2026-11-07");
  expect(text).toContain("seq 8 2026-11-08");
});

test("a renamed label without its stamp is not ranked newest (Review Focus 2)", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const edited = unstamp(await bodyOnly(path)).replace("**第1轮复测**：a", "**旧的一轮**：a").replace("**第2轮复测**：b", "**第2轮复测**：b");
  const result = await replace(path, edited, "--json");
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 1, dropped: 1, stripped: 0 });
  const { json } = await keepLatest(path);
  expect(movedLabels(json)).not.toContain("第2轮复测");
  expect(keptLabels(json)).toContain("第2轮复测");
});

test("a CRLF ledger round trip stays byte-identical, and restoration keeps CRLF", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  writeFileSync(path, readFileSync(path, "utf8").replace(/\n/g, "\r\n"));
  const before = readFileSync(path);
  const shown = await bodyOnly(path);
  expect((await replace(path, shown)).code).toBe(0);
  expect(readFileSync(path)).toEqual(before);
  const result = await replace(path, unstamp(shown).replace("：b", "：b 改"), "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 2, dropped: 0, stripped: 0 });
  const after = readFileSync(path, "utf8");
  expect(after).toContain(`**第2轮复测**：b 改${S2}\r\n`);
  expect(after.replace(/\r\n/g, "")).not.toContain("\n");
});

test.skipIf(skipOnWin32(WIN32.manifest))("--from-manifest restores, drops and strips with the same counts; the dry-run token applies", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const item = join(dir, `m${++files}.md`);
  const edited = unstamp(await bodyOnly(path)).replace("：b", "：b 改").replace("**现象**：p", "**现象**：p <!-- issuemd:seq 5 2026-11-05 -->");
  writeFileSync(item, edited);
  const manifest = join(dir, `m${files}.json`);
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "1", file: basename(item) }] }));
  const preview = await run(["body", path, "--from-manifest", manifest, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const previewJson = JSON.parse(preview.stdout);
  expect(previewJson.stamps).toEqual({ restored: 2, dropped: 0, stripped: 1 });
  expect(previewJson.items[0].stamps).toEqual({ restored: 2, dropped: 0, stripped: 1 });
  expect(codes(previewJson)).not.toContain("W280");
  expect(codes(previewJson)).not.toContain("W276");
  const plain = await run(["body", path, "--from-manifest", manifest, "--dry-run"]);
  expect(plain.stderr).toContain("stamps: restored 2, dropped 0, stripped 1\n");
  const applied = await run(["body", path, "--from-manifest", manifest, "--if-plan", previewJson.plan, "--json"]);
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).stamps).toEqual({ restored: 2, dropped: 0, stripped: 1 });
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**第1轮复测**：a${S1}\n`);
  expect(text).toContain(`**第2轮复测**：b 改${S2}\n`);
  expect(text).toContain("**现象**：p\n");
});

// Round 38 review follow-ups (Part D): appends strip incoming stamps, a
// continuation-first append is not a new round, narrow and R5 refusals note
// an unstamped round.

test.skipIf(!archiveWrites)("an append strips a copied stamp and stamps the new round itself", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  expect((await append(path, "**第2轮复测**：b\n")).code).toBe(0);
  const result = await append(path, `**第3轮复测**：copied <!-- issuemd:seq 1 ${D} -->\n`, "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 0, dropped: 0, stripped: 1 });
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**第3轮复测**：copied${stamp(3)}\n`);
  expect(stamps(text)).toEqual([1, 2, 3]);
  const { json } = await keepLatest(path);
  expect(keptLabels(json)).toContain("第3轮复测");
  expect(movedLabels(json).sort()).toEqual(["第1轮复测", "第2轮复测"]);
});

test("--before strips a foreign stamp too, and says so on stderr", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await append(path, "**第1轮复测**：a\n")).code).toBe(0);
  const result = await append(path, "**第0轮复测**：c <!-- issuemd:seq 99 2026-11-01 -->\n", "--before", "第1轮复测");
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("stamps: restored 0, dropped 0, stripped 1\n");
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`**第0轮复测**：c${stamp(2)}\n`);
  expect(text).not.toContain("seq 99");
});

test("a stamp past the seq cap is never written; the round is noted as unstamped", async () => {
  const path = await ledgerFile(`**现象**：p\n\n**验收判据**\n\n- 甲\n\n**第1轮复测**：a <!-- issuemd:seq 999999999 2026-11-01 -->\n`);
  const result = await append(path, "**第2轮复测**：b\n");
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/note: #1 round not stamped: .*\n/u);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**第2轮复测**：b\n");
  expect(stamps(text)).toEqual([999999999]);
});

test.skipIf(!archiveWrites)("an append that opens with a continuation label is not a new round (§9 Q1)", async () => {
  for (const before of [[], ["--before", "第3轮复测"]]) {
    const path = await ledgerFile(CRITERIA_BODY);
    for (const n of [2, 3]) expect((await append(path, `**第${n}轮复测**：r${n}\n`)).code).toBe(0);
    const result = await append(path, "**本轮补充**：s2\n\n**截图**：z\n", ...before);
    expect(result.code).toBe(0);
    expect(stamps(readFileSync(path, "utf8"))).toEqual([1, 2]);
    const { json } = await keepLatest(path);
    expect(movedLabels(json)).not.toContain("第3轮复测");
    if (before.length === 0) {
      expect(keptLabels(json)).toContain("第3轮复测");
      expect(movedLabels(json)).toEqual(["第2轮复测"]);
    }
  }
});

test.skipIf(!archiveWrites)("narrow --note reports an unstamped round when the archive is unreadable", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  for (const n of [1, 2]) expect((await append(path, `**第${n}轮复测**：r${n}\n`)).code).toBe(0);
  const preview = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(preview.stderr)])).code).toBe(0);
  const archive = path.replace(/\.md$/u, ".archive.md");
  const raw = readFileSync(archive, "utf8");
  writeFileSync(archive, raw.slice(0, raw.lastIndexOf("<!-- issuemd:archive:end -->")));
  const narrowed = await applyReviewed(["narrow", path, "1", "--criteria", "乙", "--note", "收窄判据"]);
  expect(narrowed.code).toBe(0);
  expect(narrowed.stderr).toMatch(/note: #1 round not stamped: .*\n/u);
  expect(narrowed.stderr.match(/not stamped/gu)?.length).toBe(1);
  expect(readFileSync(path, "utf8")).toContain(`**复核记录（${D}）**：收窄判据\n`);
});

test("a label line stampLine refuses is named on stderr (R5)", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  const result = await append(path, "**第1轮复测**：a  \nb\n");
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: #1 round not stamped: the label line ends with a hard line break");
  const spanned = await append(path, "**第2轮复测**：a `open\nb` c\n");
  expect(spanned.code).toBe(0);
  expect(spanned.stderr).toContain("note: #1 round not stamped: the label line has an unclosed code span");
  expect(stamps(readFileSync(path, "utf8"))).toEqual([]);
});

test("narrow --note takes the 2 suffix after an existing dated 复核记录", async () => {
  const path = await ledgerFile(`**现象**：p\n\n**复核记录（${D}）**：早先\n\n**验收判据**\n\n- 甲\n`);
  const narrowed = await applyReviewed(["narrow", path, "1", "--criteria", "乙", "--note", "再收窄"]);
  expect(narrowed.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**复核记录（${D}） 2**：再收窄${stamp(1)}\n`);
});

test("new --body-file strips copied stamps and reports them like a create-by-replace (§8 R7)", async () => {
  const path = join(dir, `l${++files}.md`);
  writeFileSync(path, template);
  const input = join(dir, `n${files}.md`);
  writeFileSync(input, "**第9轮复测**：copied <!-- issuemd:seq 999999999 2026-11-03 -->\n\n**验收判据**\n- 甲\n");
  const preview = await run(["new", path, "--title", "t1", "--body-file", input, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("stamps: restored 0, dropped 0, stripped 1\n");
  const result = await run(["new", path, "--title", "t1", "--body-file", input, "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 0, dropped: 0, stripped: 1 });
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**第9轮复测**：copied\n");
  expect(text).not.toContain("issuemd:seq");
  // The next append is not pushed to the cap by the copied number.
  expect((await append(path, "**第10轮复测**：x\n")).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**第10轮复测**：x${stamp(1)}`);
});

test.skipIf(skipOnWin32(WIN32.manifest))("--from-manifest reports a restore-only item's stamp counts like a single replace; total = sum(items[].stamps)", async () => {
  const path = await ledgerFile(STAMPED_BODY);
  const before = readFileSync(path, "utf8");
  const item = join(dir, `m${++files}.md`);
  writeFileSync(item, unstamp(await bodyOnly(path)));
  const manifest = join(dir, `m${files}.json`);
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "1", file: basename(item) }] }));
  const preview = await run(["body", path, "--from-manifest", manifest, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const json = JSON.parse(preview.stdout);
  expect(json.noChanges).toBe(true);
  expect(json.stamps).toEqual({ restored: 2, dropped: 0, stripped: 0 });
  expect(json.items).toEqual([{ id: "1", noChanges: true, stamps: { restored: 2, dropped: 0, stripped: 0 } }]);
  const plain = await run(["body", path, "--from-manifest", manifest, "--if-plan", json.plan]);
  expect(plain.code).toBe(0);
  expect(plain.stdout).toBe("(no changes)\n");
  expect(plain.stderr).toContain("stamps: restored 2, dropped 0, stripped 0\n");
  expect(readFileSync(path, "utf8")).toBe(before);

  // Mixed batch: a changed item and a restore-only one; the total is their sum.
  const second = join(dir, `n${files}.md`);
  writeFileSync(second, "**现象**：q\n\n**验收判据**\n\n- 乙\n");
  expect((await run(["new", path, "--title", "t2", "--body-file", second])).code).toBe(0);
  const changed = join(dir, `c${files}.md`);
  writeFileSync(changed, "**现象**：q 改 <!-- issuemd:seq 7 2026-11-07 -->\n\n**验收判据**\n\n- 乙\n");
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "1", file: basename(item) }, { id: "2", file: basename(changed) }] }));
  const mixed = JSON.parse((await run(["body", path, "--from-manifest", manifest, "--dry-run", "--json"])).stdout);
  expect(mixed.items.map((entry: any) => [entry.id, entry.stamps, entry.noChanges ?? false])).toEqual([
    ["2", { restored: 0, dropped: 0, stripped: 1 }, false],
    ["1", { restored: 2, dropped: 0, stripped: 0 }, true],
  ]);
  expect(mixed.stamps).toEqual({ restored: 2, dropped: 0, stripped: 1 });
});

test.skipIf(!archiveWrites)("acceptance 6: a stamped body moved --to-archive comes back --from-archive byte for byte, stamps included", async () => {
  const path = await ledgerFile(`${STAMPED_BODY}\n**第3轮复测**：c <!-- issuemd:seq 3 2026-11-03 -->\n`);
  const original = readFileSync(path, "utf8");
  const apply = async (args: string[]) => {
    const preview = await run(["body", path, "1", ...args, "--dry-run"]);
    expect(preview.code).toBe(0);
    return run(["body", path, "1", ...args, "--if-unchanged", snapshot(preview.stderr)]);
  };
  expect((await apply(["--to-archive", "--keep-latest", "1"])).code).toBe(0);
  const moved = readFileSync(path, "utf8");
  expect(moved).not.toContain(`**第1轮复测**：a${S1}`);
  expect(moved).not.toContain(`**第2轮复测**：b${S2}`);
  expect(moved).toContain("**第3轮复测**：c <!-- issuemd:seq 3 2026-11-03 -->");
  expect((await apply(["--from-archive"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(original);
});
