/**
 * Round 11 §4–§5 (#425, #427): an English ledger's diagnostics, receipts and
 * show output name its sections and labels in English; a Chinese ledger's
 * keep their bytes (the golden corpus pins those).
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, makeFixture, tempDir } from "../kit.js";

const HAN = /[\u3400-\u9fff]/u;

async function ok(...argv: string[]) {
  const out = await run(argv);
  expect(out.code, `${argv.join(" ")}\n${out.stderr}`).toBe(0);
  expect(HAN.test(out.stdout + out.stderr), `${argv.join(" ")}\n${out.stdout}${out.stderr}`).toBe(false);
  return out;
}

test("close --keep-body's receipt and the W250 that follows name the Appendix", async () => {
  const dir = tempDir("issuemd-english-messages-");
  const path = join(dir, "l.md");
  await ok("new", path, "--title", "Slow list", "--criteria", "Fast", "--create");
  const closed = await ok("close", path, "1", "--keep-body", "--json");
  expect(JSON.stringify(JSON.parse(closed.stdout).warnings ?? [])).toContain("Appendix");
  const check = await run(["check", path, "--json"]);
  const w250 = JSON.parse(check.stdout).diagnostics.warnings.find(({ code }: { code: string }) => code === "W250");
  expect(w250.message).toContain("kept in Appendix");
});

test("check names an English ledger's sections in English (W266, W286, E110, E123)", async () => {
  const dir = tempDir("issuemd-english-messages-");
  const path = join(dir, "l.md");
  await ok("new", path, "--title", "Slow list", "--criteria", "Fast", "--create");
  let text = readFileSync(path, "utf8");
  text = text.replace("## Appendix", "### Sub\n\ntext\n\n## Appendix\n\n### Issue 2: stray\n\n\n\n\nend");
  writeFileSync(path, `${text}\n## Appendix\n`);
  const out = await run(["check", path]);
  expect(out.stdout).toContain("Only Issue headings are allowed in Details");
  expect(out.stdout).toContain("Issue headings belong in Details");
  expect(out.stdout).toContain("Duplicate ## Appendix heading");
  expect(HAN.test(out.stdout + out.stderr), out.stdout).toBe(false);
  const fresh = join(dir, "blank.md");
  await ok("new", fresh, "--title", "Slow list", "--criteria", "Fast", "--create");
  writeFileSync(fresh, `${readFileSync(fresh, "utf8")}\nnote\n\n\n\nmore\n`);
  const blank = await run(["check", fresh]);
  expect(blank.stdout).toContain("in ## Appendix; collapse it");
});

test.skipIf(!archiveWrites)("show --label reads a closed issue's criteria from the table in either spelling (#427)", async () => {
  const dir = tempDir("issuemd-english-messages-");
  const path = join(dir, "l.md");
  await ok("new", path, "--title", "Slow list", "--create");
  const body = makeFixture(dir, "b.md", "**Symptom**: slow\n\n**Acceptance criteria**: Body criteria\n");
  await ok("body", path, "1", "--body-file", body);
  await ok("close", path, "1", "--criteria", "Table criteria");
  for (const label of ["Acceptance criteria", "Criteria", "验收判据", "判据"]) {
    const shown = await run(["show", path, "1", "--label", label]);
    expect(shown.code, label).toBe(0);
    expect(shown.stdout, label).toBe("**Acceptance criteria**:\nTable criteria");
    expect(shown.stderr, label).not.toContain("reading the archived body");
    const json = JSON.parse((await run(["show", path, "1", "--label", label, "--json"])).stdout);
    expect(json.paragraph, label).toBe("Table criteria");
  }
  const archived = await run(["show", path, "1", "--label", "Acceptance criteria", "--archived"]);
  expect(archived.stdout).toContain("Body criteria");
  await ok("new", path, "--title", "Skeleton");
  await ok("close", path, "2", "--criteria", "Skeleton criterion");
  expect((await run(["show", path, "2", "--label", "Criteria"])).stdout).toBe("**Acceptance criteria**:\nSkeleton criterion");
});
