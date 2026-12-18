import { expect, test } from "bun:test";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { parseArchive } from "../../src/archive-file.js";
import { archiveWrites, canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const previewDay = "2026-12-15";
const nextDay = "2026-12-16";
const olderDay = "2026-12-14";
pinnedDate(previewDay);
const fixture = writerInDirs(tempDir("issuemd-close-date-"));
const dated = (date: string) => { process.env.ISSUEMD_TEST_DATE = date; };
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");

async function preview(args: string[]) {
  const result = await run([...args, "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}
const apply = (args: string[], token: string) => run([...args, "--if-unchanged", token, "--json"]);
const datesIn = (file: string) => parseArchive(readFileSync(archiveOf(file))).frames.map(({ date }) => date);

for (const ids of [["2"], ["2", "3"]]) {
  test.skipIf(!archiveWrites)(`reviewed companion close of ${ids.join(", ")} keeps the displayed date`, async () => {
    const file = fixture(canonical);
    const args = ["close", file, ...ids, "--criteria-from-body", "--archive-patch"];
    const p = await preview(args);
    expect(p.diff).toContain(`date=${previewDay}`);
    dated(nextDay);
    const result = await apply(args, p.ifUnchanged);
    expect(result.code, result.stderr).toBe(0);
    expect(datesIn(file)).toEqual(ids.map(() => previewDay));
  });
}

test("reviewed inline date-bearing close writes the preview date but a bare CAS remains direct", async () => {
  const file = fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：\n\n1. 保持宽度。\n2. 保持位置。"));
  const original = readFileSync(file);
  const args = ["close", file, "2", "--keep-body", "--criteria-from-body"];
  const p = await preview(args);
  expect(p.diff).toContain(`关闭判据记录 #2（${previewDay}）`);
  dated(nextDay);
  const oldSi = await apply(args, p.ifUnchanged.slice(0, 65));
  expect(oldSi.code).toBe(4);
  expect(JSON.parse(oldSi.stdout).reason).toBe("plan-changed");
  expect(readFileSync(file)).toEqual(original);
  expect((await apply(args, p.ifUnchanged)).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`关闭判据记录 #2（${previewDay}）`);
  const direct = fixture(original.toString());
  const snap = JSON.parse((await run(["show", direct, "2", "--json"])).stdout).snapshot;
  expect((await apply(["close", direct, "2", "--keep-body", "--criteria-from-body"], snap)).code).toBe(0);
  expect(readFileSync(direct, "utf8")).toContain(`关闭判据记录 #2（${nextDay}）`);
});

for (const donorDate of [previewDay, olderDay]) {
  test.skipIf(!archiveWrites)(`a frame arriving after preview on ${donorDate} is accepted only if it carries the reviewed date`, async () => {
    const file = fixture(canonical);
    const args = ["close", file, "2", "--archive-patch"];
    const p = await preview(args);
    const donor = fixture(canonical);
    dated(donorDate);
    expect((await run(["close", donor, "2"])).code).toBe(0);
    const bytes = readFileSync(archiveOf(donor));
    writeFileSync(archiveOf(file), bytes, { flag: "wx" });
    dated(nextDay);
    const result = await apply(args, p.ifUnchanged);
    expect(result.code, result.stderr).toBe(donorDate === previewDay ? 0 : 4);
    expect(readFileSync(archiveOf(file))).toEqual(bytes);
    if (donorDate !== previewDay) expect(readFileSync(file, "utf8")).toBe(canonical);
  });
}

test.skipIf(!archiveWrites)("when an earlier companion frame is selected during preview, reviewed close preserves that earlier frame", async () => {
  const donor = fixture(canonical);
  dated(olderDay);
  expect((await run(["close", donor, "2"])).code).toBe(0);
  const file = fixture(canonical);
  const bytes = readFileSync(archiveOf(donor));
  writeFileSync(archiveOf(file), bytes, { flag: "wx" });
  dated(previewDay);
  const args = ["close", file, "2", "--status", "已修", "--note", "reviewed"];
  const p = await preview(args);
  expect(p.nextCommand).toContain("--if-unchanged");
  dated(nextDay);
  const result = await apply(args, p.ifUnchanged);
  expect(result.code, result.stderr).toBe(0);
  expect(readFileSync(archiveOf(file))).toEqual(bytes);
  expect(readFileSync(file, "utf8")).toContain(`关闭复核记录 #2（${previewDay}）`);
});

test.skipIf(!archiveWrites)("a legacy full token is refused before probing a replacement companion path", async () => {
  const file = fixture(canonical);
  const args = ["close", file, "2"];
  const p = await preview(args);
  const unrelated = fixture("Unrelated file\n");
  symlinkSync(unrelated, archiveOf(file));
  const result = await apply(args, p.ifUnchanged.slice(0, 65));
  expect(result.code, result.stderr).toBe(4);
  expect(JSON.parse(result.stdout).reason).toBe("plan-changed");
  expect(readFileSync(file, "utf8")).toBe(canonical);
  expect(readFileSync(unrelated, "utf8")).toBe("Unrelated file\n");
});

test("a closed table-only correction still uses its ordinary snapshot token", async () => {
  const file = fixture(canonical);
  const args = ["close", file, "1", "--criteria", "Updated plain criteria"];
  const p = await preview(args);
  expect(p.ifUnchanged).not.toContain("-r1-");
  dated(nextDay);
  expect((await apply(args, p.ifUnchanged)).code).toBe(0);
  expect(existsSync(archiveOf(file))).toBe(false);
});
