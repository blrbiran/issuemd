// `compact --closed-records` over forms only retired commands wrote. The
// fixtures are frozen bytes (tests/fixtures/legacy-archive/README.md).
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { parseArchive, payloadSha } from "../../src/archive-file.js";
import { criteriaCellFingerprint, inventoryCriteriaItemsRecords } from "../../src/criteria-items-record.js";
import { inventoryCloseNotes } from "../../src/close-notes.js";
import { archivedPointers, parseLedger } from "../../src/ledger.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { archiveWrites, canonical, tempDir } from "../kit.js";
import { legacyCriteriaMoved } from "../legacy-archive.js";

const fixtures = new URL("../fixtures/legacy-archive/", import.meta.url);
type Read = { criteria: string; items: string[] | null; joined: boolean };
const frozen = JSON.parse(readFileSync(new URL("reads.json", fixtures), "utf8")) as Record<string, Record<string, Read>>;

function copy(lang: string): string {
  const path = join(tempDir(`issuemd-legacy-archive-${lang}-`), `${lang}.md`);
  copyFileSync(new URL(`${lang}.md`, fixtures), path);
  copyFileSync(new URL(`${lang}.archive.md`, fixtures), path.replace(/\.md$/u, ".archive.md"));
  return path;
}

async function reads(path: string): Promise<Record<string, Read>> {
  const { issues } = JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  return Object.fromEntries(issues.filter(({ id }: { id: string }) => /^1[01]\d$/u.test(id)).map((issue: any) =>
    [issue.id, { criteria: issue.criteria, items: issue.criteriaItems ?? null, joined: issue.criteriaJoined ?? false }]));
}

async function migrate(path: string, ...ids: string[]) {
  const args = ["compact", path, "--closed-records", ...(ids.length ? ["--ids", ids.join(",")] : [])];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.stderr + preview.stdout).toContain('"ok":true');
  const plan = JSON.parse(preview.stdout);
  const applied = await run([...args, "--if-plan", plan.plan, "--json"]);
  expect(applied.code, applied.stdout).toBe(0);
  return { plan, applied: JSON.parse(applied.stdout) };
}

describe.each(["zh", "en"])("legacy archive forms (%s)", (lang) => {
  test("reads are what the last writing build read", async () => {
    expect(await reads(copy(lang))).toEqual(frozen[lang]!);
  });

  test.skipIf(!archiveWrites)("one migration files every closed issue, keeps every read and leaves nothing behind", async () => {
    const path = copy(lang);
    const before = await reads(path);
    const { plan, applied } = await migrate(path);
    expect(plan.skipped).toEqual([]);
    expect(plan.staleCriteriaRecords).toEqual(["106", "108", "109", "110", "111", "112"]);
    expect(applied.staleCriteriaRecords).toEqual(plan.staleCriteriaRecords);
    // A cell an older build moved reads in full once its record names the frame; the items never change.
    const moved = /（全文已外移）$|\(full text in archive\)$/u;
    const after = await reads(path);
    expect(Object.keys(before).filter((id) => moved.test(before[id]!.criteria)).length).toBeGreaterThan(2);
    for (const [id, was] of Object.entries(before)) {
      if (!moved.test(was.criteria)) { expect(after[id], id).toEqual(was); continue; }
      expect(after[id]!.criteria, id).not.toMatch(moved);
      expect(after[id], id).toEqual({ ...was, criteria: after[id]!.criteria });
    }

    const ledger = parseLedger(readFileSync(path, "utf8"));
    expect(inventoryCriteriaItemsRecords(ledger).records).toEqual([]);
    expect(inventoryCloseNotes(ledger).notes).toEqual([]);
    expect(archivedPointers(ledger).filter(({ id }) => /^1[01]\d$/u.test(id))).toEqual([]);
    const { diagnostics } = JSON.parse((await run(["check", path, "--json"])).stdout);
    expect(diagnostics.errors).toEqual([]);
    expect(diagnostics.warnings.filter(({ code }: { code: string }) => code === "W278")).toEqual([]);

    const bytes = readFileSync(path);
    const again = JSON.parse((await run(["compact", path, "--closed-records", "--dry-run", "--json"])).stdout);
    expect(again.migrated).toEqual([]);
    expect(again.staleCriteriaRecords).toEqual([]);
    expect(readFileSync(path).equals(bytes)).toBe(true);
  });

  test.skipIf(!archiveWrites)("reopen after the migration restores the archived criteria", async () => {
    const path = copy(lang);
    await migrate(path);
    for (const id of ["101", "102", "103", "110"]) {
      const items = frozen[lang]![id]!.items!;
      expect((await run(["reopen", path, id])).code).toBe(0);
      expect(JSON.parse((await run(["show", path, id, "--json"])).stdout).criteriaItems).toEqual(items);
    }
  });

  test.skipIf(!archiveWrites)("the text preview names the dropped stale records", async () => {
    const path = copy(lang);
    const preview = await run(["compact", path, "--closed-records", "--ids", "106,108", "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.stderr).toContain("dropped criteria item records that no longer match their cell: #106, #108");
  });
});

test.skipIf(!archiveWrites)("a stale record that is an issue's only attachment is dropped without a closed record", async () => {
  const path = copy("en");
  const source = readFileSync(path, "utf8");
  const record = /### Closing criteria record #106[\s\S]*?criteria-items:end -->\n/u.exec(source)![0].replaceAll("106", "120");
  writeFileSync(path, source
    .replace("| 112 | Merged |", "| 120 | Fixed | P2 | Only a record | plain |\n| 112 | Merged |")
    .replace(/\n*$/u, `\n\n${record}`));
  const { plan } = await migrate(path, "120");
  expect(plan).toMatchObject({ migrated: [], staleCriteriaRecords: ["120"], skipped: [] });
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("record #120");
  expect(text).toContain("| 120 | Fixed | P2 | Only a record | plain |");
});

test.skipIf(!archiveWrites)("a malformed record is skipped, never dropped", async () => {
  const path = copy("en");
  const source = readFileSync(path, "utf8").replace(/(criteria-items:v1 id=106 cell=\w+ lines=)3/u, "$19");
  writeFileSync(path, source);
  const preview = await run(["compact", path, "--closed-records", "--ids", "106", "--dry-run"]);
  expect(preview.code).toBe(3);
  expect(preview.stderr).toContain("E131");
  expect(readFileSync(path, "utf8")).toBe(source);
});

const compactPreview = async (path: string, ...rest: string[]) => JSON.parse((await run(["compact", path, "--closed-records", ...rest, "--dry-run", "--json"])).stdout);
const w278 = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings
  .filter(({ code }: { code: string }) => code === "W278");

// Round 28 review: `close --status 并入 --criteria-from-body` recorded the item of a merged row too.
test.skipIf(!archiveWrites)("a merged row's valid items record is filed with the rest of its attachments", async () => {
  const path = join(tempDir("issuemd-merged-record-"), "x.md");
  writeFileSync(path, canonical);
  process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try {
    const body = join(tempDir("issuemd-merged-body-"), "b.md");
    writeFileSync(body, "**验收判据**：\n- 并入 #1\n");
    expect((await run(["body", path, "2", "--body-file", body])).code).toBe(0);
    expect((await run(["close", path, "2", "--status", "并入", "--criteria-from-body", "--drop-body", "--note", "n"])).code).toBe(0);
  } finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
  expect(readFileSync(path, "utf8")).toContain("issuemd:criteria-items:v1 id=2 ");
  const items = async () => JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteriaItems;
  const before = await items();
  const { plan } = await migrate(path, "2");
  expect(plan).toMatchObject({ migrated: ["2"], skipped: [] });
  expect(await items()).toEqual(before);
  expect(readFileSync(path, "utf8")).not.toContain("criteria-items");
  expect(await w278(path)).toEqual([]);
});

/** #1 closed the old way: its note inline, its criteria moved, and the criteria pointer line lost. */
async function lostPointer(): Promise<string> {
  const path = join(tempDir("issuemd-lost-pointer-"), "x.md");
  writeFileSync(path, canonical);
  process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try { expect((await run(["close", path, "1", "--note", "n"])).code).toBe(0); } finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
  legacyCriteriaMoved(path, "1");
  writeFileSync(path, readFileSync(path, "utf8").replace(/<!-- issuemd:archived kind=criteria key=1 .*\n/u, ""));
  return path;
}

test.skipIf(!archiveWrites)("a moved cell whose criteria pointer is lost stays W278 after the migration, until the cell is rewritten", async () => {
  const path = await lostPointer();
  expect(await w278(path)).toHaveLength(1);
  const { plan } = await migrate(path, "1");
  expect(plan.migrated).toEqual(["1"]);
  const found = await w278(path);
  expect(found).toHaveLength(1);
  expect(found[0].message).toContain("its closed record names no criteria frame");
  const rewrite = await run(["close", path, "1", "--criteria", "TEXT"]);
  expect(rewrite.code, rewrite.stderr).toBe(0);
  expect(await w278(path)).toEqual([]);
});

test.skipIf(!archiveWrites)("an item record beside a moved cell without a pointer may be the only copy: skipped, not dropped", async () => {
  const path = await lostPointer();
  const record = /### 关闭判据记录 #106[\s\S]*?criteria-items:end -->\n/u.exec(readFileSync(new URL("zh.md", fixtures), "utf8"))![0].replaceAll("106", "1");
  writeFileSync(path, readFileSync(path, "utf8").replace(/\n*$/u, `\n\n${record}`));
  const plan = await compactPreview(path);
  expect(plan).toMatchObject({ migrated: [], staleCriteriaRecords: [], skipped: [{ id: "1", reason: expect.stringContaining("only copy") }] });
});

// A cell moved, reopened and closed again: its record is dated anew, so the frame would differ by that line alone.
describe("claiming the criteria frame an earlier move left", () => {
  const ok = async (argv: string[]) => { const { code, stderr } = await run(argv); expect(code, stderr).toBe(0); };
  async function closedAgain(items: string): Promise<{ path: string; archive: string }> {
    const path = join(tempDir("issuemd-claim-"), "x.md");
    writeFileSync(path, canonical);
    process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
    try {
      const close = async () => {
        await ok(["body", path, "2", "--body-file", file]);
        await ok(["close", path, "2", "--status", "已修", "--criteria-from-body", "--drop-body", "--note", "n"]);
      };
      const file = join(tempDir("issuemd-claim-items-"), "c.md");
      writeFileSync(file, `**验收判据**：\n- 甲；乙\n- 丙\n`);
      await close();
      legacyCriteriaMoved(path, "2");
      expect((await run(["reopen", path, "2"])).code).toBe(0);
      writeFileSync(file, `**验收判据**：\n${items}`);
      await close();
    } finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
    const text = readFileSync(path, "utf8");
    expect(text).toMatch(/### 关闭判据记录 #2（/u);
    writeFileSync(path, text.replace(/(### 关闭判据记录 #2（)[^）]+/u, (_, head) => `${head}2020-01-01`));
    return { path, archive: path.replace(/\.md$/u, ".archive.md") };
  }
  const frames = (archive: string) => readFileSync(archive, "utf8").match(/issuemd:archive:v1 kind=criteria/gu)?.length ?? 0;

  test.skipIf(!archiveWrites)("the same cell and items reuse it", async () => {
    const { path, archive } = await closedAgain("- 甲；乙\n- 丙\n");
    expect(frames(archive)).toBe(1);
    await migrate(path, "2");
    expect(frames(archive)).toBe(1);
  });

  test.skipIf(!archiveWrites)("a cell with other bytes does not, though its items read the same", async () => {
    const { path, archive } = await closedAgain("- 甲；乙\n- 丙\n");
    const text = readFileSync(archive, "utf8");
    // The same frame, filed from a cell with a double space, under its own digest.
    const frame = parseArchive(Buffer.from(text)).frames.find(({ kind }) => kind === "criteria")!;
    const payload = frame.payload.map((line, index) => index === 0 ? line.replace("乙；", "乙； ") : line);
    const fingerprint = (line: string) => criteriaCellFingerprint(line.trim());
    payload.forEach((line, at) => { payload[at] = line.replace(`cell=${fingerprint(frame.payload[0]!)}`, `cell=${fingerprint(payload[0]!)}`); });
    expect(payload.filter((line, at) => line !== frame.payload[at])).toHaveLength(2);
    writeFileSync(archive, text.replace(frame.payload.join("\n"), payload.join("\n")).replaceAll(frame.sha256, payloadSha(payload)));
    await migrate(path, "2");
    expect(frames(archive)).toBe(2);
  });

  test.skipIf(!archiveWrites)("other items under the same cell do not", async () => {
    const { path, archive } = await closedAgain("- 甲\n- 乙；丙\n");
    await migrate(path, "2");
    expect(frames(archive)).toBe(2);
    expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteriaItems).toEqual(["甲", "乙；丙"]);
  });
});

test.skipIf(!archiveWrites)("an id in a shared closed row is named with the split that lets it migrate", async () => {
  const path = join(tempDir("issuemd-shared-row-"), "x.md");
  writeFileSync(path, canonical);
  process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try { expect((await run(["close", path, "1", "--note", "n"])).code).toBe(0); } finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
  writeFileSync(path, readFileSync(path, "utf8").replace("| 1 | 已修 |", "| 1、901 | 已修 |"));
  const split = `issuemd split ${ledgerArgument(path)} 1`;
  const plan = await compactPreview(path);
  expect(plan.skipped).toEqual([{ id: "1", reason: expect.stringContaining(split) }]);
  const selected = await run(["compact", path, "--closed-records", "--ids", "1", "--dry-run"]);
  expect(selected.code).toBe(2);
  expect(selected.stderr).toContain(split);
});
