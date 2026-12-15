import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-14");
const fixture = writerInDirs(tempDir("issuemd-narrow-review-"));

test("two note-only writes each record a review and preserve the status and criteria", async () => {
  const file = fixture(canonical);
  const before = JSON.parse((await run(["show", file, "3", "--json"])).stdout);
  for (const note of ["第一次复核。", "第二次复核。"]) {
    const args = ["narrow", file, "3", "--note", note];
    const result = await run([...args, "--dry-run", "--json"]);
    expect(result.code).toBe(0);
    const preview = JSON.parse(result.stdout);
    expect(preview.report).toContain("criteria unchanged");
    expect(preview.warnings.some(({ code }: { code: string }) => code === "W276")).toBe(false);
    expect((await run([...args, "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  }
  const after = JSON.parse((await run(["show", file, "3", "--json"])).stdout);
  expect(after.status).toBe(before.status);
  expect(after.criteriaItems).toEqual(before.criteriaItems);
  expect(readFileSync(file, "utf8")).toMatch(/\*\*复核记录（2026-12-14）\*\*：第一次复核。 <!-- issuemd:seq 1[\s\S]*\*\*复核记录（2026-12-14） 2\*\*：第二次复核。 <!-- issuemd:seq 2/u);
  expect((await run(["check", file, "--strict"])).code).toBe(0);
});

test("qualified review headings are not payload and a subheading cannot split the note", async () => {
  const file = fixture(canonical);
  const input = `${file}.review.md`;
  for (const note of ["**复核记录**（2026-12-14）\n", "复核。\n\n### Another heading\n\nMust not escape the review.\n"]) {
    writeFileSync(input, note);
    expect((await run(["narrow", file, "3", "--note-file", input, "--dry-run"])).code).toBe(2);
  }
  writeFileSync(input, "**复核记录**（2026-12-13）：实际文本。\n\n第二段。\n");
  const preview = await run(["narrow", file, "3", "--note-file", input, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("**复核记录（2026-12-13）**：实际文本。 <!-- issuemd:seq 1 2026-12-14 -->");
  expect(preview.stdout).not.toContain("**复核记录**（2026-12-13）");
});

test("a reviewed note uses the date the reviewer saw when applied the next day", async () => {
  const file = fixture(canonical);
  const args = ["narrow", file, "3", "--note", "跨日复核。"];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const date = process.env.ISSUEMD_TEST_DATE;
  try {
    process.env.ISSUEMD_TEST_DATE = "2026-12-15";
    expect((await run([...args, "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("**复核记录（2026-12-14）**：跨日复核。");
  } finally {
    if (date === undefined) delete process.env.ISSUEMD_TEST_DATE;
    else process.env.ISSUEMD_TEST_DATE = date;
  }
});

test("note-only narrow records a review before criteria exist and refuses ambiguous inputs", async () => {
  const file = fixture(canonical.replace("**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。", ""));
  const original = readFileSync(file);
  for (const invalid of [["--note", "  "], ["--status", "观察"], ["--note", "记录", "--status", "观察"], ["--note", "**结论**：做完"]]) {
    expect((await run(["narrow", file, "3", ...invalid, "--dry-run"])).code).toBe(2);
    expect(readFileSync(file)).toEqual(original);
  }
  const result = await run(["narrow", file, "3", "--note", "在写判据前复核。", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("+**复核记录（2026-12-14）**：在写判据前复核。");
});
