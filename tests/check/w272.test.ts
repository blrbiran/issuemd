import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 37 #193/#115: W272 names the blocks that make the volume (id, lines,
// bytes; top 5 plus a count of the rest) and the move-out command, and the
// check summary counts it under `artifacts`.

const dir = tempDir("issuemd-round37-w272-");
let n = 0;
const fixture = (content: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, content);
  return path;
};
async function archive(ledger: string, id: string, lines: number) {
  const filler = Array.from({ length: lines }, (_, i) => `证据行 ${i}`).join("\n");
  const body = fixture(`**现象**：big\n\n${filler}\n\n**验收判据**：works\n`);
  expect((await run(["body", ledger, id, "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, id, "--keep-body"])).code).toBe(0);
}

test("W272 lists the largest archived blocks with lines and bytes, and names --to-archive", async () => {
  const f = fixture(canonical);
  for (let i = 0; i < 4; i++) expect((await run(["new", f, "--title", `extra ${i}`])).code).toBe(0);
  const sizes: Record<string, number> = { "2": 300, "3": 50, "4": 120, "21": 10, "22": 200, "23": 30 };
  for (const [id, lines] of Object.entries(sizes)) await archive(f, id, lines);
  const report = JSON.parse((await run(["check", f, "--json"])).stdout);
  const w272 = report.diagnostics.warnings.find((warning: { code: string }) => warning.code === "W272");
  expect(w272).toBeDefined();
  const message: string = w272.message;
  expect(message).toMatch(/#2 \(\d+ lines, \d+ bytes; .*#22 \(\d+ lines, \d+ bytes; .*#4 /);
  expect(message).toContain("and 1 more");
  expect(message).not.toContain("#21 (");
  expect(message).toContain(archiveWrites ? "2 --to-archive --dry-run" : "cannot write archive files");
  const text = (await run(["check", f])).stdout;
  expect(text).toMatch(/artifacts [1-9]/);
  expect(text).not.toMatch(/other \d/);
});

test("W272 does not suggest moving an archive that holds a forward reference", async () => {
  const path = fixture(canonical);
  await archive(path, "2", 510);
  const withRef = fixture(readFileSync(path, "utf8").replace("证据行 0", "见 #21。"));
  const result = await run(["check", withRef, "--json"]);
  const { diagnostics: { warnings } } = JSON.parse(result.stdout);
  for (const code of ["W250", "W272"]) {
    const message: string = warnings.find((w: { code: string }) => w.code === code).message;
    expect(message).not.toContain("2 --to-archive");
    if (archiveWrites) expect(message).toContain("#21");
  }
});

test.skipIf(!archiveWrites)("a second kept body preserves the same reference after the first moves", async () => {
  const path = fixture(canonical);
  await archive(path, "2", 510);
  await archive(path, "3", 10);
  const both = fixture(readFileSync(path, "utf8").replaceAll("证据行 0", "见本台账 #21。"));
  const before = readFileSync(both);
  const actual = await run(["prune", both, "2", "--to-archive", "--dry-run"]);
  expect(actual.code).toBe(0);
  expect(readFileSync(both)).toEqual(before);
  const checked = await run(["check", both, "--json"]);
  expect(JSON.parse(checked.stdout).diagnostics.warnings.find((w: { code: string }) => w.code === "W272").message).toContain("2 --to-archive --dry-run");
});

test("W272 does not suggest splitting a row with an overlapping member", async () => {
  const path = fixture(canonical);
  await archive(path, "2", 510);
  const overlap = fixture(readFileSync(path, "utf8").replace(/^\| 2 \| 已修 \|/m, "| 2, 7–9 | 已修 |"));
  const result = await run(["check", overlap, "--json"]);
  const message: string = JSON.parse(result.stdout).diagnostics.warnings.find((w: { code: string }) => w.code === "W272").message;
  expect(message).not.toContain("issuemd split FILE 2");
  expect(message).toContain("overlap");
});

const w272 = async (ids: string, splittable: boolean) => {
  const f = fixture(canonical);
  await archive(f, "2", 510);
  const merged = readFileSync(f, "utf8").replace(/^\| 2 \| 已修 \|/m, `| ${ids} | 已修 |`);
  const path = fixture(merged);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const message: string = report.diagnostics.warnings.find((w: { code: string }) => w.code === "W272").message;
  expect(message).toMatch(/#2 .*closed row L\d+.*archive L\d+/);
  expect(message).not.toContain("2 --to-archive");
  if (splittable) {
    expect(message).toContain("2 --dry-run");
    expect((await run(["split", path, "2"])).code).toBe(0);
    expect((await run(["prune", path, "2", "--to-archive", "--dry-run"])).code).toBe(0);
  } else {
    expect(message).not.toContain("issuemd split FILE 2");
    expect(message).toContain("1000");
  }
};
// The splittable row needs the #2 body moved to the archive first; the range row is refused before that.
test.skipIf(!archiveWrites).each([["2, 21", true]] as const)("W272 gives a feasible next step for %s", w272);
test.each([["2, 21–1021", false]] as const)("W272 gives a feasible next step for %s", w272);
