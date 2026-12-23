import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { parseArchive, payloadSha } from "../../src/archive-file.js";
import { closeNotePointerLine } from "../../src/record-pointer.js";
import { __setTestHook } from "../../src/io.js";
import { parseLedger } from "../../src/ledger.js";
import { findLedgerText } from "../../src/ledger-search.js";
import { canonical, tempDir, skipOnWin32 } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { ARCHIVE_HEADER, closeNotePointerLabel, serializeArchiveFrame, serializeCloseNote } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const root = tempDir("issuemd-round42-expunge-to-");
const row5 = "| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n";
const without5 = canonical.replace(row5, "");
const withPreamble = (markers: string, text = canonical) => text.replace("## 怎么用", `${markers}\n\n## 怎么用`);
let sequence = 0;
function fixture(text = canonical): string {
  const dir = join(root, String(++sequence));
  mkdirSync(dir);
  const file = join(dir, "issues.md");
  writeFileSync(file, text);
  return file;
}

async function expunge(file: string, target: string, ...ids: string[]) {
  const args = ["expunge", file, ...ids, "--to", target, "--json"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code, preview.stderr || preview.stdout).toBe(0);
  const plan = JSON.parse(preview.stdout);
  const applied = await run([...args, "--if-unchanged", plan.ifUnchanged ?? plan.snapshot]);
  expect(applied.code, applied.stderr || applied.stdout).toBe(0);
  return { plan, receipt: JSON.parse(applied.stdout) };
}

const recordLines = (file: string) => readFileSync(file, "utf8").split("\n").filter((line) => line.startsWith("<!-- issuemd:expunged-to:"));
const v2Line = (paths: string[], ids: string[]) => expect.stringMatching(new RegExp(
  `^<!-- issuemd:expunged-to:v2 owner="issues\\.md" path="(?:${paths.map((path) => path.replaceAll(".", "\\.")).join("|")})" count=${ids.length} proofs="${ids.map((id) => `${id}:[a-f0-9]{64}`).join(",")}" -->$`,
));
function legacyRoute(file: string, ids: string, path: string) {
  const text = readFileSync(file, "utf8").replace(/^<!-- issuemd:expunged-proof-required:v2 .* -->\n/mu, "")
    .replace(/^<!-- issuemd:expunged-to:v2 .* -->$/mu, `<!-- issuemd:expunged-to: ${ids} path="${path}" -->`);
  writeFileSync(file, text);
}
const checkJson = async (file: string) => JSON.parse((await run(["check", file, "--json"])).stdout);

test("expunge writes a ledger-relative destination with the marker and names it in the preview and receipt", async () => {
  const file = fixture();
  const target = join(dirname(file), "..", "closed.md");
  const { plan, receipt } = await expunge(file, target, "5");
  const records = recordLines(file);
  expect(records).toEqual([v2Line(["../closed.md"], ["5"])]);
  expect(readFileSync(file, "utf8")).toContain(`<!-- issuemd:expunged: 5 -->\n<!-- issuemd:expunged-proof-required:v2 5 -->\n${records[0]}\n\n## 怎么用`);
  expect(plan.diff).toContain(`+${records[0]}`);
  expect(plan.receipt).toContain("destination");
  expect(receipt.receipt).toContain("destination");
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "../closed.md", exists: true }]);
});

const row27 = "| 27 | 撤回 | | exact sibling 27 | archived |";
const row27a = "| 27a | 撤回 | | exact sibling 27a | archived |";
const row27b = "| 27b | 撤回 | | exact sibling 27b | archived |";
const withSiblings = canonical.replace("\n## 正文", `${row27}\n${row27a}\n${row27b}\n\n## 正文`);
const exactExportTable = "| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n";

test.each(["# Manually kept history\n\n", "# Expunged rows from issues.md\nnot blank\n"])(
  "suffix export refuses unverifiable existing front matter %j", async (preamble) => {
    const file = fixture(withSiblings);
    const target = join(dirname(file), "plain.md");
    const before = preamble + exactExportTable + row27 + "\n";
    writeFileSync(target, before);
    const preview = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
    expect(preview.code).toBe(3);
    expect(preview.stderr).toContain("generated export");
    expect(readFileSync(file, "utf8")).toBe(withSiblings);
    expect(readFileSync(target, "utf8")).toBe(before);
  });

test.each(["<!-- unterminated comment", "```text\nunterminated fence"])(
  "suffix export refuses to append attachments inside an unclosed block %j", async (tail) => {
    const note = serializeCloseNote("27b", "2026-12-01", 1, ["Original verification."]);
    const source = `${withSiblings}\n${note.join("\n")}\n`;
    const file = fixture(source);
    const target = join(dirname(file), "hidden.md");
    const before = `# Expunged rows from issues.md\n\n${exactExportTable}${row27}\n\n${tail}\n`;
    writeFileSync(target, before);
    const preview = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
    expect(preview.code).toBe(3);
    expect(preview.stderr).toContain("would hide the attachment");
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(readFileSync(target, "utf8")).toBe(before);
  });

test("verified numeric retirement keeps its rows if the export disappears before ledger replacement", async () => {
  const file = fixture();
  const target = join(dirname(file), "numeric.md");
  const args = ["expunge", file, "1", "5", "--to", target];
  const p = await run([...args, "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const saved = join(dirname(file), "observed-numeric.md");
  const older = __setTestHook((stage) => {
    if (stage === "expunge-target-verified") renameSync(target, saved);
  });
  try {
    const result = await run([...args, "--if-unchanged", JSON.parse(p.stdout).ifUnchanged]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("published export changed");
    expect(readFileSync(file, "utf8")).toBe(canonical);
    expect(readFileSync(saved, "utf8")).toContain("| 5 |");
  } finally {
    __setTestHook(older);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test.each(["new inode with the same bytes", "same inode with new bytes"])("numeric retirement refuses final export drift: %s", async (change) => {
  const file = fixture();
  const target = join(dirname(file), "numeric.md");
  const args = ["expunge", file, "1", "5", "--to", target];
  const p = await run([...args, "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const saved = join(dirname(file), "observed-swap.md");
  const older = __setTestHook((stage) => {
    if (stage !== "expunge-final-target-entry") return;
    const bytes = readFileSync(target);
    if (change === "new inode with the same bytes") {
      renameSync(target, saved);
      writeFileSync(target, bytes);
    } else {
      const { atime, mtime } = statSync(target);
      writeFileSync(saved, bytes);
      writeFileSync(target, bytes.toString("utf8").replace("rows from issues.md", "rows from issued.md"));
      // POSIX ctime still records the edit even when the editor restores mtime.
      if (process.platform !== "win32") utimesSync(target, atime, mtime);
    }
  });
  try {
    const result = await run([...args, "--if-unchanged", JSON.parse(p.stdout).ifUnchanged]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("published export changed");
    expect(readFileSync(file, "utf8")).toBe(canonical);
    const original = readFileSync(saved, "utf8");
    expect(original).toContain("| 5 |");
    expect(readFileSync(target, "utf8")).toBe(change === "new inode with the same bytes" ? original : original.replace("rows from issues.md", "rows from issued.md"));
  } finally {
    __setTestHook(older);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test("numeric retirement does not overwrite an edit made during the final full export check", async () => {
  const file = fixture();
  const target = join(dirname(file), "numeric.md");
  const args = ["expunge", file, "1", "5", "--to", target];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const edited = canonical + "\n\nEditor saved while checking the export.\n";
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const older = __setTestHook((stage) => {
    if (stage === "expunge-final-target") writeFileSync(file, edited);
  });
  try {
    const result = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    expect(result.code).toBe(4);
    expect(result.meta?.retry?.reason).toBe("ledger-changed");
    expect(readFileSync(file, "utf8")).toBe(edited);
    expect(readFileSync(target, "utf8")).toContain(row5);
  } finally {
    __setTestHook(older);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test.skipIf(skipOnWin32("POSIX rename of a directory containing an open file"))("retirement refuses a target directory moved during the verified export read", async () => {
  const file = fixture(withSiblings);
  const directory = join(dirname(file), "destination");
  const saved = join(dirname(file), "saved");
  mkdirSync(directory);
  const target = join(directory, "exact.md");
  const args = ["expunge", file, "27b", "--to", target];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const older = __setTestHook((stage) => {
    if (stage === "expunge-final-target-read") renameSync(directory, saved);
  });
  try {
    const result = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    expect(result.code).toBe(4);
    expect(result.meta?.retry?.reason).toBe("plan-changed");
    expect(readFileSync(file, "utf8")).toBe(withSiblings);
    expect(readFileSync(join(saved, "exact.md"), "utf8")).toBe(`# Expunged rows from issues.md\n\n${exactExportTable}${row27b}\n`);
  } finally {
    __setTestHook(older);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test("verified suffix retirement keeps its row if the export disappears before ledger replacement", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  const args = ["expunge", file, "27b", "--to", target];
  const p = await run([...args, "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const saved = join(dirname(file), "observed-export.md");
  const older = __setTestHook((stage) => {
    if (stage === "expunge-target-verified") renameSync(target, saved);
  });
  try {
    const result = await run([...args, "--if-unchanged", JSON.parse(p.stdout).ifUnchanged]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("published export changed");
    expect(readFileSync(file, "utf8")).toBe(withSiblings);
    expect(readFileSync(saved, "utf8")).toContain(row27b);
  } finally {
    __setTestHook(older);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test.skipIf(skipOnWin32("Windows uses a platform-specific directory durability policy"))("suffix retirement keeps its row when the export directory cannot be synced", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  const args = ["expunge", file, "27b", "--to", target];
  const p = await run([...args, "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const older = __setTestHook((stage) => {
    if (stage === "fsync-dir") throw Object.assign(new Error("cannot sync directory"), { code: "ENOTSUP" });
  });
  try {
    const result = await run([...args, "--if-unchanged", JSON.parse(p.stdout).ifUnchanged]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("durability not confirmed");
    expect(readFileSync(file, "utf8")).toBe(withSiblings);
    expect(readFileSync(target, "utf8")).toContain(row27b);
  } finally {
    __setTestHook(older);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test("reviewed expunge moves only the exact suffix row and reserves that identity", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  const preview = await run(["expunge", file, "27b", "--to", target, "--dry-run", "--json"]);
  expect({ code: preview.code, stderr: preview.code === 0 ? "" : preview.stderr }).toEqual({ code: 0, stderr: "" });
  expect(readFileSync(file, "utf8")).toBe(withSiblings);
  expect(existsSync(target)).toBe(false);
  const applied = await run(["expunge", file, "27b", "--to", target, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged, "--json"]);
  expect(applied.code).toBe(0);
  expect(readFileSync(target, "utf8")).toBe(`# Expunged rows from issues.md\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n${row27b}\n`);
  const records = recordLines(file);
  expect(records).toEqual([v2Line(["exact.md"], ["27b"])]);
  expect(readFileSync(file, "utf8")).toBe(withSiblings.replace(`${row27b}\n`, "").replace("\n\n## 怎么用", `\n<!-- issuemd:high-water: 27 -->\n<!-- issuemd:expunged: 27b -->\n<!-- issuemd:expunged-proof-required:v2 27b -->\n${records[0]}\n\n## 怎么用`));
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: ["27b"], path: "exact.md", exists: true }]);
  const listed = JSON.parse((await run(["list", file, "--closed", "--json"])).stdout);
  expect(listed.issues.slice(-2).map(({ id }: { id: string }) => id)).toEqual(["27", "27a"]);
  const counts = JSON.parse((await run(["counts", file, "--json"])).stdout);
  expect(counts.counts.closed).toBe(19);
  for (const [args, code] of [
    [["show", file, "27b"], 1],
    [["new", file, "--id", "27b", "--title", "duplicate id"], 2],
    [["reopen", file, "27b"], 2],
    [["expunge", file, "27b", "--to", target, "--dry-run"], 2],
  ] as const) {
    const refusal = await run([...args, "--json"]);
    expect(refusal.code).toBe(code);
    expect(JSON.parse(refusal.stdout).expungedTo).toBe("exact.md");
  }
  const search = await run(["find", file, "exact sibling", "--include-expunged", "--json"]);
  expect(JSON.parse(search.stdout).matches.map(({ id, table }: { id: string; table: string }) => [id, table])).toEqual([
    ["27", "closed"], ["27a", "closed"], ["27b", "expunged"],
  ]);
});

test("retiring the suffix and bare sibling in either order keeps their destinations independent", async () => {
  for (const ids of [["27b", "27"], ["27", "27b"]]) {
    const file = fixture(withSiblings);
    for (const id of ids) await expunge(file, join(dirname(file), `${id}.md`), id);
    expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:expunged: 27,27b -->");
    expect((await checkJson(file)).expunged).toEqual(expect.arrayContaining([
      expect.objectContaining({ ids: [27], path: "27.md", exists: true }), expect.objectContaining({ ids: ["27b"], path: "27b.md", exists: true }),
    ]));
  }
});

test("an unverified criteria pointer blocks exact retirement before publishing either file", async () => {
  const pointer = "<!-- issuemd:archived kind=criteria key=27b sha256=0000000000000000 -->";
  const text = `${withSiblings}\n${pointer}\n`;
  const file = fixture(text);
  const target = join(dirname(file), "exact.md");
  const result = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("criteria 27b");
  expect(readFileSync(file, "utf8")).toBe(text);
  expect(existsSync(target)).toBe(false);
});

test("expunge and check agree on the destination through a symlinked directory", async () => {
  const dir = join(root, "realpath", "ledgers");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "issues.md");
  writeFileSync(file, canonical);
  const alias = join(root, "alias");
  symlinkSync(dir, alias, "dir");
  const aliasFile = join(alias, "issues.md");
  await expunge(aliasFile, join(dir, "closed.md"), "5");
  const expected = [{ ids: [5], path: "closed.md", exists: true }];
  expect((await checkJson(file)).expunged).toMatchObject(expected);
  expect((await checkJson(aliasFile)).expunged).toMatchObject(expected);
  expect((await checkJson(file)).diagnostics.warnings).toEqual([]);
  // An alias and a real path to the same file merge into one record.
  await expunge(file, join(alias, "closed.md"), "6");
  expect(recordLines(file)).toEqual([v2Line(["closed.md"], ["5", "6"])]);
});

test.skipIf(skipOnWin32("POSIX directory alias"))("preview and check describe differing export paths through a ledger alias", async () => {
  const file = fixture();
  const via = join(root, "via");
  mkdirSync(via);
  symlinkSync(dirname(file), join(via, "ledger"), "dir");
  const alias = join(via, "ledger", "issues.md");
  const target = join(root, "separate-export.md");
  const { plan } = await expunge(alias, target, "5");
  expect(plan.report).toContain(target);
  expect(plan.report).toContain(join(via, "separate-export.md"));
  const throughAlias = await checkJson(alias);
  expect(throughAlias.expunged[0].exists).toBe(true);
  expect(throughAlias.notes).toContainEqual(expect.stringContaining("uses the real ledger directory"));
  expect((await checkJson(file)).diagnostics.warnings).toEqual([]);
});

test.skipIf(skipOnWin32("POSIX walks a symlink before applying .."))("expunge resolves the destination's symlink before its parent segment", async () => {
  const outside = join(root, "outside");
  mkdirSync(join(outside, "inner"), { recursive: true });
  const alias = join(root, "raw-link");
  symlinkSync(join(outside, "inner"), alias, "dir");
  const { plan } = await expunge(fixture(), `${alias}/../walked.md`, "5");
  expect(plan.diff).toContain('path="../outside/walked.md"');
  expect(existsSync(join(outside, "walked.md"))).toBe(true);
  expect(existsSync(join(root, "walked.md"))).toBe(false);
});

test("expunge refuses a nonexistent parent component even if a later .. cancels it", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const result = await run(["expunge", path, "5", "--to", `${root}/missing-component/../out.md`, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(join(root, "out.md"))).toBe(false);
});

test("a complete bulk export names physical rows and check reports the verified target count", async () => {
  const header = "| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n";
  const { readFileSync } = await import("node:fs");
  const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
  const rows = Array.from({ length: 63 }, (_, at) => `| ${at + 1} | 已修 | P3 | case ${at + 1} | verified |\n`).join("");
  const file = fixture(template.replace(header, header + rows));
  const target = join(dirname(file), "all.md");
  const { plan, receipt } = await expunge(file, target, ...Array.from({ length: 63 }, (_, at) => String(at + 1)));
  expect(plan.report).toContain("63 of 63 closed rows");
  expect(receipt.receipt).toContain("0 remain");
  expect(receipt.target).toMatchObject({ closedRows: 63, remaining: 0 });
  const report = await checkJson(file);
  expect(report.diagnostics.errors).toEqual([]);
  expect(report.expunged[0]).toMatchObject({ rows: 63, exists: true });
  expect(report.notes).toContain("the closed table is empty; 63 retired IDs have verified export content");
});

test("the checked and searched export recognises a singleton range without changing its row bytes", async () => {
  const header = "| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n";
  const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
  const row = "| 1-1 | 已修 | P3 | singleton witness | verified |\n";
  const file = fixture(template.replace(header, header + row));
  const target = join(dirname(file), "singleton.md");
  await expunge(file, target, "1");
  expect(readFileSync(target, "utf8")).toContain(row);
  const report = await checkJson(file);
  expect(report.diagnostics.errors).toEqual([]);
  expect(report.expunged[0]).toMatchObject({ rows: 1, exists: true });
  const result = await run(["find", file, "singleton witness", "--include-expunged", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).matches).toContainEqual(expect.objectContaining({ id: "1", text: row.trimEnd() }));
  const exported = readFileSync(target, "utf8");
  for (const id of ["1", "1-2", "1, 2"]) {
    writeFileSync(target, exported.replace(row, row + `| ${id} | 已修 | P3 | conflicting row | x |\n`));
    const checked = await checkJson(file);
    expect(checked.expunged[0]).not.toHaveProperty("rows");
    const found = JSON.parse((await run(["find", file, "singleton witness", "--include-expunged", "--json"])).stdout);
    expect(found.scope).toMatchObject({ complete: false, expungeTargets: [{ status: "skipped" }] });
    expect(found.matches).toEqual([]);
  }
});

test("every expunged-id refusal reports the recorded destination", async () => {
  const file = fixture();
  await expunge(file, join(dirname(file), "closed.md"), "5");
  // An explicit leap inserts a skipped marker between the expunged marker and the destination.
  expect((await run(["new", file, "--id", "22", "--title", "next"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:expunged: 5 -->\n<!-- issuemd:skipped: 21 -->");
  const cases = [
    { args: ["show", file, "5"], code: 1 },
    { args: ["new", file, "--id", "5", "--title", "reuse"], code: 2 },
    { args: ["reopen", file, "5"], code: 2 },
    { args: ["expunge", file, "5", "--to", join(dirname(file), "another.md"), "--dry-run"], code: 2 },
  ];
  for (const { args, code } of cases) {
    const text = await run(args);
    expect(text.code).toBe(code);
    expect(text.stderr).toContain("(moved to closed.md)");
    const json = await run([...args, "--json"]);
    expect(json.code).toBe(code);
    expect(JSON.parse(json.stdout)).toMatchObject({ ok: false, code, expungedTo: "closed.md", error: expect.stringContaining("(moved to closed.md)") });
  }
});

test.skipIf(skipOnWin32("Windows disallows these file names"))("v2 escapes comment delimiters and refuses nonportable control characters", async () => {
  const file = fixture();
  const before = readFileSync(file);
  const path = '中文 a1b2c3d <!--%"-->..md';
  const invalid = join(dirname(file), `${path}\n\t`);
  const refusal = await run(["expunge", file, "5", "--to", invalid, "--dry-run"]);
  expect(refusal.code).toBe(3);
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(invalid)).toBe(false);
  await expunge(file, join(dirname(file), path), "5");
  expect(recordLines(file)[0]).toContain('path="中文 a1b2c3d %3C!--%25%22--%3E..md"');
  expect((await checkJson(file)).diagnostics.warnings).toEqual([]);
  const shown = await run(["show", file, "5", "--json"]);
  expect(JSON.parse(shown.stdout)).toMatchObject({ expungedTo: path });
});

test("expunge refuses before publishing when a retained issue links to the selected owner's evidence", async () => {
  const file = fixture();
  const path = join(dirname(file), "target.md");
  expect((await run(["body", file, "2", "--move-evidence", "根因"])).code).toBe(0);
  expect((await run(["close", file, "2", "--status", "已修", "--keep-body"])).code).toBe(0);
  const before = readFileSync(file, "utf8") + "\n## 保留入口\n\n[共用取证](#issuemd-evidence-2)\n";
  writeFileSync(file, before);
  const line = before.split("\n").findIndex(line => line === "### Evidence from Issue #2") + 1;
  expect(line).toBeGreaterThan(0);
  const result = await run(["expunge", file, "2", "--to", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`L${line}`);
  expect(result.stderr).toContain("#2");
  expect(result.stderr).toContain("evidence");
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(existsSync(path)).toBe(false);
});

test("expunge refuses to remove another issue's final evidence entry", async () => {
  const file = fixture(canonical.replace(row5, row5.replace("只支持常青浏览器", "[唯一链接](#issuemd-evidence-2)") ) +
    '\n<a id="issuemd-evidence-2"></a>\n\n### Evidence from Issue #2\n\n~~~\nold evidence\n~~~\n');
  const target = join(dirname(file), "closed.md");
  expect((await checkJson(file)).diagnostics.warnings.some(({code}: {code: string}) => code === "W289")).toBe(false);
  const before = readFileSync(file);
  const denied = await run(["expunge", file, "5", "--to", target, "--dry-run"]);
  expect(denied.code).toBe(3);
  expect(denied.stderr).toContain("issuemd-evidence-2");
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("expunge refuses a managed evidence heading with trailing spaces", async () => {
  const file = fixture(canonical + '\n<a id="issuemd-evidence-5"></a>\n\n### Evidence from Issue #5  \n\n~~~\nold evidence\n~~~\n');
  const denied = await run(["expunge", file, "5", "--to", join(dirname(file), "closed.md"), "--dry-run"]);
  expect(denied.code).toBe(3);
  expect(denied.stderr).toContain("#5 has moved evidence");
});

test.each(["directory", "other ledger"])("check reports a bad expunge target: %s", async (kind) => {
  const file = fixture(withPreamble('<!-- issuemd:expunged: 5 -->\n<!-- issuemd:expunged-to: 5 path="closed.md" -->', without5));
  const path = join(dirname(file), "closed.md");
  if (kind === "directory") mkdirSync(path);
  else writeFileSync(path, "# Expunged rows from somebody-else.md\n\n");
  const checked = await run(["check", file, "--strict", "--json"]);
  expect(checked.code).toBe(0);
  const report = JSON.parse(checked.stdout);
  const warning = report.diagnostics.warnings.find((entry: {code: string}) => entry.code === "W287")?.message;
  expect(warning).toContain(kind === "directory" ? "regular file" : "somebody-else.md");
  expect(report.expunged[0].exists).toBe(true);
  if (kind === "other ledger") {
    expect(warning).not.toContain("restore it (for example from git)");
    expect(warning).toContain("use the export for 'issues.md'");
    expect(report.expunged[0]).toMatchObject({ owner: "somebody-else.md", expectedOwner: "issues.md" });
  }
});

test("find searches a recorded expunge destination and reports what it read", async () => {
  const file = fixture();
  await expunge(file, join(dirname(file), "closed.md"), "5");
  const defaultRead = JSON.parse((await run(["find", file, "支持 IE11", "--json"])).stdout);
  expect(defaultRead.scope).toMatchObject({ complete: false, expungedTargetsNotSearched: 1 });
  expect(defaultRead.matches).toEqual([]);
  const hit = JSON.parse((await run(["find", file, "支持 IE11", "--include-expunged", "--json"])).stdout);
  expect(hit.scope).toMatchObject({ complete: true, expungeTargets: [{ path: "closed.md", status: "searched", matches: 1 }] });
  expect(hit.scope.expungedTargetsNotSearched).toBeUndefined();
  expect(hit.matches).toContainEqual(expect.objectContaining({ id: "5", table: "expunged", where: "expunge", file: "closed.md" }));
  // "Searched, not found" is distinguishable from "not searched" (dogfood #340).
  const miss = JSON.parse((await run(["find", file, "unlikely search term", "--include-expunged", "--json"])).stdout);
  expect(miss.scope).toMatchObject({ complete: true, expungeTargets: [{ status: "searched", matches: 0 }] });
  expect(miss.matches).toEqual([]);
  expect((await run(["find", file, "unlikely search term", "--include-expunged"])).stderr).toContain("searched (0 matches)");
});

test("find attributes attachment text in a recorded export to its issue", async () => {
  // A carried evidence block becomes `## Attachments of #N` in the export; its
  // lines belong to N even though they are not table rows (dogfood #340).
  const dir = join(root, String(++sequence));
  mkdirSync(dir);
  const file = join(dir, "issues.md");
  const source = join(dir, "body.md");
  writeFileSync(file, canonical);
  writeFileSync(source, "**现象**：例子。\n\n**现场**：字节保留\n\n**验收判据**：保留原文。\n");
  const created = await run(["new", file, "--title", "证据", "--body-file", source, "--json"]);
  expect(created.code).toBe(0);
  const id = String(JSON.parse(created.stdout).id);
  expect((await run(["body", file, id, "--move-evidence", "现场"])).code).toBe(0);
  expect((await run(["close", file, id, "--keep-body"])).code).toBe(0);
  await expunge(file, join(dir, "closed.md"), id);
  const evidence = JSON.parse((await run(["find", file, "字节保留", "--include-expunged", "--json"])).stdout);
  expect(evidence.matches).toEqual([expect.objectContaining({ id, where: "expunge" })]);
});

test("find ignores attachment-shaped examples inside fences and comments", async () => {
  const file = fixture();
  const target = join(dirname(file), "closed.md");
  await expunge(file, target, "5");
  legacyRoute(file, "5", "closed.md");
  const original = readFileSync(target, "utf8");
  for (const [open, close] of [["~~~md", "~~~"], ["````md", "````"], ["<!--", "-->"]]) {
    writeFileSync(target, `${original}\n${open}\n## Attachments of #5\n\n\`\`\`\nquoted-needle\n\`\`\`\n${close}\n`);
    const result = JSON.parse((await run(["find", file, "quoted-needle", "--include-expunged", "--json"])).stdout);
    expect(result.matches).toEqual([]);
    expect(result.scope).toMatchObject({ complete: true, expungeTargets: [{ status: "searched", matches: 0 }] });
  }
});

test("find from stdin cannot locate a recorded export and says so", async () => {
  const file = fixture();
  await expunge(file, join(dirname(file), "closed.md"), "5");
  const bin = fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url));
  const result = spawnSync(process.execPath, [bin, "find", "-", "unlikely search term", "--include-expunged", "--json"], {
    input: readFileSync(file, "utf8"), encoding: "utf8",
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout).scope).toMatchObject({
    complete: false, expungedTargetsNotSearched: 1, expungeTargets: [{ status: "not-searched" }],
  });
});

test("find counts an unreadable recorded export as skipped, not searched", async () => {
  const file = fixture();
  const target = join(dirname(file), "closed.md");
  await expunge(file, target, "5");
  const search = async () => JSON.parse((await run(["find", file, "支持 IE11", "--include-expunged", "--json"])).stdout);
  renameSync(target, target + ".saved");
  expect((await search()).scope).toMatchObject({ complete: false, expungeTargets: [{ status: "missing" }] });
  mkdirSync(target);
  expect((await search()).scope).toMatchObject({ complete: false, expungeTargets: [{ status: "skipped" }] });
});

test("find skips an export with an unverified owner or incomplete table", async () => {
  const file = fixture();
  const target = join(dirname(file), "closed.md");
  await expunge(file, target, "5");
  const original = readFileSync(target, "utf8");
  for (const invalid of [original.replace("issues.md", "foreign.md"), original.replace(row5, "")]) {
    writeFileSync(target, invalid);
    const result = JSON.parse((await run(["find", file, "支持 IE11", "--include-expunged", "--json"])).stdout);
    expect(result.scope).toMatchObject({ complete: false, expungeTargets: [{ status: "skipped" }] });
    expect(result.matches).toEqual([]);
  }
});

test("a missing target reports W287 at the record line and passes strict check", async () => {
  const file = fixture();
  const target = join(dirname(file), "closed.md");
  await expunge(file, target, "1", "5");
  await expunge(file, target, "6");
  const line = '<!-- issuemd:expunged-to: 1,5-6 path="closed.md" -->';
  legacyRoute(file, "1,5-6", "closed.md");
  renameSync(target, join(dirname(file), "renamed.md"));
  const checked = await run(["check", file, "--strict", "--json"]);
  expect(checked.code).toBe(0);
  const report = JSON.parse(checked.stdout);
  expect(report.expunged).toMatchObject([{ ids: [1, 5, 6], path: "closed.md", exists: false }]);
  expect(report.diagnostics.warnings).toEqual([{ code: "W287", advisory: true, line: readFileSync(file, "utf8").split("\n").indexOf(line) + 1, file: "closed.md", ids: ["1", "5", "6"],
    message: "expunged rows #1,5–6 were moved to 'closed.md', which is missing; restore it (for example from git)" }]);
  expect((await run(["check", file, "--strict"])).stdout).toContain("warning W287 x1");
});

test("re-expunging restored rows removes their ids from older destination records", async () => {
  const file = fixture(withPreamble([
    "<!-- issuemd:high-water: 20 -->",
    '<!-- issuemd:expunged-to: 6 path="other.md" -->',
    "<!-- issuemd:expunged: 1,5-6 -->",
    '<!-- issuemd:expunged-to: 1,5 path="old.md" -->',
  ].join("\n")));
  expect((await checkJson(file)).diagnostics.warnings.filter(({ code }: { code: string }) => code === "W265")).toHaveLength(3);
  await expunge(file, join(dirname(file), "new.md"), "5", "6");
  expect(recordLines(file)).toEqual(expect.arrayContaining([
    v2Line(["new.md"], ["5", "6"]),
    '<!-- issuemd:expunged-to: 1 path="old.md" -->',
  ]));
  expect(recordLines(file)).toHaveLength(2);
  expect((await checkJson(file)).diagnostics.warnings.filter(({ code }: { code: string }) => code === "W265")).toHaveLength(1);
});

test("a historical expunged marker without a destination still reserves the id without a warning", async () => {
  const marker = "<!-- issuemd:expunged: 5 -->";
  const file = fixture(withPreamble(marker, without5));
  const report = await checkJson(file);
  expect(report.diagnostics.warnings).toEqual([]);
  expect(report.expunged).toEqual([]);
  const shown = await run(["show", file, "5", "--json"]);
  expect(JSON.parse(shown.stdout)).toMatchObject({ code: 1, error: expect.stringContaining("(destination not recorded)") });
  expect(JSON.parse(shown.stdout)).not.toHaveProperty("expungedTo");
  const invalid = fixture(withPreamble(marker.replace("5", "5,,6"), without5));
  expect((await checkJson(invalid)).diagnostics.errors).toContainEqual(expect.objectContaining({ code: "E133" }));
});

test("a destination record in an HTML example is ignored and preserved", async () => {
  const example = '<!-- issuemd:expunged-to: 5 path="example.md" -->';
  const file = fixture(withPreamble(`<pre>\n${example}\n</pre>`, canonical));
  expect((await checkJson(file)).expunged).toEqual([]);
  await expunge(file, join(dirname(file), "closed.md"), "5");
  expect(readFileSync(file, "utf8")).toContain(`<pre>\n${example}\n</pre>`);
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "closed.md", exists: true }]);
});

test.each([
  { name: "a single opener", lines: ["<!-- example"], example: '<!-- issuemd:expunged-to: 3 path="x.md"' },
  { name: "a second comment on the same line", lines: ["Intro <!-- first --> <!-- example"], example: '<!-- issuemd:expunged-to: 3 path="x.md"' },
  { name: "a backticked closer on the opener line", lines: ["Intro <!-- example `-->`"], example: '<!-- issuemd:expunged-to: 3 path="x.md"' },
  { name: "a backticked closer", lines: ["<!-- example", "`-->`"], example: '<!-- issuemd:expunged-to: 3 path="bad%ZZ.md" -->' },
])("a record inside a multiline comment produces no note after $name", async ({ lines, example }) => {
  const file = fixture(withPreamble([
    ...lines,
    example,
    "-->",
  ].join("\n")));
  const { receipt } = await expunge(file, join(dirname(file), "closed.md"), "5");
  expect(receipt.report).not.toContain("malformed");
  const checked = await checkJson(file);
  expect(checked).not.toHaveProperty("notes");
  expect(checked.expunged).toMatchObject([{ ids: [5], path: "closed.md", exists: true }]);
});

test("a record line that opens an unclosed comment still reports its malformed destination", async () => {
  const file = fixture(withPreamble('<!-- issuemd:expunged-to: 5 path="x.md"\n-->'));
  const checked = await checkJson(file);
  expect(checked.notes).toEqual([
    `L${readFileSync(file, "utf8").split("\n").indexOf('<!-- issuemd:expunged-to: 5 path="x.md"') + 1}: ` +
      "expunged-to record is malformed (destination not recorded)",
  ]);
  expect(checked.expunged).toEqual([]);
});

test("a standalone unclosed record opener hides only the continuation, not itself", async () => {
  const file = fixture(withPreamble([
    '<!-- issuemd:expunged-to: 3 path="x.md"',
    '<!-- issuemd:expunged-to: 5 path="next.md" -->',
  ].join("\n")));
  const checked = await checkJson(file);
  // The rule skips only continuations: the second line sits inside the comment
  // the first line opened, so it yields neither a note nor a record.
  expect(checked.notes).toEqual([
    `L${readFileSync(file, "utf8").split("\n").indexOf('<!-- issuemd:expunged-to: 3 path="x.md"') + 1}: ` +
      "expunged-to record is malformed (destination not recorded)",
  ]);
  expect(checked.expunged).toEqual([]);
});

test("an escaped comment opener does not hide a following record", async () => {
  const file = fixture(withPreamble([
    "Intro <!-- first --> \\<!-- escaped",
    '<!-- issuemd:expunged-to: 5 path="closed.md" -->',
  ].join("\n")));
  const checked = await checkJson(file);
  expect(checked).not.toHaveProperty("notes");
  expect(checked.expunged).toMatchObject([{ ids: [5], path: "closed.md", exists: false }]);
});

test("a closer inside a backticked span does not close the comment for later lines", async () => {
  const file = fixture(withPreamble([
    "Intro <!-- example",
    '<!-- issuemd:expunged-to: 3 path="bad%ZZ.md" `-->`',
    '<!-- issuemd:expunged-to: 5 path="hidden.md" -->',
    "-->",
  ].join("\n")));
  const checked = await checkJson(file);
  expect(checked).not.toHaveProperty("notes");
  expect(checked.expunged).toEqual([]);
});

test("expunge writes a visible destination after an HTML block in the preamble", async () => {
  const file = fixture(withPreamble("<div>\ntext"));
  await expunge(file, join(dirname(file), "closed.md"), "5");
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "closed.md", exists: true }]);
});

test("stdin has no base directory for W287", () => {
  const bin = fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url));
  const input = withPreamble('<!-- issuemd:expunged: 5 -->\n<!-- issuemd:expunged-to: 5 path="missing.md" -->', without5);
  const checked = spawnSync(process.execPath, [bin, "check", "-", "--json"], { input, encoding: "utf8" });
  expect(checked.status).toBe(0);
  const report = JSON.parse(checked.stdout);
  expect(report.diagnostics.warnings).toEqual([]);
  expect(report.expunged).toEqual([]);
});

test("a multi-line code span in the preamble does not hide a later record", async () => {
  // Three-line inline code whose middle line contains `<!--`: a per-line scan
  // entered comment state and skipped the real record below it (T6 follow-up).
  // A span whose middle line opens `<!--` and never closes it: the old
  // per-line scan read every later line as a comment continuation, so the
  // record below (the first line carrying `-->`) was skipped.
  const preamble = [
    "<!-- issuemd:expunged: 5 -->",
    "Inline code `start",
    "middle <!-- literal",
    "end`",
    '<!-- issuemd:expunged-to: 5 path="closed.md" -->',
  ].join("\n");
  const file = fixture(withPreamble(preamble, without5));
  writeFileSync(join(dirname(file), "closed.md"), "# closed\n");
  const checked = await checkJson(file);
  expect(checked.expunged).toMatchObject([{ ids: [5], path: "closed.md", exists: true }]);
  expect(checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W287")).toEqual([]);
  const shown = await run(["show", file, "5", "--json"]);
  expect(JSON.parse(shown.stdout)).toMatchObject({ expungedTo: "closed.md", error: expect.stringContaining("(moved to closed.md)") });
});

test("re-expunging to a new target replaces the old record after a multi-line code span", async () => {
  // The real record sits below a three-line code span whose middle line holds
  // `<!--`; an unshared, per-line scan missed it and the old record survived.
  const preamble = [
    "Inline code `start",
    "middle <!-- literal",
    "end`",
    '<!-- issuemd:expunged-to: 5 path="old.md" -->',
  ].join("\n");
  const file = fixture(withPreamble(preamble));
  await expunge(file, join(dirname(file), "new.md"), "5");
  expect(recordLines(file)).toEqual([v2Line(["new.md"], ["5"])]);
  const shown = await run(["show", file, "5", "--json"]);
  expect(JSON.parse(shown.stdout)).toMatchObject({ expungedTo: "new.md" });
});


test("a code span cannot hide the pre block protecting a fake destination from reads and writes", async () => {
  const example = '<pre>\n<!-- issuemd:expunged-to: 5 path="example.md" -->\n</pre>';
  const file = fixture(withPreamble(`Inline code \`start\nmiddle <!-- literal\nend\`\n${example}`));
  const checked = await checkJson(file);
  // Test the write even if the read was wrong: the example must stay verbatim.
  await expunge(file, join(dirname(file), "new.md"), "5");
  expect(readFileSync(file, "utf8")).toContain(example);
  expect(checked.expunged).toEqual([]);
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "new.md", exists: true }]);
});

test("backticks in a real multi-line comment cannot pair across its boundary", async () => {
  const file = fixture(withPreamble([
    "<!-- issuemd:expunged: 5 -->",
    "<!-- A real comment with an unmatched `",
    "-->",
    '<!-- issuemd:expunged-to: 5 path="closed.md" -->',
    "A literal backtick here `",
  ].join("\n"), without5));
  writeFileSync(join(dirname(file), "closed.md"), "# closed\n");
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "closed.md", exists: true }]);
  expect(JSON.parse((await run(["show", file, "5", "--json"])).stdout)).toMatchObject({ expungedTo: "closed.md" });
});


test("rewriting a real record does not edit a matching fake record in pre", async () => {
  const fake = '<pre>\n<!-- issuemd:expunged-to: 5,6 path="old.md" -->\n</pre>';
  const real = '<!-- issuemd:expunged-to: 5 path="old.md" -->';
  const file = fixture(withPreamble(`${fake}\n\n${real}`));
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "old.md", exists: false }]);
  await expunge(file, join(dirname(file), "new.md"), "5");
  const after = readFileSync(file, "utf8");
  expect(after).toContain(fake);
  expect(after).not.toContain(real);
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [5], path: "new.md", exists: true }]);
});


test("target-first recovery keeps exact archived criteria and close-note history without duplicating attachments", async () => {
  const date = "2026-12-12";
  const criteria = ["full archived witness"];
  const note = serializeCloseNote("27b", date, 1, ["archived witness close note"]);
  const pointer = `<!-- issuemd:archived kind=criteria key=27b sha256=${payloadSha(criteria).slice(0, 16)} -->`;
  const notePointer = closeNotePointerLine("27b.1", payloadSha(note).slice(0, 16));
  const text = `${withSiblings.replace(row27b, row27b.replace("archived", "short（全文已外移）"))}\n${pointer}\n\n${closeNotePointerLabel("27b", 1)}\n${notePointer}\n`;
  const file = fixture(text);
  const archive = join(dirname(file), "issues.archive.md");
  const target = join(dirname(file), "exact.md");
  const archiveBytes = [
    ...ARCHIVE_HEADER("issues.md"), "",
    ...serializeArchiveFrame({ kind: "criteria", key: "27b", date, payload: criteria }), "",
    ...serializeArchiveFrame({ kind: "close-note", key: "27b.1", date, payload: note }), "",
    ...serializeArchiveFrame({ kind: "criteria", key: "27c", date, payload: ["archived witness genuine orphan"] }), "",
  ].join("\n");
  writeFileSync(archive, archiveBytes);
  const args = ["expunge", file, "27b", "--to", target, "--json"];
  const imperfect = withPreamble("<!-- issuemd:expunged: 27b -->", text);
  writeFileSync(file, imperfect);
  const conflict = await checkJson(file);
  expect(conflict.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W265")).toEqual([expect.objectContaining({ id: "27b" })]);
  expect(JSON.parse((await run(["show", file, "27b", "--json"])).stdout).table).toBe("closed");
  const live = JSON.parse((await run(["find", file, "full archived witness", "--json"])).stdout).matches;
  expect(live).toContainEqual(expect.objectContaining({ where: "archive-file", id: "27b", table: "closed" }));
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const oldHooks = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const oldHook = __setTestHook((stage) => {
    if (stage === "ledger-write") throw new Error("injected after the exact export landed");
  });
  try {
    const interrupted = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    expect(interrupted.code).toBe(2);
    expect(interrupted.stderr).toContain("injected after the exact export landed");
    expect(readFileSync(file, "utf8")).toBe(imperfect);
  } finally {
    __setTestHook(oldHook);
    if (oldHooks === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = oldHooks;
  }
  const landed = readFileSync(target, "utf8");
  expect(landed).toContain("## Attachments of #27b");
  expect(landed).toContain(pointer);
  expect(landed).toContain(notePointer);
  const { receipt } = await expunge(file, target, "27b");
  expect(receipt.target).toMatchObject({ appendedRows: 0, appendedAttachments: 0, created: false });
  expect(readFileSync(target, "utf8")).toBe(landed);
  expect(readFileSync(archive, "utf8")).toBe(archiveBytes);
  const checked = await checkJson(file);
  expect(checked.archive.orphanFrames).toEqual([expect.objectContaining({ kind: "criteria", key: "27c" })]);
  expect(checked.diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W278");
  const parsed = parseArchive(Buffer.from(archiveBytes));
  const materialized = findLedgerText(parseLedger(readFileSync(file, "utf8")), "archived witness", true, { name: "issues.archive.md", frames: parsed.frames });
  const streamed = JSON.parse((await run(["find", file, "archived witness", "--json"])).stdout).matches;
  expect(streamed).toEqual(materialized);
  expect(streamed.map(({ id, table }: { id: string; table: string }) => [id, table])).toEqual([
    ["27b", "expunged"], ["27b", "expunged"], ["27c", "closed"],
  ]);
});

test("an exact export conflict recognizes shared membership but excludes a wide bare range", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  const header = "# Expunged rows from issues.md\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n";
  const overlap = "| 1-9007199254740991, 27b | 已修 | | conflict | x |\n";
  writeFileSync(target, header + overlap);
  const bad = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
  expect(bad.code).toBe(3);
  expect(bad.stderr).toContain("conflicting or duplicate row for #27b");
  expect(readFileSync(file, "utf8")).toBe(withSiblings);
  expect(readFileSync(target, "utf8")).toBe(header + overlap);
  const bare = overlap.replace(", 27b", "");
  writeFileSync(target, header + bare);
  const invalid = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
  expect(invalid.code).toBe(3);
  expect(invalid.stderr).toContain("invalid or duplicate export row");
  expect(readFileSync(file, "utf8")).toBe(withSiblings);
  expect(readFileSync(target, "utf8")).toBe(header + bare);
});

test("a generated suffix export with duplicate attachment owners withholds all target hits", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  await expunge(file, target, "27b");
  const section = "\n## Attachments of #27b\n\n```\nexact sibling duplicate\n```\n";
  writeFileSync(target, readFileSync(target, "utf8") + section + section);
  const found = JSON.parse((await run(["find", file, "exact sibling", "--include-expunged", "--json"])).stdout);
  expect(found.scope).toMatchObject({ complete: false, expungeTargets: [{ status: "skipped" }] });
  expect(found.matches.some(({ table }: { table: string }) => table === "expunged")).toBe(false);
});

test("a closed suffix that claims moved criteria requires its own pointer", async () => {
  const file = fixture(withSiblings.replace(row27b, row27b.replace("archived", "short（全文已外移）")));
  const target = join(dirname(file), "exact.md");
  const preview = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
  expect(preview.code).toBe(3);
  expect(preview.stderr).toContain("criteria pointer");
  expect(existsSync(target)).toBe(false);
});


test("a generated v2 export that loses its recorded suffix row reports W291 and retains its reservation", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  await expunge(file, target, "27b");
  writeFileSync(target, readFileSync(target, "utf8").replace(row27b, row27a));
  expect((await checkJson(file)).diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W291", ids: ["27b"] }));
  const allocation = await run(["new", file, "--id", "27b", "--title", "still retired", "--json"]);
  expect(allocation.code).toBe(2);
  expect(JSON.parse(allocation.stdout).expungedTo).toBe("exact.md");
});

test("a same-base bare and suffix batch preserves numeric and string destination IDs", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  const { receipt } = await expunge(file, target, "27b", "27", "027b");
  expect(receipt.expunged).toEqual(["27", "27b"]);
  expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:expunged: 27,27b -->");
  expect((await checkJson(file)).expunged).toMatchObject([{ ids: [27, "27b"], path: "exact.md", exists: true, rows: 2 }]);
});

test("retirement and combined recipient claim caps refuse before publishing a suffix row", async () => {
  for (const marker of ["<!-- issuemd:expunged: 1-100000 -->", '<!-- issuemd:expunged-to: 1-100000 path="exact.md" -->']) {
    const text = withPreamble(marker, withSiblings);
    const file = fixture(text);
    const target = join(dirname(file), "exact.md");
    const result = await run(["expunge", file, "27b", "--to", target, "--dry-run"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("100000-id limit");
    expect(readFileSync(file, "utf8")).toBe(text);
    expect(existsSync(target)).toBe(false);
  }
});


test("exact retirement moves a kept body and its exclusively linked suffix evidence", async () => {
  const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
  const file = fixture(template);
  const target = join(dirname(file), "exact.md");
  const body = join(dirname(file), "body.md");
  writeFileSync(body, "**Title**: a suffix body\n\n**Proof**: its own evidence\n");
  expect((await run(["new", file, "--id", "27b", "--title", "suffix evidence", "--body-file", body])).code).toBe(0);
  expect((await run(["body", file, "27b", "--move-evidence", "Proof"])).code).toBe(0);
  const closed = await run(["close", file, "27b", "--status", "已修", "--keep-body", "--criteria", "verified"]);
  expect({ code: closed.code, failure: closed.code === 0 ? "" : closed.stderr }).toEqual({ code: 0, failure: "" });
  await expunge(file, target, "27b");
  const exported = readFileSync(target, "utf8");
  expect(exported).toContain('id="issuemd-evidence-27b"');
  expect(exported).toContain("### #27b suffix evidence（已关闭，正文保留）");
  expect(exported).toContain("its own evidence");
  expect(readFileSync(file, "utf8")).not.toContain("issuemd-evidence-27b");
  const added = await run(["new", file, "--title", "next bare ID", "--json"]);
  expect(added.code).toBe(0);
  expect(JSON.parse(added.stdout).id).toBe("28");
});


test("a destination claim without exact retirement cannot contribute suffix export hits", async () => {
  const file = fixture(withSiblings);
  const target = join(dirname(file), "exact.md");
  await expunge(file, target, "27b");
  const moved = readFileSync(file, "utf8");
  writeFileSync(file, moved.replace("<!-- issuemd:expunged: 27b -->", "<!-- issuemd:expunged: 27 -->"));
  const search = JSON.parse((await run(["find", file, "exact sibling", "--include-expunged", "--json"])).stdout);
  expect(search.matches.some(({ id }: { id: string }) => id === "27b")).toBe(false);
  expect(search.scope.complete).toBe(false);
  expect((await checkJson(file)).diagnostics.errors).toContainEqual(expect.objectContaining({ code: "E134", id: "27b" }));
  writeFileSync(file, moved.replace('path="exact.md"', 'path="bad%XX.md"'));
  const shown = JSON.parse((await run(["show", file, "27b", "--json"])).stdout);
  expect(shown).toMatchObject({ code: 1, error: expect.stringContaining("destination not recorded") });
  expect((await checkJson(file)).diagnostics.errors).toContainEqual(expect.objectContaining({ code: "E134" }));
  expect(shown).not.toHaveProperty("expungedTo");
});
