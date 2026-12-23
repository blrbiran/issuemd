import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { STATUS_CLASSES } from "../../src/ledger-check.js";
import { directoryEntries, prepareArchive, siblingArchives } from "../../src/archive-file.js";
import { archivedPointers, parseLedger } from "../../src/ledger.js";
import { canonical, tempDir, archiveWrites, pinnedDate } from "../kit.js";
import { ledgerArgument, pathArgument } from "../../src/cli-text.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 39 Task 13: help and reference text match the contract (#232 #254
// #257 #193), and a copied or renamed ledger is told how to bring its
// archive along instead of 32 "restore it from git" lines (#258).

const root = tempDir("issuemd-round39-docs-");
const reference = (name: string) => readFileSync(new URL(`../../skills/issuemd/references/${name}`, import.meta.url), "utf8");
let seq = 0;
const freshDir = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  return dir;
};
const fixture = (text = canonical) => {
  const path = join(freshDir(), "x.md");
  writeFileSync(path, text);
  return path;
};
const input = (text: string) => {
  const path = join(root, `in-${++seq}.md`);
  writeFileSync(path, text);
  return path;
};

// ---- #232 ---------------------------------------------------------------

test("#232: reading.md names the real show --json keys, not a `row` object", () => {
  const reading = reference("reading.md");
  const line = reading.split("\n").find((text) => text.startsWith("issuemd show FILE 65 --json"))!;
  expect(line).not.toMatch(/\brow\b/);
  expect(line).toContain("id/status/priority/summary");
  for (const name of ["reading.md", "writing.md"]) expect(reference(name)).not.toContain('"row"');
});

test("#232: --status help lists every open and closed status from the one status table", async () => {
  const help = (await run(["narrow", "--help"])).stdout;
  expect(help).not.toContain("open status (未决)");
  const open = Object.entries(STATUS_CLASSES).filter(([, kind]) => kind === "open").map(([status]) => status);
  const closed = Object.entries(STATUS_CLASSES).filter(([, kind]) => kind === "closed").map(([status]) => status);
  expect(help).toContain(open.join(" / "));
  expect(help).toContain(closed.join(" / "));
  expect(help).toContain("default 未决");
  // list and narrow share the one sentence.
  const listHelp = (await run(["list", "--help"])).stdout;
  const statusText = (text: string) => text.slice(text.indexOf("--status <S>"), text.indexOf("\n  --", text.indexOf("--status <S>")));
  expect(statusText(listHelp)).toBe(statusText(help));
});

for (const status of ["部分解决", "观察"]) {
  test(`#232: narrow --status ${status} is accepted`, async () => {
    const path = fixture();
    const result = await run(["narrow", path, "2", "--criteria", "重启后保持上次宽度。", "--status", status, "--note", "probe", "--dry-run"]);
    expect(result.code).toBe(0);
    expect(result.stderr + result.stdout).toContain(`→ ${status}`);
  });
}

// ---- #254 ---------------------------------------------------------------

test("#254: check-codes.md defines all four summary groups", () => {
  const codes = reference("check-codes.md");
  for (const group of ["`format N`", "`artifacts N`", "`strict N`", "`other N`"]) expect(codes).toContain(group);
  expect(codes).toMatch(/`other N`[^\n]*W203[^\n]*W264/);
});

// ---- #257 ---------------------------------------------------------------

const TWO = "**现象x**：x\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n";
async function withTwoCriteria(): Promise<string> {
  const path = fixture();
  expect((await run(["body", path, "2", "--body-file", input(TWO), "--drop-criteria"])).code).toBe(0);
  return path;
}

test("#257: --drop-criteria prints one criteria receipt, not a second block receipt", async () => {
  const path = await withTwoCriteria();
  const result = await run(["body", path, "2", "--body-file", input("**现象**：z\n"), "--drop-criteria", "--dry-run"]);
  expect(result.code).toBe(0);
  const receipts = result.stderr.split("\n").filter((line) => !line.startsWith("body blocks:") && !line.startsWith("warning: ") && /验收判据|criteria items/.test(line));
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toContain("removed 2 of 2 criteria items");
  expect(receipts[0]).toContain("**验收判据**");
  // The other removed block is still named.
  expect(result.stderr).toMatch(/removed non-empty block\(s\) from this body: 现象x \(/);
  const applied = JSON.parse((await run(["body", path, "2", "--body-file", input("**现象**：z\n"), "--drop-criteria", "--json"])).stdout);
  const w280 = applied.warnings.filter((warning: { code: string }) => warning.code === "W280").map((warning: { label: string }) => warning.label);
  expect(w280).toEqual(["现象x"]);
  expect(applied.warnings.some((warning: { code: string }) => warning.code === "W276")).toBe(true);
  expect(applied.blocks.removed.map((block: { label: string }) => block.label)).toEqual(["现象x"]);
  expect((await run(["show", path, "2", "--body-only"])).stdout).toContain("**验收判据**\n");
});

// ---- #193 ---------------------------------------------------------------

// ---- #258 ---------------------------------------------------------------

/** x.md with #2 and #3 closed into x.archive.md, then copied to y.md beside it. */
async function copiedBeside() {
  const path = fixture();
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await run(["close", path, "3", "--criteria-from-body"])).code).toBe(0);
  const copy = join(path, "..", "y.md");
  copyFileSync(path, copy);
  return { path, copy };
}

test.skipIf(!archiveWrites)("#258: text check rolls a missing archive into one W278 line naming the sibling archive", async () => {
  const { copy } = await copiedBeside();
  const checked = await run(["check", copy]);
  expect(checked.code).toBe(0);
  const w278 = checked.stdout.split("\n").filter((line) => line.includes("y.archive.md"));
  expect(w278).toHaveLength(1);
  expect(checked.stdout).toContain("warning W278 x1");
  expect(w278[0]).toContain("copied or renamed");
  expect(w278[0]).toContain("'x.archive.md'");
  expect(w278[0]).toContain("preview recovery: issuemd archive");
  expect(w278[0]).toContain(`issuemd archive ${ledgerArgument(copy)} --adopt ${pathArgument(realpathSync(join(copy, "..", "x.archive.md")))} --dry-run`);
  // --json carries the same one entry, naming every issue it affects (round 27).
  const json = JSON.parse((await run(["check", copy, "--json"])).stdout);
  const entries = json.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W278");
  expect(entries.map((warning: { ids: string[] }) => warning.ids)).toEqual([["2", "3"]]);
  for (const entry of entries) expect(entry.message).toContain("x.archive.md");
});

test.skipIf(!archiveWrites)("#258: a missing archive is one --json W278 with its file, ids and the advisory flag", async () => {
  const { copy } = await copiedBeside();
  const json = JSON.parse((await run(["check", copy, "--json"])).stdout);
  for (const list of [json.diagnostics.warnings, json.diagnostics.warnings]) {
    const entries = list.filter((warning: { code: string }) => warning.code === "W278");
    expect(entries).toHaveLength(1);
    expect(Object.keys(entries[0]).sort()).toEqual(["advisory", "code", "file", "ids", "line", "message"]);
  }
});

test.skipIf(!archiveWrites)("#258: several viable companions require choosing the original", async () => {
  const { path, copy } = await copiedBeside();
  const archive = readFileSync(join(path, "..", "x.archive.md"), "utf8").replace("ledger=x.md -->", "ledger=other.md -->");
  writeFileSync(join(path, "..", "other.archive.md"), archive);
  const checked = await run(["check", copy, "--strict"]);
  expect(checked.code).toBe(3);
  expect(checked.stdout).toContain("'other.archive.md', 'x.archive.md'");
  expect(checked.stdout).toContain("choose the original matching companion");
  expect(checked.stdout).not.toContain("preview recovery:");
});

test.skipIf(!archiveWrites)("#258: with no matching sibling the hint still says how to handle a copy", async () => {
  const { copy } = await copiedBeside();
  const elsewhere = join(freshDir(), "z.md");
  copyFileSync(copy, elsewhere);
  const checked = await run(["check", elsewhere]);
  const w278 = checked.stdout.split("\n").filter((line) => line.includes("z.archive.md"));
  expect(w278).toHaveLength(1);
  expect(w278[0]).toContain("copied or renamed");
  expect(w278[0]).toContain("restore it (for example from git)");
  expect(w278[0]).toContain(`issuemd archive ${ledgerArgument(elsewhere)} --adopt SOURCE --dry-run`);
  expect(w278[0]).not.toContain("preview recovery:");
});

test.skipIf(!archiveWrites)("#258: a sibling archive that lacks a pointed-to frame is not named", async () => {
  const { path, copy } = await copiedBeside();
  // An unrelated archive beside it: same header shape, no matching frames.
  writeFileSync(join(path, "..", "w.archive.md"), "# w.md 归档\n<!-- issuemd:archive-file:v1 ledger=w.md -->\n");
  const checked = await run(["check", copy]);
  expect(checked.stdout).not.toContain("'w.archive.md'");
  expect(checked.stdout).toContain("'x.archive.md'");
});

test.skipIf(!archiveWrites)("#258: an archive write on the copy gives the same hint", async () => {
  const { copy } = await copiedBeside();
  const refused = await run(["close", copy, "4", "--criteria-from-body", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("copied or renamed");
  expect(refused.stderr).toContain("'x.archive.md'");
});

// ---- sweep: W281 in the read views' stderr note --------------------------

test.skipIf(!archiveWrites)("#258: a sibling archive over 64 MiB is not read", async () => {
  const { path } = await copiedBeside();
  const dir = join(path, "..");
  const huge = join(dir, "w.archive.md");
  writeFileSync(huge, readFileSync(join(dir, "x.archive.md")));
  truncateSync(huge, 64 * 1024 * 1024 + 1);
  const names = siblingArchives(dir, directoryEntries(dir), "y.archive.md").map(({ name }) => name);
  expect(names).toEqual(["x.archive.md"]);
});

test.skipIf(!archiveWrites)("#258: prepareArchive reuses siblings the caller already read for that directory", async () => {
  const { path, copy } = await copiedBeside();
  const dir = join(path, "..");
  const read = siblingArchives(dir, directoryEntries(dir), "y.archive.md");
  // Rename the holder on disk: a re-scan would name 'z.archive.md'.
  copyFileSync(join(dir, "x.archive.md"), join(dir, "z.archive.md"));
  rmSync(join(dir, "x.archive.md"));
  const pointers = archivedPointers(parseLedger(readFileSync(copy, "utf8")));
  expect(pointers.length).toBeGreaterThan(0);
  const reused = prepareArchive(copy, { pointers, siblings: { dir, archives: read } });
  expect("refusal" in reused && reused.refusal).toContain("'x.archive.md'");
  // Siblings read for another directory are ignored.
  const other = prepareArchive(copy, { pointers, siblings: { dir: freshDir(), archives: read } });
  expect("refusal" in other && other.refusal).not.toContain("'x.archive.md'");
});
