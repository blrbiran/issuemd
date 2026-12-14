import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../../src/archive-file.js";
import { canonical, tempDir, writerInDirs, archiveWrites } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-close-note-zero-"));
const single = (file: string, id: string) => ["close", file, id, "--notes-to-archive", "--keep-latest", "0"];
const batch = (file: string) => ["compact", file, "--close-notes", "keep-latest=0"];
const source = (base: string, ...ids: string[]) => `${base.trimEnd()}\n\n${ids.map((id) => serializeCloseNote(id, "2026-12-11", 1, [`Proof for ${id}.`]).join("\n")).join("\n\n")}\n`;

async function preview(args: string[]) {
  const result = await run([...args, "--dry-run", "--json"]);
  expect({ code: result.code, detail: result.code ? result.stdout : "" }).toEqual({ code: 0, detail: "" });
  return JSON.parse(result.stdout);
}

test.skipIf(!archiveWrites)("zero keeps are legal for closed IDs and do not break superseding an archived note", async () => {
  const file = fixture(source(canonical, "1"));
  const args = single(file, "1");
  const dry = await preview(args);
  expect((await run([...args, "--if-unchanged", dry.ifUnchanged])).code).toBe(0);
  const show = async () => JSON.parse((await run(["show", file, "1", "--json"])).stdout);
  expect(await show()).toMatchObject({ closeNotesComplete: true, closeNotes: [{ key: "1.1", archived: true }] });
  expect((await run(["close", file, "1", "--note", "Later evidence.", "--supersedes", "1.1"])).code).toBe(0);
  expect((await show()).closeNotes.map(({ key, supersedes }: { key: string; supersedes?: string }) => [key, supersedes])).toEqual([["1.1", undefined], ["1.2", "1.1"]]);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  const before = readFileSync(file);
  const open = await run([...args, "--dry-run"]);
  expect(open.code).toBe(2);
  expect(open.stderr).toContain("open row keeps 1");
  expect(readFileSync(file)).toEqual(before);
});

test.skipIf(!archiveWrites)("batch zero selects current closed and range owners, including custom statuses", async () => {
  const custom = canonical.replace("| 已修 | closed |", "| 已修 | closed |\n| 已验收 | closed |").replace("| 1 | 已修 |", "| 1 | 已验收 |");
  const file = fixture(source(custom, "2", "1", "8"));
  const args = batch(file);
  const dry = await preview(args);
  expect(dry.plan).toMatch(/^v2:/u);
  expect(dry.items.map(({ id }: { id: string }) => id)).toEqual(["1", "8"]);
  expect(dry.skippedCloseNotes).toEqual([{ id: "2", reason: "open" }]);
  const applied = await run([...args, "--if-plan", dry.plan]);
  expect(applied.code).toBe(0);
  const ledger = readFileSync(file, "utf8");
  expect(ledger).toContain("close-note:v1 key=2.1");
  expect(ledger).not.toContain("close-note:v1 key=1.1");
  expect(ledger).not.toContain("close-note:v1 key=8.1");
});

test("zero-frame preview uses v2 and any newly eligible owner makes that plan stale", async () => {
  const file = fixture(canonical);
  const args = batch(file);
  const { plan, noChanges } = await preview(args);
  expect(plan).toMatch(/^v2:/u);
  expect(noChanges).toBe(true);
  const legacy = (await preview(["compact", file, "--close-notes", "keep-latest=1"])).plan;
  const archive = file.replace(/\.md$/, ".archive.md");
  const changed = source(canonical, "5");
  writeFileSync(file, changed);
  for (const token of [plan, legacy, `v1:${"0".repeat(64)}`]) {
    const apply = await run([...args, "--if-plan", token, "--json"]);
    expect(apply.code).toBe(4);
    expect(JSON.parse(apply.stdout).reason).toBe("plan-changed");
    expect(readFileSync(file, "utf8")).toBe(changed);
    expect(existsSync(archive)).toBe(false);
  }
  const malformed = changed.replace("## 已关闭", "## Not a closed table");
  writeFileSync(file, malformed);
  const stale = await run([...args, "--if-plan", plan, "--json"]);
  expect(stale.code).toBe(4);
  expect(JSON.parse(stale.stdout).reason).toBe("plan-changed");
  expect(readFileSync(file, "utf8")).toBe(malformed);
});

test("zero retention does not pick a closed owner when a duplicate table may compete", async () => {
  const secondTable = "## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | Another owner |\n\n";
  const text = source(canonical.replace("## 已关闭", secondTable + "## 已关闭"), "1");
  const file = fixture(text);
  const one = await run([...single(file, "1"), "--dry-run"]);
  expect(one.code).toBe(3);
  expect(one.stderr).toContain("cannot prove a unique current closed row");
  const dry = await preview(batch(file));
  expect(dry.skippedCloseNotes).toEqual([{ id: "1", reason: "unproved-owner" }]);
  expect(dry.noChanges).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(text);
});

test("zero retention cannot trust a closed owner when an invalid header hides a competing open row", async () => {
  const defective = canonical.replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", "| ID | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | Hidden owner |\n");
  const text = source(defective, "1");
  const file = fixture(text);
  expect((await run([...single(file, "1"), "--dry-run"])).code).toBe(3);
  expect(await preview(batch(file))).toMatchObject({ noChanges: true, skippedCloseNotes: [{ id: "1", reason: "unproved-owner" }] });
  expect(readFileSync(file, "utf8")).toBe(text);
});

test.skipIf(!archiveWrites)("a mixed zero-retention plan refuses when a reusable evidence frame appears after preview", async () => {
  const first = "**复核记录（2026-12-01 第一轮）**：Old result.";
  const newer = "**复核记录（2026-12-02 第二轮）**：New result.";
  const remaining = "**复核记录（2026-12-03 第三轮）**：Latest result.";
  const before = source(canonical.replace("### Issue 3:", `${first}\n\n${newer}\n\n${remaining}\n\n### Issue 3:`), "1");
  const file = fixture(before);
  const args = [...batch(file), "--bodies", "keep-latest=1"];
  const { plan } = await preview(args);
  const archiveFile = file.replace(/\.md$/u, ".archive.md");
  const owner = file.split(/[/\\]/u).at(-1)!;
  const archived = [...ARCHIVE_HEADER(owner), "", ...serializeArchiveFrame({ kind: "evidence", key: "2", date: "2026-12-05", label: "复核记录（2026-12-01 第一轮）", blocks: 1, payload: [first] }), ""].join("\n");
  writeFileSync(archiveFile, archived);
  const result = await run([...args, "--if-plan", plan, "--json"]);
  expect(result.code).toBe(4);
  expect(JSON.parse(result.stdout).reason).toBe("plan-changed");
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readFileSync(archiveFile, "utf8")).toBe(archived);
});
