/**
 * Round thirteen: the dogfooding entries #61–#73 (2026-11-25).
 *
 * Each describe names the ledger issue it pins down.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

const TEMPLATE = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const CANONICAL = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const dir = tempDir("issuemd-round13-");

let counter = 0;
function file(content = TEMPLATE, ext = "md"): string {
  const path = join(dir, `f-${counter++}.${ext}`);
  writeFileSync(path, content);
  return path;
}
const text = (path: string) => readFileSync(path, "utf8");

/** TEMPLATE + one open row and body for that row. */
function one(title = "甲", bodyText = "**现象**：x\n\n**验收判据**：甲\n"): string {
  return TEMPLATE
    .replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
      `| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | ${title} |\n`)
    .replace("## 正文\n", `## 正文\n\n### Issue 1: ${title}\n\n${bodyText}`);
}

describe("#63 read views say when check fails", () => {

  test("E102: show says the body is missing instead of only printing (no body block)", async () => {
    const path = file(TEMPLATE.replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
      "| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 4 | 未决 | P2 | 无正文 |\n"));
    expect((await run(["check", path])).code).toBe(3);
    const shown = await run(["show", path, "4", "--json"]);
    const doc = JSON.parse(shown.stdout);
    expect(doc.diagnostics.errors.some((error: { code: string; id?: string }) => error.code === "E102" && error.id === "4")).toBe(true);
  });

});

describe("#69 show marks a body that belongs to a sibling id", () => {

});

describe("#61 a label line inside a fence is an example, not criteria", () => {
  test("an empty criteria label followed by a fenced label line stays empty", async () => {
    const path = file(one("甲", "**现象**：x\n\n**验收判据**：\n\n```text\n**验收判据**：示例\n```\n"));
    const json = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    // Open rows now say "no criteria" explicitly (dogfood #182).
    expect(json.criteria).toBe("");
    expect(json.criteriaItems).toEqual([]);
    const closed = await run(["close", path, "1", "--criteria-from-body", "--drop-body"]);
    expect(closed.code).toBe(2);
    expect(closed.stderr).toContain("验收判据");
  });

  test("a real criteria line is not polluted by a fenced example label", async () => {
    const path = file(one("甲", "**现象**：x\n\n**验收判据**：真判据。\n\n```text\n**验收判据**：示例\n```\n"));
    const json = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(json.criteria).toBe("真判据。");
  });

  test("ordinary fenced content still counts as criteria", async () => {
    const path = file(one("甲", "**现象**：x\n\n**验收判据**：\n\n```text\nnpm test\n```\n"));
    const json = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(json.criteria).toBe("npm test");
  });
});

describe("#65 duplicate detection ignores whitespace inside the summary", () => {
  test("a middle space no longer bypasses the refusal, and W212 sees it too", async () => {
    const path = file(CANONICAL);
    const first = await run(["new", path, "--title", "侧栏宽度 不可调"]);
    expect(first.code).toBe(2);
    expect(first.stderr).toContain("#2");
    const allowed = await run(["new", path, "--title", "侧栏宽度 不可调", "--allow-duplicate-title"]);
    expect(allowed.code).toBe(0);
    expect((await run(["check", path])).stdout).toContain("W212");
  });

  test("full-width and half-width spaces both count as whitespace", async () => {
    const path = file(one("甲乙"));
    for (const variant of ["甲 乙", "甲　乙", "甲乙"]) {
      const result = await run(["new", path, "--title", variant]);
      expect(result.code).toBe(2);
    }
  });

  test("an English title with and without a space is also one summary", async () => {
    const path = file(one("Fix CSV export"));
    expect((await run(["new", path, "--title", "FixCSV export"])).code).toBe(2);
  });
});

describe("#66 a write that changes nothing says so on stdout", () => {
  test("status / priority / rename report (no changes) with exit 0", async () => {
    const path = file(CANONICAL);
    for (const args of [["status", path, "2", "未决"], ["priority", path, "2", "P1"], ["rename", path, "2", "侧栏宽度不可调"]]) {
      const result = await run(args);
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("(no changes)\n");
    }
  });

  test("--dry-run and the real run agree on (no changes)", async () => {
    const path = file(CANONICAL);
    const before = text(path);
    const dry = await run(["rename", path, "2", "侧栏宽度不可调", "--dry-run"]);
    expect(dry.stdout).toBe("(no changes)\n");
    expect(text(path)).toBe(before);
  });

});

describe("#57 adopt does not claim there is nothing left to look at", () => {
  test("a width-2 cited table is named as retained, not as 'nothing to convert'", async () => {
    const path = file(TEMPLATE
      .replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", "| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | 甲 |\n")
      .replace("## 正文\n", "## 正文\n\n### Issue 1: 甲\n\n**现象**：x\n\n**验收判据**：甲\n")
      + "\n## 变更记录\n\n| # | 说明 |\n|---|---|\n| 7 | 某次改动 |\n");
    const dry = await run(["adopt", path, "--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain("W225");
    expect(dry.stdout).toContain("not migrated");
  });

});

describe("#72 adopt reports a renamed foreign heading and keeps 附录 structure", () => {

  test("an untouched foreign section still says 原样移入附录", async () => {
    // Old layout, so adopt really converts the file.
    const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 未决 | 甲 |\n\n## 正文\n\n### Issue 1: 甲\n\nx\n\n## 复核记录\n\n本轮结论：通过。\n");
    const dry = await run(["adopt", path, "--dry-run"]);
    expect(dry.stdout).toContain("moved to the appendix as is");
    expect(dry.stdout).not.toContain("without its (N) count");
  });
});

describe("#73 adopt does not hide a real drift behind a stripped count", () => {

});

describe("#62 open issues without a non-empty 验收判据 warn", () => {
  test("new without --body-file leaves a skeleton that check and --strict report", async () => {
    const path = file(TEMPLATE);
    expect((await run(["new", path, "--title", "空条目"])).code).toBe(0);
    const check = await run(["check", path]);
    expect(check.stdout).toContain("W261");
    expect((await run(["check", path, "--strict"])).code).toBe(3);
  });

  test("deleting the criteria from an open body warns; restoring it clears the warning", async () => {
    const path = file(one("甲", "**现象**：x\n\n**验收判据**：甲\n"));
    expect((await run(["check", path])).stdout).not.toContain("W261");
    const without = file(text(path).replace("\n**验收判据**：甲\n", "\n"));
    expect((await run(["check", without])).stdout).toContain("W261");
  });

});

describe("#64/#70 split does not invent bodies, and parses once", () => {
  test("splitting a row whose ids have no bodies leaves E102, and names them", async () => {
    const path = file(TEMPLATE.replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
      "| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 5, 6 | 未决 | P2 | 两号共一行 |\n"));
    expect((await run(["check", path])).code).toBe(3);
    const split = await run(["split", path, "5"]);
    expect(split.code).toBe(0);
    expect(split.stderr).toContain("#5");
    expect(split.stderr).toContain("#6");
    expect(text(path)).toContain("| 5 | 未决 | P2 | 两号共一行 |");
    expect(text(path)).toContain("| 6 | 未决 | P2 | 两号共一行 |");
    expect(text(path)).not.toContain("### Issue 5:");
    expect(text(path)).not.toContain("### Issue 6:");
    const after = await run(["check", path]);
    expect(after.code).toBe(3);
    expect(after.stdout).toContain("E102");
  });

  test("a sibling with a body is not copied onto the id that lacks one", async () => {
    const path = file(TEMPLATE
      .replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
        "| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 30, 31 | 未决 | P2 | 合并行 |\n")
      .replace("## 正文\n", "## 正文\n\n### Issue 30: 合并行\n\n**现象**：三十的现象\n\n**验收判据**：三十的判据\n"));
    expect((await run(["split", path, "30"])).code).toBe(0);
    expect(text(path)).toContain("### Issue 30: 合并行");
    expect(text(path)).not.toContain("### Issue 31:");
    const shown = await run(["show", path, "31"]);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain("(no body block)");
  });

  test("an open range with no bodies still splits, exposing E102 per id", async () => {
    const path = file(TEMPLATE.replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
      "| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1–4 | 未决 | P2 | 大区间 |\n"));
    const split = await run(["split", path, "1"]);
    expect(split.code).toBe(0);
    expect((await run(["check", path])).stdout).toContain("E102 x4");
  });

  test("closed ranges still split cleanly and stay 0 errors", async () => {
    const path = file(CANONICAL);
    expect((await run(["split", path, "8"])).code).toBe(0);
    for (const id of ["7", "8", "9", "20"]) expect(text(path)).toContain(`| ${id} | 撤回 |`);
    expect((await run(["check", path])).code).toBe(0);
  });

  test("splitting 500 open ids on a 12k-line ledger stays near check time", async () => {
    const filler = Array.from({ length: 12000 }, (_, index) => `填充 ${index}`).join("\n");
    const path = file(TEMPLATE.replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
      "| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1–500 | 未决 | P2 | 大区间 |\n") + "\n" + filler + "\n");
    const checkStart = performance.now();
    expect((await run(["check", path])).code).toBe(3);
    const checkMs = performance.now() - checkStart;
    const splitStart = performance.now();
    expect((await run(["split", path, "1"])).code).toBe(0);
    const splitMs = performance.now() - splitStart;
    // Generous: the old per-id re-parse took ~30x check on this shape.
    expect(splitMs).toBeLessThan(Math.max(1500, checkMs * 8));
  });
});

describe("#67 list --json --with-body", () => {
  test("one call carries labels and criteria for every issue", async () => {
    const path = file(CANONICAL);
    const result = await run(["list", path, "--json", "--with-body", "--fields", "all"]);
    expect(result.code).toBe(0);
    const doc = JSON.parse(result.stdout);
    const two = doc.issues.find((issue: { id: string }) => issue.id === "2");
    expect(two.labels["现象"]).toContain("侧栏固定");
    expect(two.criteria).toBe("重启后保持上次宽度。");
    expect(two.criteriaSource).toBe("body");
    // Same labels as `show --json`, and one snapshot for the batch.
    const shown = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
    expect(two.labels).toEqual(shown.labels);
    expect(doc.snapshot).toBe(shown.snapshot);
  });

  test("without the flag the field set is unchanged", async () => {
    const doc = JSON.parse((await run(["list", file(CANONICAL), "--json"])).stdout);
    expect(Object.keys(doc.issues[0]).sort()).toEqual(["count", "id", "ids", "priority", "status", "summary"]);
  });

  test("--with-body needs --json", async () => {
    const result = await run(["list", file(CANONICAL), "--with-body"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--json");
  });
});

describe("#71 a multi-id id cell points at the row, not just 'not an id'", () => {

});

describe("review 13", () => {

  test("rename coordinates in the report are labelled as source lines", async () => {
    const source = one() + "\n## 复核记录\n\n### 第三轮复核（3）\n\n本轮结论：通过。\n";
    const path = file(source);
    const sourceLine = source.split("\n").findIndex((line) => line.includes("第三轮复核（3）")) + 1;
    const dry = await run(["adopt", path, "--dry-run"]);
    expect(dry.stdout).toContain(`source L${sourceLine} '第三轮复核（3）'`);
  });

  test("a fenced Gherkin step is ordinary criteria content", async () => {
    const path = file(one("甲", "**现象**：x\n\n**验收判据**：\n\n```gherkin\n**Given** a ledger\n**When** I run check\n**Then** exit 0\n```\n"));
    const json = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(json.criteria).toContain("**Given** a ledger");
    expect((await run(["close", path, "1", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  });

  test("a label example in a fence indented under a list item stays out of criteria", async () => {
    const path = file(one("甲", "**现象**：x\n\n**验收判据**：\n- 运行下面的例子：\n    ```markdown\n    **验收判据**：清单里的示例\n    ```\n"));
    const json = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(json.criteria).not.toContain("清单里的示例");
    expect(json.criteria).toContain("运行下面的例子");
  });

  test("list --with-body stays linear on a few hundred issues", async () => {
    const rows: string[] = [];
    const bodies: string[] = [];
    for (let id = 1; id <= 300; id++) {
      rows.push(`| ${id} | 未决 | P2 | 条目 ${id} |`);
      bodies.push(`### Issue ${id}: 条目 ${id}\n\n**现象**：现象 ${id}\n\n**验收判据**：判据 ${id}\n`);
    }
    const path = file(TEMPLATE
      .replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", `| # | 状态 | P | 摘要 |\n|---|---|---|---|\n${rows.join("\n")}\n`)
      .replace("## 正文\n", `## 正文\n\n${bodies.join("\n")}`));
    const started = performance.now();
    const result = await run(["list", path, "--json", "--with-body", "--fields", "all"]);
    const elapsed = performance.now() - started;
    expect(result.code).toBe(0);
    const doc = JSON.parse(result.stdout);
    expect(doc.issues).toHaveLength(300);
    expect(doc.issues[299].criteria).toBe("判据 300");
    expect(elapsed).toBeLessThan(2000);
  });

  test("an unreadable row is detailed once, and check's error count is still named", async () => {
    const path = file(one() + "\n## 待处理\n\n| 7 | 未决 | 甲 |\n|---|---|---|\n");
    const listed = await run(["list", path]);
    // The row itself is described once (unreadableNote), not repeated per
    // error; the check summary line is never suppressed (round 14).
    expect(listed.stderr.split("could not be read").length - 1).toBe(1);
    expect(listed.stderr).toContain("note: 'issuemd check' reports 1 error(s)");
  });

});
