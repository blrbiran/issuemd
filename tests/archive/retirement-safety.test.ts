import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchive } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { serializeArchiveFrame } from "../zh.js";
import { legacyCriteriaMoved } from "../legacy-archive.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const root = tempDir("retirement-safety-");
function fixture() {
  const dir = mkdtempSync(join(root, "case-"));
  const ledger = join(dir, "issues.md");
  writeFileSync(ledger, canonical);
  return { dir, ledger, archive: join(dir, "issues.archive.md"), target: join(dir, "retired.md") };
}
async function ok(args: string[]) {
  const r = await run([...args, "--json"]);
  expect(r.code, r.stderr || r.stdout).toBe(0);
  return JSON.parse(r.stdout);
}
async function apply(args: string[]) {
  const preview = await ok([...args, "--dry-run"]);
  return ok([...args, "--if-unchanged", preview.ifUnchanged]);
}

test.skipIf(!archiveWrites).each(["body", "criteria"])("expunge won't remove the only live indication of a missing numeric %s frame", async (mode) => {
  const f = fixture();
  await ok(["close", f.ledger, "2", "--criteria-from-body", ...(mode === "criteria" ? ["--drop-body"] : [])]);
  if (mode === "criteria") legacyCriteriaMoved(f.ledger, "2", "");
  renameSync(f.archive, join(f.dir, "aside.md"));
  const before = readFileSync(f.ledger);
  const check = await run(["check", f.ledger, "--strict", "--json"]);
  expect(check.code).toBe(3);
  expect(JSON.parse(check.stdout).strict.failures).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W278", ids: ["2"] })]));
  const result = await run(["expunge", f.ledger, "2", "--to", f.target, "--dry-run"]);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).toContain(`archive pointer ${mode} 2`);
  expect(readFileSync(f.ledger)).toEqual(before);
  expect(existsSync(f.target)).toBe(false);
});

test.skipIf(!archiveWrites).each([false, true])("a closed archived body cannot conceal a missing evidence dependency (raw HTML: %s)", async (rawHtml) => {
  const f = fixture();
  const input = join(f.dir, "evidence.md");
  writeFileSync(input, "**复测记录（2026-12-02）**：要保存的证据。\n");
  await ok(["body", f.ledger, "2", "--append", "--body-file", input]);
  await apply(["body", f.ledger, "2", "--to-archive", "--block", "复测记录（2026-12-02）"]);
  if (rawHtml) {
    const before = readFileSync(f.ledger, "utf8");
    writeFileSync(f.ledger, before.replace("\n**外移记录**", "\n<pre>\n<!-- literal example\n</pre>\n\n**外移记录**"));
  }
  await ok(["close", f.ledger, "2", "--criteria-from-body"]);
  const prior = readFileSync(f.archive, "utf8");
  const { frames, problems } = parseArchive(Buffer.from(prior));
  expect(problems).toEqual([]);
  expect(frames.map(({ kind }) => kind)).toEqual(["evidence", "body"]);
  writeFileSync(f.archive, [...prior.split("\n").slice(0, 2), "", ...serializeArchiveFrame({ ...frames[1]!, kind: "body" })].join("\n") + "\n");
  const before = readFileSync(f.ledger);
  const preview = await run(["expunge", f.ledger, "2", "--to", f.target, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(3);
  expect(preview.stderr).toContain("evidence");
  expect(readFileSync(f.ledger)).toEqual(before);
  expect(existsSync(f.target)).toBe(false);
});

test.skipIf(!archiveWrites).each(["See #2 for the old decision.", "| # | 含义 |\n|---|---|\n| 2 | 旧裁定 |"])("a reference to an already retired numeric id does not block owner export (%s)", async (reference) => {
  const f = fixture();
  await ok(["close", f.ledger, "2", "--criteria-from-body", "--drop-body"]);
  await apply(["expunge", f.ledger, "2", "--to", join(f.dir, "first.md")]);
  const source = join(f.dir, "new-body.md");
  writeFileSync(source, `**现象**：待复核。\n\n${reference}\n\n**验收判据**：成立。\n`);
  const { id } = await ok(["new", f.ledger, "--title", "Followup", "--body-file", source]);
  await ok(["close", f.ledger, id, "--criteria-from-body", "--keep-body"]);
  await apply(["expunge", f.ledger, id, "--to", f.target]);
  expect(readFileSync(f.target, "utf8")).toContain(reference);
  expect((await run(["check", f.ledger, "--strict"])).code).toBe(0);
});

test.each(["#", "编号"])("check names a missing numeric row with closed-table ID header %s", async (alias) => {
  const f = fixture();
  await ok(["close", f.ledger, "2", "--criteria-from-body", "--drop-body"]);
  const { id } = await ok(["new", f.ledger, "--title", "Second exported issue"]);
  await ok(["close", f.ledger, id, "--status", "已修", "--criteria", "清单归档。", "--drop-body"]);
  await apply(["expunge", f.ledger, "2", id, "--to", f.target]);
  const retired = readFileSync(f.ledger, "utf8").replace(/^<!-- issuemd:expunged-proof-required:v2 .* -->\n/mu, "")
    .replace(/^<!-- issuemd:expunged-to:v2 .* -->$/mu, `<!-- issuemd:expunged-to: 2,${id} path="retired.md" -->`);
  writeFileSync(f.ledger, retired);
  const before = readFileSync(f.target, "utf8");
  const changed = before.replace(/^\| 2 \|.*\n/m, "").replace("\n| # |", `\n| ${alias} |`);
  expect(changed).not.toBe(before);
  writeFileSync(f.target, changed);
  const result = await ok(["check", f.ledger]);
  expect(result.expunged).toEqual([expect.objectContaining({ exists: true, rows: 1, missingIds: [2] })]);
  expect(result.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W287", message: expect.stringContaining("#2") }));
});

test("a numeric issue cannot retire into a target that would hide its new attachment", async () => {
  const f = fixture();
  await ok(["close", f.ledger, "2", "--criteria-from-body", "--drop-body"]);
  await apply(["expunge", f.ledger, "2", "--to", f.target]);
  await ok(["close", f.ledger, "4", "--criteria-from-body", "--keep-body"]);
  const target = readFileSync(f.target, "utf8") + "\n```md\nUnclosed appendix example\n";
  writeFileSync(f.target, target);
  const ledger = readFileSync(f.ledger);
  const preview = await run(["expunge", f.ledger, "4", "--to", f.target, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(3);
  expect(preview.stderr).toContain("hide the attachment");
  expect(readFileSync(f.ledger)).toEqual(ledger);
  expect(readFileSync(f.target, "utf8")).toBe(target);
});

test("retiring numeric 2 does not implicitly reserve suffix 2a", async () => {
  const f = fixture();
  await ok(["close", f.ledger, "2", "--criteria-from-body", "--drop-body"]);
  await apply(["expunge", f.ledger, "2", "--to", join(f.dir, "first.md")]);
  const source = join(f.dir, "new-body.md");
  writeFileSync(source, "**现象**：待复核。\n\n| # | 含义 |\n|---|---|\n| 2a | 尚未登记 |\n\n**验收判据**：成立。\n");
  const { id } = await ok(["new", f.ledger, "--title", "Suffix reference", "--body-file", source]);
  await ok(["close", f.ledger, id, "--criteria-from-body", "--keep-body"]);
  const before = readFileSync(f.ledger);
  const result = await run(["expunge", f.ledger, id, "--to", f.target, "--dry-run"]);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).toContain("#2a");
  expect(readFileSync(f.ledger)).toEqual(before);
  expect(existsSync(f.target)).toBe(false);
});
