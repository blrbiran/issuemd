import { expect, spyOn, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import * as ledger from "./ledger.js";
import { checkParsedLedger } from "./ledger-check.js";
import { canonical, tempDir } from "../tests/kit.js";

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

test("an indented code example does not hide subsequent body labels", async () => {
  const file = join(dir, "indent.md");
  writeFileSync(file, canonical.replace("**根因**", "\t```\n\tnpm test\n\n**根因**"));
  const show = await run(["show", file, "2", "--json"]);
  const issue = JSON.parse(show.stdout);
  expect(Object.keys(issue.labels)).toEqual(["现象", "根因", "期望", "验收判据"]);
  expect(issue.criteria).toBe("重启后保持上次宽度。");
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  expect((await run(["close", file, "2", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(0);
});

test("an exact criteria label takes precedence over a descriptive label", async () => {
  const file = join(dir, "exact.md");
  writeFileSync(file, canonical.replace("**验收判据**", "**追加判据**：留作建议\n**验收判据**"));
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  const close = await run(["close", file, "2", "--drop-body"]);
  expect(close.code).toBe(0);
  const issue = JSON.parse((await run(["show", file, "2", "--json"])).stdout);
  expect(issue.criteria).toBe("重启后保持上次宽度。");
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

