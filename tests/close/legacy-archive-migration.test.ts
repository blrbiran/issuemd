// `compact --closed-records` over forms only retired commands wrote. The
// fixtures are frozen bytes (tests/fixtures/legacy-archive/README.md).
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { inventoryCriteriaItemsRecords } from "../../src/criteria-items-record.js";
import { inventoryCloseNotes } from "../../src/close-notes.js";
import { archivedPointers, parseLedger } from "../../src/ledger.js";
import { archiveWrites, tempDir } from "../kit.js";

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
    expect(await reads(path)).toEqual(before);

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
