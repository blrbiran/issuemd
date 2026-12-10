import { expect, spyOn, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import * as ledger from "../../src/ledger.js";
import { checkParsedLedger } from "../../src/ledger-check.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-round15-");

test("validation reports cannot mutate parse diagnostics on a shared snapshot", () => {
  const parsed = ledger.parseLedger("# Missing ledger sections\n");
  const report = checkParsedLedger(parsed, "broken.md");
  expect(report.errors[0]?.code).toBe("E120");
  report.errors[0]!.code = "E106";
  expect(parsed.errors[0]?.code).toBe("E120");
  expect(checkParsedLedger(parsed, "broken.md").errors[0]?.code).toBe("E120");
});

test.each(["list", "counts", "show"])("%s derives its diagnostics from one parse", async (command) => {
  const file = join(dir, `${command}.md`);
  writeFileSync(file, canonical.replace("### Issue 2: 侧栏宽度不可调", "### Issue 2: 摘要不一致"));
  const parse = spyOn(ledger, "parseLedger");
  try {
    const result = await run([command, file, ...(command === "show" ? ["2"] : []), "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).diagnostics.errors).toEqual([expect.objectContaining({ code: "E106", id: "2" })]);
    expect(parse).toHaveBeenCalledTimes(1);
  } finally {
    parse.mockRestore();
  }
});

test.each([["路线图", "ID"], ["变更记录", "#"]])("%s reserves only rows with ledger statuses", async (section, idHeader) => {
  const file = join(dir, `cited-${section}.md`);
  const source = `${canonical.trimEnd()}\n\n## ${section}\n\n| ${idHeader} | 状态 | 说明 |\n|---|---|---|\n` +
    "| 21 | 未决 | 预留 |\n| 22 | 进行中 | 路线图自己的编号 |\n| 2 | 已修 | 引用已有条目 |\n";
  writeFileSync(file, source);
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  const listed = JSON.parse((await run(["list", file, "--json"])).stdout);
  expect(listed.citedRows?.map(({ ids }: { ids: string[] }) => ids)).toEqual([["21"], ["2"]]);
  const explicit = await run(["new", file, "--id", "21", "--title", "撞号"]);
  expect(explicit.code).toBe(2);
  expect(explicit.stderr).toContain("reserved");
  expect(explicit.stderr).toContain(section);
  expect(readFileSync(file, "utf8")).toBe(source);
  const next = await run(["new", file, "--title", "下一个号"]);
  expect(next.code).toBe(0);
  expect(next.stdout.trim()).toBe("22");
  expect((await run(["show", file, "2", "--json"])).code).toBe(0);
});

