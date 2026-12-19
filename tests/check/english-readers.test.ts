/**
 * Round 11 phase 1 (spec 2026-12-20-ledger-language-design §2, review I5):
 * readers of generated text accept both spellings, so an English ledger's
 * close notes, criteria records, kept bodies and review labels are read the
 * way a Chinese ledger's are.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { MANAGED_APPENDIX_H3 } from "../../src/section-claims.js";
import { EXPLICIT_REVIEW_LABEL, REVIEW_FAMILY_LABEL } from "../../src/vocabulary.js";
import { makeFixture, tempDir } from "../kit.js";

test("managed appendix H3 headings are recognized in either spelling", () => {
  for (const title of ["关闭复核记录 #1（2026-12-20）", "Close review #1 (2026-12-20)", "关闭判据记录 #2", "Closing criteria record #2",
    "#3 Slow list（已关闭，正文保留）", "#3 Slow list (closed, body kept)"]) {
    expect(MANAGED_APPENDIX_H3.test(title), title).toBe(true);
  }
  expect(MANAGED_APPENDIX_H3.test("Close reviewers")).toBe(false);
});

test("dated and qualified review labels are a review family in either spelling", () => {
  expect(REVIEW_FAMILY_LABEL.exec("复测记录（2026-12-20） 2")?.[1]).toBe("复测记录（2026-12-20）");
  expect(REVIEW_FAMILY_LABEL.exec("Retest (2026-12-20) 2")?.[1]).toBe("Retest (2026-12-20)");
  for (const label of ["复核", "复核记录（v2）", "复跑(CLI)", "Review", "Review (CLI pairing)", "Retest 2"]) expect(EXPLICIT_REVIEW_LABEL.test(label), label).toBe(true);
  for (const label of ["复核 (v2)", "Reviewer", "Review(x)"]) expect(EXPLICIT_REVIEW_LABEL.test(label), label).toBe(false);
});

test("an English criteria label that does not read as a label is named in English", async () => {
  const dir = tempDir("issuemd-english-readers-");
  const path = join(dir, "l.md");
  expect((await run(["new", path, "--title", "Two", "--create"])).code).toBe(0);
  const body = makeFixture(dir, "b.md", "**Acceptance criteria**(global) text\n");
  expect((await run(["body", path, "1", "--body-file", body])).code).toBe(0);
  const out = await run(["check", path]);
  expect(out.stdout).toContain("write **Acceptance criteria**: and put the text after the colon");
});
