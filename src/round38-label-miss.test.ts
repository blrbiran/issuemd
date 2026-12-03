import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 38 #199: a label miss with a did-you-mean suggestion prints at most
// three stderr lines (the error with the suggestion, the one-line semantics
// hint where there is one, and the `show FILE ID --json` pointer). Only a miss
// with no near candidate lists the labels, one per line (#192).

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-label-miss-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, canonical); return p; };
const note = () => { const p = join(dir, `n-${++seq}.txt`); writeFileSync(p, "补充正文。\n"); return p; };
const lines = (stderr: string) => stderr.trimEnd().split("\n");

test("#199 --before with a suggestion: three lines, no candidate list", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--append", "--before", "验收标准", "--body-file", note()]);
  expect(result.code).toBe(2);
  const out = lines(result.stderr);
  expect(out.length).toBeLessThanOrEqual(3);
  expect(out[0]).toContain("did you mean **验收判据**");
  expect(result.stderr).toContain("--before LABEL inserts the new text just before that label");
  expect(result.stderr).toMatch(/issuemd show .* 2 --json/);
  expect(result.stderr).not.toContain("available (");
  expect(result.stderr).not.toContain("  **现象**");
});

test("#199 --drop-block with a suggestion: at most three lines", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--drop-block", "根音", "--dry-run"]);
  expect(result.code).not.toBe(0);
  const out = lines(result.stderr);
  expect(out.length).toBeLessThanOrEqual(3);
  expect(result.stderr).toContain("did you mean **根因**");
  expect(result.stderr).toMatch(/issuemd show .* 2 --json/);
  expect(result.stderr).not.toContain("  **现象**");
});

test("#199 --move-evidence with a suggestion: at most three lines", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--move-evidence", "根音"]);
  expect(result.code).not.toBe(0);
  const out = lines(result.stderr);
  expect(out.length).toBeLessThanOrEqual(3);
  expect(result.stderr).toContain("did you mean **根因**");
  expect(result.stderr).toMatch(/issuemd show .* 2 --json/);
  expect(result.stderr).not.toContain("  **现象**");
});

test("#199 show --label with a suggestion: at most three lines, JSON keeps candidates", async () => {
  const path = fixture();
  const result = await run(["show", path, "2", "--label", "根音"]);
  expect(result.code).toBe(1);
  expect(lines(result.stderr).length).toBeLessThanOrEqual(3);
  expect(result.stderr).toContain("did you mean **根因**");
  expect(result.stderr).toMatch(/issuemd show .* 2 --json/);
  expect(result.stderr).not.toContain("labels in #2");
  const json = JSON.parse((await run(["show", path, "2", "--label", "根音", "--json"])).stdout);
  expect(json.candidates).toContain("现象");
  expect(json.suggestion).toBe("根因");
});

test("#199 no suggestion: the candidates are still listed one per line", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--append", "--before", "不存在的标签", "--body-file", note()]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("  **现象** (L56)\n");
  expect(result.stderr).toContain("  **根因** (L57)\n");
  const shown = await run(["show", path, "2", "--label", "不存在的标签"]);
  expect(shown.stderr).toContain("labels in #2:\n  **现象**\n");
});

test("#199 a two-character miss suggests only a one-edit neighbour", async () => {
  // 缘由 vs 根因/现象 is two edits on a two-character name: not a near miss, so
  // the list is shown instead of a misleading did-you-mean.
  const path = fixture();
  const result = await run(["body", path, "3", "--append", "--before", "缘由", "--body-file", note()]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("did you mean");
  expect(result.stderr).toContain("  **根因** (L64)\n");
});

test("round 38 review: the --json pointer shell-quotes a path with a space and is never wrapped in quotes", async () => {
  const path = join(dir, `with space ${++seq}.md`);
  writeFileSync(path, canonical);
  const quoted = `'${path}'`;
  const shown = await run(["show", path, "2", "--label", "根音"]);
  expect(shown.stderr).toContain(`issuemd show ${quoted} 2 --json`);
  expect(shown.stderr).not.toContain("'issuemd show");
  const before = await run(["body", path, "2", "--append", "--before", "验收标准", "--body-file", note()]);
  expect(before.stderr).toContain(`issuemd show ${quoted} 2 --json`);
  expect(before.stderr).not.toContain("'issuemd show");
  const many = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"].map((label) => `**${label}**：x`).join("\n\n");
  const crowded = join(dir, `with space ${++seq}.md`);
  writeFileSync(crowded, canonical.replace(/(### Issue 2: [^\n]*\n)[\s\S]*?(?=\n### Issue 3:)/, (_m, head) => `${head}\n${many}\n`));
  const overflow = await run(["body", crowded, "2", "--append", "--before", "不存在", "--body-file", note()]);
  expect(overflow.stderr).toContain(`issuemd show '${crowded}' 2 --json`);
  expect(overflow.stderr).not.toContain("'issuemd show");
});
