import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha, readArchiveFor } from "../../src/archive-file.js";
import { expungeAttachmentChunk, planExpunge } from "../../src/expunge.js";
import { inventoryExpungeTo, setExpungeTo } from "../../src/expunge-to.js";
import { parseLedger } from "../../src/ledger.js";
import { __setTestHook } from "../../src/io.js";
import { archiveWrites, pinnedDate, tempDir } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

pinnedDate("2026-12-12");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const anchor = "issuemd-evidence-1";
const evidence = `<a id="${anchor}"></a>\n\n### Evidence from Issue #1\n\n~~~\n**现场**：字节保留\n~~~`;
const body = "**现象**：例子。\n\n**现场**：字节保留\n\n**结果**：二号取证。\n\n**验收判据**：保留原文。\n";
const read = (path: string) => readFileSync(path, "utf8");

async function setup(kept: boolean, twice = false) {
  const dir = tempDir("issuemd-expunge-evidence-");
  const ledger = join(dir, "Ledger.md");
  const target = join(dir, "closed.md");
  const archive = join(dir, "Ledger.archive.md");
  const input = join(dir, "source.md");
  writeFileSync(ledger, template);
  writeFileSync(input, body);
  expect((await run(["new", ledger, "--title", "证据", "--body-file", input])).code).toBe(0);
  expect((await run(["body", ledger, "1", "--move-evidence", "现场"])).code).toBe(0);
  if (twice) expect((await run(["body", ledger, "1", "--move-evidence", "结果"])).code).toBe(0);
  expect((await run(["close", ledger, "1", ...(kept ? ["--keep-body"] : [])])).code).toBe(0);
  expect(read(ledger)).toContain(evidence);
  return { ledger, target, archive, dir, argv: ["expunge", ledger, "1", "--to", target] };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

// Reproduce the old export effect: the recorded row and body pointer traveled,
// while the generated evidence definition stayed under the ledger's appendix.
async function historicExport(cell = "1-1") {
  const f = await setup(false);
  const before = read(f.ledger).replace(/^\| 1 \|/m, `| ${cell} |`);
  const withoutDefinition = parseLedger(before.replace(evidence, ""));
  const frames = readArchiveFor(f.ledger).parsed!.frames;
  const legacy = planExpunge(withoutDefinition, ["1"], { frames, load: (frame) => frame.payload });
  if ("error" in legacy) throw new Error(legacy.error);
  const retired = parseLedger(legacy.lines.join("\n"));
  const lines = setExpungeTo(legacy.lines, inventoryExpungeTo(retired), { ids: [1], path: "closed.md" })!;
  const source = lines.join("\n").trimEnd() + `\n\n${evidence}\n`;
  const attachments = legacy.attachments.map(({ id, chunks }) =>
    `\n## Attachments of #${id}\n\n${chunks.map((chunk) => expungeAttachmentChunk(chunk)).join("\n\n")}\n`).join("");
  writeFileSync(f.target, `# Expunged rows from Ledger.md\n\n${legacy.header.join("\n")}\n${legacy.rows.join("\n")}\n${attachments}`);
  expect(read(f.target)).not.toContain(anchor);
  writeFileSync(f.ledger, source);
  expect((await run(["check", f.ledger, "--strict"])).stdout).toContain("W289");
  return { ...f, repair: ["sync", f.ledger, "--repair-export", "1"], source, exported: read(f.target), archived: read(f.archive) };
}

test.skipIf(!archiveWrites)("historic repair accepts an indented suffix peer exported verbatim", async () => {
  const f = await historicExport();
  const row = "   | 1a | 已修 | P2 | Indented peer | Verified. |";
  const source = f.source.replace("\n## 正文", `${row}\n\n## 正文`);
  expect(source).not.toBe(f.source);
  writeFileSync(f.ledger, source);
  const args = ["expunge", f.ledger, "1a", "--to", f.target];
  const declare = await run([...args, "--dry-run", "--json"]);
  expect(declare.code).toBe(0);
  expect((await run([...args, "--if-unchanged", JSON.parse(declare.stdout).ifUnchanged])).code).toBe(0);
  expect(read(f.target).split("\n")).toContain(row);
  const repair = await repairPreview(f);
  expect((await repairApply(f, repair.ifUnchanged)).code).toBe(0);
  expect(read(f.target).split("\n")).toContain(row);
  expect(read(f.target)).toContain(evidence);
  expect((await run(["check", f.ledger, "--strict"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("historic repair verifies a declared closed status in a mixed export", async () => {
  const f = await historicExport();
  const source = f.source.replace("| 未分类 | closed |", "| 未分类 | closed |\n| 已复核 | closed |");
  const target = f.exported.replace(/^\| 1-1 \| [^|]+ \|/m, "| 1-1 | 已复核 |");
  expect(source).not.toBe(f.source);
  expect(target).not.toBe(f.exported);
  writeFileSync(f.ledger, source);
  writeFileSync(f.target, target);
  const preview = await run([...f.repair, "--dry-run", "--json"]);
  expect({ code: preview.code, error: preview.stderr }).toEqual({ code: 0, error: "" });
  expect(JSON.parse(preview.stdout).diff).toContain(`+${evidence.replaceAll("\n", "\n+")}`);
  expect(read(f.ledger)).toBe(source);
  expect(read(f.target)).toBe(target);
});

test.skipIf(!archiveWrites)("historic repair previews a fully proved singleton with byte-faithful evidence", async () => {
  const f = await historicExport();
  const p = await run([...f.repair, "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  const result = JSON.parse(p.stdout);
  expect(result.target).toMatchObject({ file: "closed.md", reused: false });
  expect(result.diff).toContain(`+${evidence.replaceAll("\n", "\n+")}`);
  expect(result.diff).toContain(`-${evidence.replaceAll("\n", "\n-")}`);
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(f.exported);
  expect(read(f.archive)).toBe(f.archived);
});

if (archiveWrites) test.each([
  ["a different owner", /Ledger\.md/, "Other.md", "owner"],
  ["an overlapping row", /^(\| 1-1 \|[^\n]+)\n/m, "$1\n| 1-2 | 已解决 | 重叠 | 2026-12-12 | 重叠 |\n", "row"],
  ["a row with an open status", /^\| 1-1 \| [^|]+ \|/m, "| 1-1 | 未决 |", "row"],
  ["a duplicate attachment", /\n(## Attachments of #1[\s\S]+)$/, "\n$1\n$1", "attachment"],
  ["a quoted attachment marker", /\n(## Attachments of #1[\s\S]+)$/, "\n<!--\n$1-->\n", "attachment"],
  ["a cross-owner attachment reference", /$/, `\n[still needed](#${anchor})\n`, "attachment"],
])("historic repair rejects %s", async (_name, pattern, replacement, reason) => {
  const f = await historicExport();
  const invalid = f.exported.replace(pattern, replacement);
  expect(invalid).not.toBe(f.exported);
  writeFileSync(f.target, invalid);
  const refused = await run([...f.repair, "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain(reason);
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(invalid);
  expect(read(f.archive)).toBe(f.archived);
});

test.skipIf(!archiveWrites)("historic repair rejects physical duplicate frames", async () => {
  const f = await historicExport();
  const duplicate = f.archived + "\n" + f.archived.slice(f.archived.indexOf("### "));
  writeFileSync(f.archive, duplicate);
  const refused = await run([...f.repair, "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("duplicate");
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(f.exported);
  expect(read(f.archive)).toBe(duplicate);
});
test.skipIf(!archiveWrites)("historic repair refuses a target that find would skip for missing registered rows", async () => {
  const f = await historicExport();
  const source = f.source.replace("issuemd:expunged: 1 -->", "issuemd:expunged: 1-2 -->")
    .replace('issuemd:expunged-to: 1 path="closed.md"', 'issuemd:expunged-to: 1-2 path="closed.md"');
  expect(source).not.toBe(f.source);
  writeFileSync(f.ledger, source);
  const result = await run([...f.repair, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("recorded rows");
  expect(read(f.ledger)).toBe(source);
  expect(read(f.target)).toBe(f.exported);
});

test.skipIf(!archiveWrites)("historic repair rejects a linked attachment owned by another recorded export", async () => {
  const f = await historicExport();
  const other = join(f.dir, "other.md");
  const otherExport = f.exported.slice(0, f.exported.indexOf("\n## Attachments")).replace(/^\| 1-1 \|/m, "| 2 |") +
    `\n## Attachments of #2\n\n\`\`\`\n[still needed](#${anchor})\n\`\`\`\n`;
  writeFileSync(other, otherExport);
  const source = f.source.replace(/^(<!-- issuemd:expunged-to:[^\n]+)$/m, '$1\n<!-- issuemd:expunged-to: 2 path="other.md" -->');
  writeFileSync(f.ledger, source);
  const result = await run([...f.repair, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("attachment reference");
  expect(read(f.ledger)).toBe(source);
  expect(read(f.target)).toBe(f.exported);
  expect(read(other)).toBe(otherExport);
});

test.skipIf(!archiveWrites)("historic repair does not move a proved definition if a second definition lacks an owner link", async () => {
  const f = await historicExport();
  const source = f.source + `\n${evidence.replace(anchor, `${anchor}-2`)}\n`;
  writeFileSync(f.ledger, source);
  const result = await run([...f.repair, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`no verified generated owner-body link to #${anchor}-2`);
  expect(read(f.ledger)).toBe(source);
  expect(read(f.target)).toBe(f.exported);
  expect(read(f.archive)).toBe(f.archived);
});

test.skipIf(!archiveWrites)("historic repair cannot use a body pointer quoted inside an attachment", async () => {
  const f = await historicExport();
  const forged = f.exported.replace(/^```\n(<!-- issuemd:archived kind=body[^\n]+)\n```$/m, "```\n~~~\n$1\n~~~\n```");
  expect(forged).not.toBe(f.exported);
  writeFileSync(f.target, forged);
  const result = await run([...f.repair, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("original body pointer");
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(forged);
});

test.skipIf(!archiveWrites)("historic repair requires one integer ID and does not choose the last of repeated flags", async () => {
  const f = await historicExport();
  for (const idFlags of [["--repair-export", "1-1"], ["--repair-export", "1a"], ["--repair-export", "2", "--repair-export", "1"]]) {
    expect((await run(["sync", f.ledger, ...idFlags, "--dry-run"])).code).toBe(2);
  }
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(f.exported);
});

test.skipIf(!archiveWrites)("historic repair cannot use a pointer hidden among arbitrary attachment prose", async () => {
  const f = await historicExport();
  const marker = f.exported.match(/^<!-- issuemd:archived kind=body[^\n]+ -->$/m)?.[0];
  expect(marker).toBeDefined();
  const forged = f.exported.replace(`\`\`\`\n${marker}\n\`\`\``, `\`\`\`\narbitrary prose\n${marker}\nmore prose\n\`\`\``);
  expect(forged).not.toBe(f.exported);
  writeFileSync(f.target, forged);
  const result = await run([...f.repair, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("original body pointer");
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(forged);
});

test.skipIf(!archiveWrites)("historic repair rejects a foreign body pointer interleaved in the selected attachment", async () => {
  const f = await historicExport();
  const marker = f.exported.match(/^<!-- issuemd:archived kind=body[^\n]+ -->$/m)?.[0];
  expect(marker).toBeDefined();
  const forged = f.exported.replace(`\`\`\`\n${marker}\n\`\`\``,
    `\`\`\`\n${marker}\n<!-- issuemd:archived kind=body key=2 sha256=0000000000000000 -->\n\`\`\``);
  expect(forged).not.toBe(f.exported);
  writeFileSync(f.target, forged);
  const result = await run([...f.repair, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("original body pointer");
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(forged);
});

test.skipIf(!archiveWrites)("historic repair cannot remove a definition still linked with URL-normalized whitespace", async () => {
  const f = await historicExport();
  // These live in a separate section; only the reference scan sees them,
  // and the literal spelling alone misses the split anchor.
  const variants = [
    `\n## Unowned\n\n[keep](#issuemd-evi\tdence-1)\n`,
    `\n## Unowned\n\n<a\n  href="#issuemd-evi\ndence-1">keep</a>\n`,
    `\n## Unowned\n\n<a href="#issuemd-evi&#9;dence-&#49;">keep</a>\n`,
  ];
  for (const tail of variants) {
    const source = f.source + tail;
    writeFileSync(f.ledger, source);
    const result = await run([...f.repair, "--dry-run"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("reference");
    expect(read(f.ledger)).toBe(source);
    expect(read(f.target)).toBe(f.exported);
  }
});

test.skipIf(!archiveWrites)("historic repair does not overwrite a ledger edit made during final dependency verification", async () => {
  const f = await historicExport();
  const p = await repairPreview(f);
  const edited = f.source.replace("## 附录", "## 附录\n\n编辑在验证期间");
  expect(edited).not.toBe(f.source);
  let once = false;
  const old = __setTestHook((stage) => {
    if (stage !== "repair-export-before-ledger-rename" || once) return;
    once = true;
    writeFileSync(f.ledger, edited);
  });
  try {
    const result = await repairApply(f, p.ifUnchanged);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("changed after it was read");
  } finally { __setTestHook(old); }
  expect(once).toBe(true);
  expect(read(f.ledger)).toBe(edited);
});

const repairPreview = async (f: Awaited<ReturnType<typeof historicExport>>) => {
  const p = await run([...f.repair, "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  return JSON.parse(p.stdout);
};

const repairApply = (f: Awaited<ReturnType<typeof historicExport>>, token: string) => run([...f.repair, "--if-unchanged", token, "--json"]);

const carried = `\n\`\`\`\n${evidence}\n\`\`\`\n`;

test.skipIf(!archiveWrites)("historic repair applies its reviewed byte effects and leaves the evidence searchable", async () => {
  const f = await historicExport("1");
  const p = await repairPreview(f);
  expect((await repairApply(f, p.snapshot)).code).toBe(4);
  expect((await repairApply(f, p.ifUnchanged)).code).toBe(0);
  expect(read(f.ledger)).toBe(f.source.replace(`${evidence}\n`, ""));
  expect(read(f.target)).toBe(f.exported + carried);
  expect(read(f.archive)).toBe(f.archived);
  expect((await run(["check", f.ledger, "--strict"])).code).toBe(0);
  const found = await run(["find", f.ledger, "字节保留", "--include-expunged", "--json"]);
  expect(found.code).toBe(0);
  expect(JSON.parse(found.stdout).matches).toEqual([expect.objectContaining({ id: "1", where: "expunge", text: "**现场**：字节保留" })]);
});

test.skipIf(!archiveWrites)("historic repair reuses only the complete exact attachment after interruption", async () => {
  const f = await historicExport();
  const p = await repairPreview(f);
  const old = __setTestHook((stage) => { if (stage === "ledger-write") throw new Error("interrupted"); });
  try {
    const stopped = await repairApply(f, p.ifUnchanged);
    expect(stopped.code).toBe(2);
    expect(stopped.stderr).toContain("ledger was not changed");
  } finally { __setTestHook(old); }
  const published = read(f.target);
  expect(published).toBe(f.exported + carried);
  expect(read(f.ledger)).toBe(f.source);
  expect((await repairApply(f, p.ifUnchanged)).code).toBe(4);
  const bad = [published + carried, published.replace("字节保留", "different"), published.slice(0, -4)];
  for (const target of bad) {
    writeFileSync(f.target, target);
    const refused = await run([...f.repair, "--dry-run"]);
    expect(refused.code).toBe(3);
    expect(read(f.target)).toBe(target);
    expect(read(f.ledger)).toBe(f.source);
  }
  writeFileSync(f.target, published);
  const retry = await repairPreview(f);
  expect(retry.target.reused).toBe(true);
  expect(retry.diff).not.toContain("+++ b/closed.md");
  expect((await repairApply(f, retry.ifUnchanged)).code).toBe(0);
  expect(read(f.target)).toBe(published);
  expect(read(f.archive)).toBe(f.archived);
  expect((await run(["check", f.ledger, "--strict"])).code).toBe(0);
});

if (archiveWrites) test.each([
  ["the target before fresh read-back", "expunge-target-renamed", "target"],
  ["the target after read-back", "expunge-target-verified", "target"],
  ["the archive just before ledger replacement", "repair-export-before-ledger-rename", "archive"],
  ["the target just before ledger replacement", "repair-export-before-ledger-rename", "target"],
])("historic repair keeps the ledger when %s is replaced", async (_label, at, dependency) => {
  const f = await historicExport();
  const p = await repairPreview(f);
  const path = dependency === "target" ? f.target : f.archive;
  let replaced = false;
  const old = __setTestHook((stage) => {
    if (stage !== at || replaced) return;
    replaced = true;
    // Same bytes, new entry. A content-only guard would accept the swap.
    renameSync(path, join(f.dir, "previous.md"));
    writeFileSync(path, read(join(f.dir, "previous.md")));
  });
  try { expect((await repairApply(f, p.ifUnchanged)).code).toBe(4); }
  finally { __setTestHook(old); }
  expect(replaced).toBe(true);
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.archive)).toBe(f.archived);
});

test.skipIf(!archiveWrites)("historic repair keeps the ledger when target directory durability is unavailable", async () => {
  const f = await historicExport();
  const p = await repairPreview(f);
  const old = __setTestHook((stage) => {
    if (stage === "fsync-dir") throw Object.assign(new Error("directory sync unsupported"), { code: "ENOTSUP" });
  });
  try {
    const stopped = await repairApply(f, p.ifUnchanged);
    expect(stopped.code).toBe(3);
    expect(stopped.stderr).toContain("durability");
  } finally { __setTestHook(old); }
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.archive)).toBe(f.archived);
  expect(read(f.target)).toBe(f.exported + carried);
  const retry = await repairPreview(f);
  expect(retry.target.reused).toBe(true);
  expect((await repairApply(f, retry.ifUnchanged)).code).toBe(0);
});

test.skipIf(!archiveWrites)("historic repair previews on Windows without offering an apply command", async () => {
  const f = await historicExport();
  const token = (await repairPreview(f)).ifUnchanged;
  const previous = process.env.ISSUEMD_TEST_PLATFORM;
  process.env.ISSUEMD_TEST_PLATFORM = "win32";
  try {
    const p = await repairPreview(f);
    expect(p.diff).toContain("+++ b/closed.md");
    expect(p.ifUnchanged).toBeUndefined();
    expect(p.nextCommand).toBeUndefined();
    expect(p.report).toContain("Windows");
    const text = await run([...f.repair, "--dry-run"]);
    expect(text.code).toBe(0);
    expect(text.stderr).toContain("read-only preview");
    expect(text.stderr).not.toContain("next:");
    expect(text.stderr).not.toContain("--if-unchanged");
    const refused = await repairApply(f, token);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("Windows");
  } finally {
    if (previous === undefined) delete process.env.ISSUEMD_TEST_PLATFORM;
    else process.env.ISSUEMD_TEST_PLATFORM = previous;
  }
  expect(read(f.ledger)).toBe(f.source);
  expect(read(f.target)).toBe(f.exported);
  expect(read(f.archive)).toBe(f.archived);
});

test.skipIf(archiveWrites)("Windows can inspect older archived evidence without issuing an apply token", async () => {
  const dir = tempDir("issuemd-windows-repair-");
  const ledger = join(dir, "Ledger.md");
  const target = join(dir, "closed.md");
  const archive = join(dir, "Ledger.archive.md");
  const source = template.replace("## 怎么用", '<!-- issuemd:high-water: 1 -->\n<!-- issuemd:expunged: 1 -->\n<!-- issuemd:expunged-to: 1 path="closed.md" -->\n\n## 怎么用').trimEnd() + `\n\n${evidence}\n`;
  const payload = ["### Issue 1: 证据", "", `**现场**： [移动证据](#${anchor})`];
  const archived = [...ARCHIVE_HEADER("Ledger.md"), "", ...serializeArchiveFrame({ kind: "body", key: "1", date: "2026-12-12", payload }), ""].join("\n");
  const exported = `# Expunged rows from Ledger.md\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1-1 | 已修 | P2 | 证据 | 保留原文。 |\n\n## Attachments of #1\n\n\`\`\`\n<!-- issuemd:archived kind=body key=1 sha256=${payloadSha(payload).slice(0, 16)} -->\n\`\`\`\n`;
  for (const [file, text] of [[ledger, source], [target, exported], [archive, archived]] as const) writeFileSync(file, text);
  const args = ["sync", ledger, "--repair-export", "1"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect({ code: preview.code, error: preview.stderr }).toEqual({ code: 0, error: "" });
  const view = JSON.parse(preview.stdout);
  expect(view.diff).toContain(`+${evidence.replaceAll("\n", "\n+")}`);
  expect(view.nextCommand).toBeUndefined();
  expect(view.ifUnchanged).toBeUndefined();
  const refusal = await run([...args, "--if-unchanged", `${view.snapshot}-${"0".repeat(48)}`]);
  expect(refusal.code).toBe(2);
  expect(refusal.stderr).toContain("preview-only on Windows");
  for (const [file, text] of [[ledger, source], [target, exported], [archive, archived]] as const) expect(read(file)).toBe(text);
});

const preview = ({ argv }: Fixture) => run([...argv, "--dry-run", "--json"]);
const apply = ({ argv }: Fixture, token: string) => run([...argv, "--if-unchanged", token, "--json"]);

async function proveCarry(kept: boolean) {
  const f = await setup(kept);
  const before = read(f.ledger);
  const oldArchive = kept ? undefined : read(f.archive);
  const p = await preview(f);
  expect(p.code).toBe(0);
  const plan = JSON.parse(p.stdout);
  expect(plan.attachments[0]).toMatchObject({ id: "1" });
  expect(plan.diff).toContain(`+${evidence.replaceAll("\n", "\n+")}`);
  expect(read(f.ledger)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
  const applied = await apply(f, plan.ifUnchanged);
  expect(applied.code).toBe(0);
  expect(read(f.target)).toContain(evidence);
  expect(read(f.ledger)).not.toContain(anchor);
  if (oldArchive !== undefined) expect(read(f.archive)).toBe(oldArchive);
  expect((await run(["check", f.ledger, "--strict"])).code).toBe(0);
}

test("expunge carries a generated evidence block linked by its kept body", () => proveCarry(true));
test.skipIf(!archiveWrites)("expunge carries a generated evidence block linked by its archived body", () => proveCarry(false));

test("adjacent generated evidence moves with both original anchors", async () => {
  const f = await setup(true, true);
  const p = await preview(f);
  expect(p.code).toBe(0);
  expect((await apply(f, JSON.parse(p.stdout).ifUnchanged)).code).toBe(0);
  expect(read(f.target)).toContain(evidence);
  expect(read(f.target)).toContain(`<a id="${anchor}-2"></a>`);
  expect(read(f.target)).toContain("**结果**：二号取证。");
  expect(read(f.ledger)).not.toContain(anchor);
});

test.skipIf(!archiveWrites)("archive evidence linked from another closed body is not exclusive", async () => {
  const f = await setup(false);
  const input = join(f.dir, "remaining.md");
  writeFileSync(input, `**现象**：[共用](#${anchor})\n\n**验收判据**：保留。\n`);
  expect((await run(["new", f.ledger, "--title", "保留", "--body-file", input])).code).toBe(0);
  expect((await run(["close", f.ledger, "2"])).code).toBe(0);
  const before = read(f.ledger);
  const p = await preview(f);
  expect(p.code).toBe(3);
  expect(p.stderr).toContain("archive body 2");
  expect(read(f.ledger)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
});

test.each([
  ["a retained link", `\n## Unowned\n\n[keep](#${anchor})\n`],
  ["a retained encoded link", "\n## Unowned\n\n[keep](#issuemd-evidence-&#37;31)\n"],
  ["a duplicate definition", `\n## Unowned\n\n<span id="${anchor}"></span>\n`],
  ["loose text in the evidence section", "\nloose text immediately after the evidence\n"],
])("expunge refuses %s without creating a target", async (kind, tail) => {
  const f = await setup(true);
  const source = read(f.ledger);
  const before = kind === "loose text in the evidence section" ? source.replace(evidence, evidence + tail) : source + tail;
  writeFileSync(f.ledger, before);
  const p = await preview(f);
  expect(p.code).toBe(3);
  expect(p.stderr).toContain("#1 has moved evidence");
  expect(read(f.ledger)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
});

test.skipIf(!archiveWrites)("archive changes are refused both after the preview and while locked", async () => {
  const f = await setup(false);
  const source = read(f.ledger);
  const archived = read(f.archive);
  for (const locked of [false, true]) {
    const p = await preview(f);
    expect(p.code).toBe(0);
    const revise = () => writeFileSync(f.archive, archived + "\n");
    const old = __setTestHook((stage) => { if (locked && stage === "expunge-locked") revise(); });
    if (!locked) revise();
    try {
      const result = await apply(f, JSON.parse(p.stdout).ifUnchanged);
      expect(result.code).toBe(4);
      expect(read(f.ledger)).toBe(source);
      expect(existsSync(f.target)).toBe(false);
      expect(read(f.archive)).toBe(archived + "\n");
    } finally { __setTestHook(old); }
    writeFileSync(f.archive, archived);
  }
  renameSync(f.archive, join(f.dir, "unavailable.md"));
  expect((await preview(f)).code).toBe(3);
  expect(existsSync(f.target)).toBe(false);
});

test("a generated-looking link inside a multiline code span cannot prove ownership", async () => {
  const f = await setup(true);
  const before = read(f.ledger).replace("**现象**：例子。\n\n", "**现象**：例子 `\n延续\n")
    .replace(`](#${anchor})\n\n**结果**：二号取证。`, `](#${anchor})\n延续\n**结果**：二号取证。\``);
  writeFileSync(f.ledger, before);
  const p = await preview(f);
  expect(p.code).toBe(3);
  expect(p.stderr).toContain("no verified owner-body link");
  expect(read(f.ledger)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
});

test.skipIf(!archiveWrites)("a torn archive tail cannot prove the absence of other incoming links", async () => {
  const f = await setup(false);
  const source = read(f.ledger);
  const complete = read(f.archive);
  const torn = complete + complete.slice(complete.indexOf("### "), -4);
  writeFileSync(f.archive, torn);
  const result = await preview(f);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("archive cannot be verified");
  expect(read(f.ledger)).toBe(source);
  expect(existsSync(f.target)).toBe(false);
});

test.skipIf(!archiveWrites)("a frozen pointer in a kept body cannot claim an archived body", async () => {
  const f = await setup(false);
  const pointer = read(f.ledger).split("\n").find(line => line.startsWith("<!-- issuemd:archived kind=body key=1 "))!;
  expect(pointer).toBeDefined();
  const input = join(f.dir, "retained.md");
  writeFileSync(input, `**现象**：保留。\n\nPLACEHOLDER-POINTER\n\n**验收判据**：保持打开。\n`);
  expect((await run(["new", f.ledger, "--title", "保留", "--body-file", input])).code).toBe(0);
  expect((await run(["close", f.ledger, "2", "--keep-body"])).code).toBe(0);
  const before = read(f.ledger).replace(pointer, "").replace("PLACEHOLDER-POINTER", pointer);
  writeFileSync(f.ledger, before);
  const result = await preview(f);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("no verified owner-body link");
  expect(read(f.ledger)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
});

test.each(["1", "1-1"])("target-first recovery reuses exactly one row and identical attachments for %s", async (cell) => {
  const f = await setup(true);
  const source = read(f.ledger).replace(/^\| 1 \|/m, `| ${cell} |`);
  if (cell !== "1") writeFileSync(f.ledger, source);
  const p = await preview(f);
  expect(p.code).toBe(0);
  const plan = JSON.parse(p.stdout);
  const old = __setTestHook((stage) => { if (stage === "ledger-write") throw new Error("injected after target publication"); });
  try {
    const stopped = await apply(f, plan.ifUnchanged);
    expect(stopped.code).toBe(2);
    expect(stopped.stderr).toContain("ledger was not changed");
  } finally { __setTestHook(old); }
  expect(read(f.ledger)).toBe(source);
  const published = read(f.target);
  expect(published).toContain(evidence);
  expect((await apply(f, plan.ifUnchanged)).code).toBe(4);
  const row = new RegExp(`^(\\| ${cell} \\|[^\\n]+)\\n`, "m");
  const alternatives = [published.replace(row, "$1\n$1\n"),
    published.replace("| 证据 |", "| 意外改过 |"), published.replace("字节保留", "修改附件"),
    published.slice(0, published.indexOf("\n## Attachments")), published.replace(row, ""),
    published.replace("# Expunged rows from Ledger.md", "# Expunged rows from Other.md")];
  for (const changed of alternatives) {
    expect(changed).not.toBe(published);
    writeFileSync(f.target, changed);
    expect((await preview(f)).code).toBe(3);
    expect(read(f.target)).toBe(changed);
    expect(read(f.ledger)).toBe(source);
  }
  writeFileSync(f.target, published);
  const retry = await preview(f);
  expect(retry.code).toBe(0);
  expect(JSON.parse(retry.stdout).target).toMatchObject({ appendedRows: 0, appendedAttachments: 0 });
  expect((await apply(f, JSON.parse(retry.stdout).ifUnchanged)).code).toBe(0);
  expect(read(f.target)).toBe(published);
  expect(read(f.ledger)).not.toContain(anchor);
});
