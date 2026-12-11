import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { archiveWrites, pinnedDate, tempDir } from "../kit.js";

pinnedDate("2026-12-12");
const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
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
