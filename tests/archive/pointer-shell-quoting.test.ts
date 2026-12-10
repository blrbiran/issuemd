import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

// Round 38 #199: a label miss with a did-you-mean suggestion prints at most
// three stderr lines (the error with the suggestion, the one-line semantics
// hint where there is one, and the `show FILE ID --json` pointer). Only a miss
// with no near candidate lists the labels, one per line (#192).

const dir = tempDir("issuemd-r38-label-miss-");
let seq = 0;
const note = () => { const p = join(dir, `n-${++seq}.txt`); writeFileSync(p, "补充正文。\n"); return p; };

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
