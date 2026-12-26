import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

const fixture = writer(tempDir("issuemd-status-vocabulary-"));
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const begin = "<!-- issuemd:statuses:begin -->";
const end = "<!-- issuemd:statuses:end -->";
const word = "待复测";
const custom = canonical.replace("| 观察 | open |", "| 待复测 | open |\n| 观察 | open |\n| 已废弃 | closed |");

async function command(verb: string, path: string, ...flags: string[]) {
  const result = await run([verb, path, ...flags]);
  expect(result.code, result.stderr || result.stdout).toBe(0);
  return result;
}

async function refusal(verb: string, path: string, code: number, ...flags: string[]) {
  const before = readFileSync(path);
  const result = await run([verb, path, ...flags]);
  expect(result.code, result.stderr || result.stdout).toBe(code);
  expect(readFileSync(path)).toEqual(before);
  return result;
}

test("default check, list and counts keep their established output and guide keeps template bytes", async () => {
  const path = fixture();
  expect((await command("check", path)).stdout).toContain("open 3 (未决 1, 部分解决 1, 观察 1)   closed 17\n");
  expect((await command("counts", path)).stdout).toBe("open 3 (未决 1, 部分解决 1, 观察 1)   closed 17\n");
  expect(JSON.parse((await command("list", path, "--status", "已修", "--json")).stdout).table).toBe("all");
  const empty = fixture(template);
  for (const [verb, flags] of [["sync", ["--guide"]], ["adopt", []]] as const) {
    await command(verb, empty, ...flags);
    expect(readFileSync(empty, "utf8")).toBe(template);
  }
});

test("check, list and counts share the declared classes and order", async () => {
  const path = fixture(custom.replace("| 3 | 部分解决 |", "| 3 | 待复测 |").replace("| 1 | 已修 |", "| 1 | 已废弃 |"));
  await command("check", path);
  expect((await command("counts", path)).stdout).toBe("open 3 (未决 1, 待复测 1, 观察 1)   closed 17\n");
  for (const [status, table, id] of [[word, "open", "3"], ["已废弃", "closed", "1"]]) {
    const result = JSON.parse((await command("list", path, "--status", status!, "--json")).stdout);
    expect(result.table).toBe("all");
    expect(result.issues.map((issue: { id: string; table: string }) => [issue.id, issue.table])).toEqual([[id, table]]);
  }
  const both = (await command("list", path, "--status", "待复测,已废弃", "--json")).stdout;
  expect((await command("list", path, "--status", "待复测,已废弃", "--all", "--json")).stdout).toBe(both);
  expect((await refusal("list", path, 2, "--status", "other")).stderr).toContain("待复测 / 观察 / 已废弃");
});

test("the counts breakdown includes undeclared and misplaced statuses in the open table", async () => {
  const path = fixture(custom.replace("| 2 | 未决 |", "| 2 | 10 |").replace("| 3 | 部分解决 |", "| 3 | 已废弃 |").replace("| 4 | 观察 |", "| 4 | 2 |"));
  const { diagnostics: { errors, warnings } } = JSON.parse((await refusal("check", path, 3, "--json")).stdout);
  expect(errors).toContainEqual(expect.objectContaining({ code: "E112", id: "3", message: "Status 已废弃 belongs in the closed table" }));
  expect(warnings.filter(({ code }: { code: string }) => code === "W220").map(({ id }: { id: string }) => id)).toEqual(["2", "4"]);
  expect((await command("counts", path, "--markdown")).stdout).toBe("- open 3 (10 1, 已废弃 1, 2 1) · closed 17\n");
  expect((await command("list", path, "--status", "10")).stderr).toContain("W220");
});

test("status-sensitive writers accept custom classes and refuse cross-table batches", async () => {
  const path = fixture(custom);
  const filed = await command("new", path, "--title", "新问题", "--status", word);
  expect(filed.stdout).toBe("21\n");
  await command("status", path, "2", "3", word);
  await refusal("status", path, 2, "2", "1", "观察");
  await refusal("new", path, 2, "--title", "另一条问题", "--status", "已废弃");
  await refusal("close", path, 2, "2", "--status", word, "--keep-body");
  await command("close", path, "2", "--status", "已废弃", "--keep-body");
  await command("status", path, "1", "已废弃");
  await command("reopen", path, "2", "--status", word);
  await command("reopen", path, "3", "--status", "观察");
  await command("narrow", path, "3", "--status", word, "--criteria", "含 3 个连续空行的样本导出后仍为 3 行。");
  expect(readFileSync(path, "utf8")).toContain("| 3 | 待复测 | P2 |");
  const batch = await command("close", path, "2", "3", "--status", "已废弃", "--keep-body", "--dry-run");
  expect(batch.stdout.match(/^\+\| [23] \| 已废弃 \|/gm)).toHaveLength(2);
});

test.each([
  ["invalid class", "| 已废弃 | Open |"],
  ["ASCII comma", "| 完成,搁置 | closed |"],
  ["markup", "| **已废弃** | closed |"],
  ["format control", "| 已​废弃 | closed |"],
  ["extra cell", "| 已废弃 | closed | extra |"],
  ["duplicate name", "| 待复测 | closed |"],
  ["built-in class", "| 已修 | open |"],
  ["prose", "These lines belong to the author."],
])("%s prevents partial adoption of a declaration", async (_, invalid) => {
  const path = fixture(custom.replace("| 已废弃 | closed |", invalid));
  expect((await refusal("check", path, 3)).stdout).toContain("状态口径 block must match the canonical status table");
  await refusal("list", path, 2, "--status", word);
  for (const [verb, options] of [
    ["new", ["--title", "新问题"]],
    ["status", ["2", "观察"]],
    ["close", ["2", "--keep-body"]],
    ["reopen", ["1"]],
    ["reopen", ["2", "--status", "观察"]],
    ["narrow", ["2", "--status", "观察", "--criteria", "重启后保持上次宽度。"]],
    ["sync", ["--guide"]],
    ["adopt", []],
  ] as const) {
    expect((await refusal(verb, path, 3, ...options)).stderr).toContain("the status declaration is invalid");
  }
  const unchanged = readFileSync(path);
  await command("reopen", path, "2");
  expect(readFileSync(path)).toEqual(unchanged);
  await command("priority", path, "2", "P0");
});

test.each([
  ["missing built-in", (text: string) => text.replace("| 延后 | closed |\n", "")],
  ["duplicate section", (text: string) => text + "\n## 状态口径\n"],
  ["malformed marker", (text: string) => text.replace(begin, "<!-- issuemd:statuses:begin --> suffix")],
  ["reversed markers", (text: string) => text.replace(begin, end).replace(`${end}\n\n## 索引`, `${begin}\n\n## 索引`)],
  ["fenced markers", (text: string) => text.replace(begin, `\`\`\`md\n${begin}`).replace(end, `${end}\n\`\`\``)],
  ["comment-hidden markers", (text: string) => text.replace(begin, `<!--\n${begin}`)],
  ["raw HTML markers", (text: string) => text.replace(begin, `<pre>\n${begin}`).replace(end, `${end}\n</pre>`)],
])("%s cannot supply an authoritative vocabulary", async (_, malformed) => {
  const path = fixture(malformed(custom));
  await refusal("list", path, 2, "--status", word);
  await refusal("status", path, 3, "2", "观察");
  await refusal("adopt", path, 3);
  await refusal("sync", path, 3, "--guide");
});

test("owned declarations ignore fenced examples and markers in other sections", async () => {
  const example = `\n\`\`\`md\n## 状态口径\n${begin}\n| 外例 | open |\n${end}\n\`\`\`\n\n${begin}\n${end}\n`;
  const path = fixture(custom.replace("## 附录\n", `## 附录\n${example}`));
  await command("check", path);
  await command("status", path, "2", word);
  await refusal("status", path, 2, "2", "外例");
});

test("custom statuses reserve ids in cited tables", async () => {
  const path = fixture(custom + "\n## 外部记录\n\n| ID | 状态 | Owner |\n|---|---|---|\n| 21 | **待复测** | Q |\n");
  expect((await command("new", path, "--title", "新问题")).stdout).toBe("22\n");
});

test("guide normalizes and preserves a custom declaration while adopt carries it through conversion", async () => {
  const path = fixture(custom.replace("| 待复测 | open |", "  |待复测 |open|").replace("|---|---|\n| 未决 | open |", "|:---|---:|\n| 未决 | open |"));
  await command("sync", path, "--guide");
  const normalized = readFileSync(path, "utf8");
  expect(normalized).toContain("| 待复测 | open |\n| 观察 | open |\n| 已废弃 | closed |");
  await command("sync", path, "--guide");
  expect(readFileSync(path, "utf8")).toBe(normalized);

  const legacy = fixture(normalized.replace("| 已废弃 | closed |", "| 观察（2） | closed |\n| 已废弃 | closed |")
    .replace("## 索引", "## 待处理")
    .replace("| 3 | 部分解决 |", "| 3 | **待复测** |")
    .replace("| 1 | 已修 |", "| 1 | 观察（2） |").replace("| 5 | 决定不改 |", "| 5 | 旧状态 |"));
  await command("adopt", legacy);
  const converted = readFileSync(legacy, "utf8");
  expect(converted).toContain("| 待复测 | open |\n| 观察 | open |\n| 观察（2） | closed |\n| 已废弃 | closed |");
  expect(converted).toContain("| 1 | 观察（2） | P3 |");
  expect(converted).toContain("| 3 | 待复测 | P2 |");
  // An unknown word in the closed table is kept as a closed word of this ledger (first-run spec §1).
  expect(converted).toContain("| 未分类 | closed |\n| 旧状态 | closed |");
  expect(converted).toMatch(/\| 5 \| 旧状态 \|/);
  await command("adopt", legacy);
  expect(readFileSync(legacy, "utf8")).toBe(converted);
});

test("adopt reads the longest exact declared status before a verdict delimiter", async () => {
  const source = custom.replace("| 已废弃 | closed |", "| 观察:移交 | closed |\n| 已废弃 | closed |")
    .replace("| # | 状态 | P | 摘要 | 判据 |", "| # | 裁决 | P | 摘要 | 分类 |")
    .replace("| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |", "| 1 | 观察:移交：保留关闭理由 | P3 | 登录页闪烁 | |")
    .replace("| 5 | 决定不改 |", "| 5 | 决定不改： |")
    .replace("| 7–20 | 撤回 |", "| 7–20 | 撤回： |")
    .replace("| 6 | 并入 |", "| 6 | 并入： |");
  const path = fixture(source);
  await command("adopt", path);
  expect(readFileSync(path, "utf8")).toContain("| 1 | 观察:移交 | P3 | 登录页闪烁 | 保留关闭理由 |");
});

// Heading model (2026-12-19): only a code fence quotes a heading. A heading
// that raw HTML hides from rendering is structure to issuemd and text to the
// reader, so adopt refuses rather than pick one reading; a fenced one converts.
test("adopt refuses a heading hidden in raw HTML around the declaration, and converts a fenced one", async () => {
  const example = "<pre>\n## Hidden sample\nopaque source text\n</pre>";
  const path = fixture(custom.replace(begin, `${example}\n\n${begin}`).replace("## 索引", "## 待处理"));
  const refused = await refusal("adopt", path, 3);
  expect(refused.stderr).toContain('hides L');
  expect(refused.stderr).toContain('"## Hidden sample"');
  expect(refused.stderr).toContain("code fence");
  const fenced = "```md\n## Hidden sample\nopaque source text\n```";
  const quoted = fixture(custom.replace(begin, `${fenced}\n\n${begin}`).replace("## 索引", "## 待处理"));
  await command("adopt", quoted);
  const adopted = readFileSync(quoted, "utf8");
  expect(adopted).toContain(`${fenced}\n\n${begin}`);
  expect(adopted.match(/opaque source text/g)).toHaveLength(1);
});

test("registration cannot reinterpret a named ID header and release its cited ID", async () => {
  const path = fixture(canonical + "\n## 外部记录\n\n| 1 | ID | 状态 | Owner |\n|---|---|---|---|\n| project | 99 | 未决 | Q |\n");
  const newIssue = ["--title", "新问题", "--id", "99"];
  await refusal("new", path, 2, ...newIssue);
  const add = ["--statuses", "--add", "ID", "--class", "open"];
  const preview = await command("sync", path, ...add, "--dry-run", "--json");
  const token = /--if-unchanged (\S+)$/.exec(JSON.parse(preview.stdout).nextCommand)?.[1];
  expect(token).toBeDefined();
  await command("sync", path, ...add, "--if-unchanged", token!);
  await refusal("new", path, 2, ...newIssue);
});

test("adopt preserves a marker-shaped example under an annotated heading without registering its rows", async () => {
  const example = `## 状态口径（2）\n\n${begin}\n| 状态 | 分类 |\n|---|---|\n| 示例状态 | open |\n${end}\n\n`;
  const path = fixture(canonical.replace(/## 状态口径[\s\S]*?(?=## 索引)/, example));
  await command("adopt", path);
  const adopted = readFileSync(path, "utf8");
  expect(adopted).toContain(`| 示例状态 | open |\n${end}`);
  expect(adopted.indexOf("| 示例状态 | open |")).toBeGreaterThan(adopted.indexOf("## 附录"));
  await refusal("status", path, 2, "2", "示例状态");
});

test("a custom status with internal spaces and punctuation stays exact", async () => {
  const name = "待复测  - 第二轮（候选）";
  const path = fixture(custom.replace(word, name));
  await command("status", path, "2", name);
  expect((await command("list", path, "--status", name)).stdout).toContain(name);
  expect((await command("counts", path, "--markdown")).stdout).toContain(name);
  await refusal("status", path, 2, "2", "待复测  - 第二轮(候选)");
});

test("legacy ledgers without a declaration still write with defaults", async () => {
  for (const old of [canonical.replace(/## 状态口径[\s\S]*?(?=## 索引)/, ""), canonical.replace(new RegExp(`${begin}[\\s\\S]*?${end}`), "旧口径说明")]) {
    const path = fixture(old);
    await refusal("sync", path, 3, "--guide");
    await command("status", path, "2", "观察");
    expect(readFileSync(path, "utf8")).toBe(old.replace("| 2 | 未决 |", "| 2 | 观察 |"));
  }
});

test("missing core sections keep E120 ahead of declaration problems", async () => {
  const path = fixture(`# Legacy\n\n## 状态口径\n\n${begin}\n`);
  const result = await refusal("check", path, 3, "--json");
  expect(JSON.parse(result.stdout).diagnostics.errors.map(({ code }: { code: string }) => code)).toEqual(["E120"]);
  await refusal("new", path, 3, "--title", "x", "--status", "unknown");
});

test("reviewed status addition changes only one line and keeps BOM and CRLF", async () => {
  const source = "﻿" + template.replaceAll("\n", "\r\n");
  const path = fixture(source);
  const args = ["--statuses", "--add", word, "--class", "open"];
  const preview = await command("sync", path, ...args, "--dry-run", "--json");
  expect(readFileSync(path, "utf8")).toBe(source);
  const next = JSON.parse(preview.stdout).nextCommand as string;
  const token = /--if-unchanged ([\da-f]+-[\da-f]+)$/.exec(next)?.[1];
  expect(token).toBeDefined();
  expect(next).toContain("--statuses --add '待复测' --class open");
  await command("sync", path, ...args, "--if-unchanged", token!);
  const after = source.replace(end, `| 待复测 | open |\r\n${end}`);
  expect(readFileSync(path, "utf8")).toBe(after);
  await command("check", path);
  expect((await command("sync", path, ...args, "--dry-run")).stdout).toContain("(no changes)");
  expect(readFileSync(path, "utf8")).toBe(after);
  await command("new", path, "--title", "复测测试", "--status", word);
  expect((await command("list", path, "--status", word)).stdout).toContain("复测测试");
});

test("registration refuses unsafe names, row/class conflicts, missing blocks and stale reviews without a write", async () => {
  const args = ["--statuses", "--add", word, "--class", "open"];
  const absent = fixture(canonical.replace(/## 状态口径[\s\S]*?(?=## 索引)/, ""));
  await refusal("sync", absent, 3, ...args, "--dry-run");
  const existing = fixture(custom);
  await refusal("sync", existing, 2, ...args.slice(0, -1), "closed", "--dry-run");
  const wrongTable = fixture(canonical.replace("| 1 | 已修 |", "| 1 | 待复测 |"));
  await refusal("sync", wrongTable, 3, ...args, "--dry-run");
  const path = fixture();
  for (const name of ["甲,乙", "**假**", "甲\n乙", "甲\\|乙"]) {
    await refusal("sync", path, 2, "--statuses", "--add", name, "--class", "open", "--dry-run");
  }
  await refusal("sync", path, 2, ...args);
  const preview = await command("sync", path, ...args, "--dry-run", "--json");
  const token = /--if-unchanged (\S+)$/.exec(JSON.parse(preview.stdout).nextCommand)?.[1];
  expect(token).toBeDefined();
  await refusal("sync", path, 4, ...args.slice(0, -1), "closed", "--if-unchanged", token!);
  writeFileSync(path, canonical.replace("| 2 | 未决 |", "| 2 | 待复测 |"));
  await refusal("sync", path, 4, ...args, "--if-unchanged", token!);
  const current = await command("sync", path, ...args, "--dry-run", "--json");
  const currentToken = /--if-unchanged (\S+)$/.exec(JSON.parse(current.stdout).nextCommand)?.[1];
  await command("sync", path, ...args, "--if-unchanged", currentToken!);
  await command("check", path, "--strict");
});
