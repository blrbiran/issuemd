// One command contract (dogfood #393, #394, #396, #398, #403, #404, #405,
// #413, #397, #395): a missing target exits 1 on every verb and is reported
// before input files; failure envelopes name every id; a single-value option
// given twice with different values is refused; I/O wording is one.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { run } from "../../src/cli.js";
import { tempDir, writerInDirs } from "../kit.js";

const clean = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-contract-"), "l.md", clean);

test("#466: --open locks the table selection even in the presence of status filters", async () => {
  const path = fixture();
  expect(await run(["list", path, "--open", "--json"])).toEqual(await run(["list", path, "--json"]));
  for (const args of [["--closed"], ["--all"], ["--status", "已修"], ["--status", "已修,未决"]]) {
    const result = await run(["list", path, "--open", ...args]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--open");
  }
  expect((await run(["list", path, "--status", "已修"])).stdout).toContain("登录页闪烁");
});

test.each(["archive", "keep"] as const)("#452: the default closed display skips a duplicate criteria line (%s)", async (mode) => {
  const path = fixture();
  const criteria = "重启后保持上次宽度。";
  const closed = await run(["close", path, "2", "--criteria-from-body", ...(mode === "keep" ? ["--keep-body"] : [])]);
  expect(closed.code).toBe(0);
  expect((await run(["show", path, "2"])).stdout.split(criteria)).toHaveLength(2);
  expect((await run(["show", path, "2", "--body-only"])).stdout).toContain(criteria);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria).toBe(criteria);
  expect((await run(["close", path, "2", "--criteria", "新版关闭判据"])).code).toBe(0);
  const different = (await run(["show", path, "2"])).stdout;
  expect(different).toContain("新版关闭判据");
  expect(different).toContain(criteria);
});

test("#456 a readable open body without criteria projects explicit empty fields", async () => {
  const file = fixture(clean.replace("**验收判据**：重启后保持上次宽度。", ""));
  for (const rest of [[], ["--fields", "all"]]) {
    const listed = await run(["list", file, "--json", "--with-body", ...rest]);
    expect(listed.code).toBe(0);
    expect(JSON.parse(listed.stdout).issues[0]).toMatchObject({ id: "2", criteria: "", criteriaItems: [] });
  }
});

test.each([
  { verb: "new", args: ["--title", "test"] }, { verb: "criteria", args: ["2"] }, { verb: "narrow", args: ["2"] },
])("#459 $verb names the invalid criteria file option", async ({ verb, args }) => {
  const file = fixture();
  const input = join(dirname(file), "invalid-criteria.md");
  writeFileSync(input, "- one\n\n- two\n");
  const result = await run([verb!, file, ...args, "--criteria-file", input, "--dry-run", "--json"]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).error).toContain("--criteria-file cannot be used here because blank lines");
  expect(readFileSync(file, "utf8")).toBe(clean);
});

test("#393: a missing target exits 1 on every verb", async () => {
  const file = fixture();
  const cases: string[][] = [
    ["show", file, "99"],
    ["limits", file, "--id", "99"],
    ["read", file, "NoSuch"],
    ["section", file, "NoSuch", "--drop", "--dry-run"],
    ["sync", file, "--merge-nearby", "--ids", "99", "--dry-run"],
    ["sync", file, "--criteria-labels", "--ids", "99", "--dry-run"],
    ["relate", file, "1", "--depends-on", "99", "--dry-run"],
    ["prune", file, "99", "--dry-run"],
    ["criteria", file, "99", "--criteria", "x", "--dry-run"],
  ];
  for (const argv of cases) {
    const r = await run(argv);
    expect({ argv: argv.join(" "), code: r.code }).toEqual({ argv: argv.join(" "), code: 1 });
  }
});

test("#393: the missing target is reported before a missing input file", async () => {
  const file = fixture();
  const missing = join(dirname(file), "missing.md");
  for (const argv of [
    ["criteria", file, "99", "--criteria-file", missing, "--dry-run"],
    ["narrow", file, "99", "--note-file", missing, "--dry-run"],
    ["close", file, "99", "--criteria-file", missing, "--dry-run"],
    ["body", file, "99", "--body-file", missing, "--dry-run"],
  ]) {
    const r = await run(argv);
    expect({ argv: argv[0], code: r.code }).toEqual({ argv: argv[0], code: 1 });
    expect(r.stderr).toContain("no such issue: 99");
    expect(r.stderr).not.toContain("ENOENT");
  }
  // An existing target still reports its unreadable input.
  const r = await run(["criteria", file, "3", "--criteria-file", missing, "--dry-run"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("--criteria-file");
});

test("#394: a multi-id failure envelope names ids, not one id", async () => {
  const file = fixture();
  for (const argv of [["priority", file, "3", "4", "P9"], ["priority", file, "3", "3", "P2"], ["status", file, "3", "4", "Typo"], ["status", file, "3", "3", "观察"]]) {
    const r = await run([...argv, "--json"]);
    const body = JSON.parse(r.stdout);
    expect(body.ok).toBe(false);
    expect(body.ids).toEqual(argv.slice(2, -1));
    expect(body.id).toBeUndefined();
  }
  const single = JSON.parse((await run(["priority", file, "3", "P9", "--json"])).stdout);
  expect(single.id).toBe("3");
});

test("#396: narrow --note-file names its own option", async () => {
  const file = fixture();
  const note = join(dirname(file), "n.md");
  for (const text of ["# heading\n", "a\rb\n", "```\nx\n", "### Issue 2: X\n"]) {
    writeFileSync(note, text);
    const r = await run(["narrow", file, "3", "--note-file", note, "--dry-run"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--note-file");
    expect(r.stderr).not.toContain("--body-file");
  }
});

test("#403: a single-value option given twice with different values is refused; the same value twice is accepted", async () => {
  const file = fixture();
  const before = readFileSync(file);
  for (const argv of [
    ["new", file, "--title", "A", "--title", "B", "--dry-run"],
    ["new", file, "--title", "C", "--priority", "P0", "--priority", "P3", "--dry-run"],
    ["close", file, "3", "--status", "已修", "--status", "延后", "--criteria-from-body", "--dry-run"],
    ["close", file, "3", "--status", "已修", "--criteria", "one", "--criteria", "two", "--dry-run"],
  ]) {
    const r = await run([...argv, "--json"]);
    expect(r.code).toBe(2);
    const body = JSON.parse(r.stdout);
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/--(title|priority|status|criteria) is given more than once/u);
  }
  expect(readFileSync(file)).toEqual(before);
  expect((await run(["new", file, "--title", "Same", "--title", "Same", "--dry-run"])).code).toBe(0);
  expect((await run(["list", file, "--status", "未决", "--status", "观察"])).code).toBe(0);
});

test("#404: show accepts a range as the table spells it", async () => {
  for (const cell of ["7-20", "7~20", "7–20", "7 - 20"]) {
    const file = writerInDirs(tempDir("issuemd-range-"), "l.md", clean.replace("| 7–20 |", `| ${cell} |`))();
    for (const id of [cell, "7–20"]) {
      const r = await run(["show", file, id, "--json"]);
      expect({ cell, id, code: r.code }).toEqual({ cell, id, code: 0 });
      expect(JSON.parse(r.stdout).summary).toBe("无记录");
    }
  }
  const file = fixture();
  expect((await run(["show", file, "20-7"])).code).toBe(2);
});

test("#405: a write on a missing ledger says 'not found' like a read", async () => {
  const dir = tempDir("issuemd-missing-");
  const file = join(dir, "nope.md");
  for (const argv of [["close", file, "1"], ["status", file, "1", "已修"], ["priority", file, "1", "P0"], ["prune", file, "1", "--dry-run"], ["limits", file, "--clear", "--dry-run"], ["new", file, "--title", "x"]]) {
    const r = await run(argv);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`cannot open '${file}': not found`);
    expect(r.stderr).not.toMatch(/ENOENT|lstat/u);
  }
});

test("#398: adopt --report refuses an archive-file name", async () => {
  const file = fixture();
  const dir = dirname(file);
  for (const name of ["l.archive.md", "other.archive.md", "l.archive.md.idx"]) {
    const report = join(dir, name);
    const r = await run(["adopt", file, "--dry-run", "--report", report]);
    expect({ name, code: r.code }).toEqual({ name, code: 2 });
    expect(r.stderr).toContain("archive");
    expect(existsSync(report)).toBe(false);
  }
  const ok = await run(["adopt", file, "--dry-run", "--report", join(dir, "report.md")]);
  expect(ok.code).toBe(0);
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString();

// Windows file names cannot hold `*`.
test.skipIf(process.platform === "win32")("#413: a tracked .idx is judged by its literal path", async () => {
  const dir = tempDir("issuemd-idx-glob-");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  writeFileSync(join(dir, "a*b.md"), clean);
  writeFileSync(join(dir, "a*b.archive.md.idx"), "x");
  writeFileSync(join(dir, "axb.archive.md.idx"), "x");
  git(dir, "add", "--", "axb.archive.md.idx");
  const glob = JSON.parse((await run(["check", join(dir, "a*b.md"), "--json"])).stdout);
  expect(glob.notes ?? []).toEqual([]);
  git(dir, "--literal-pathspecs", "add", "--", "a*b.archive.md.idx");
  const tracked = JSON.parse((await run(["check", join(dir, "a*b.md"), "--json"])).stdout);
  const note = (tracked.notes ?? []).join("\n");
  expect(note).toContain("--literal-pathspecs");
});

test("#397: list --with-body --fields gives closed rows the same views as show", async () => {
  const body = "**Symptom**: s\n\n**Acceptance criteria**:\n\n- alpha\n";
  const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
  const file = writerInDirs(tempDir("issuemd-fields-"), "l.md", starter)();
  const bodyFile = join(dirname(file), "b.md");
  writeFileSync(bodyFile, body);
  expect((await run(["new", file, "--title", "t", "--body-file", bodyFile])).code).toBe(0);
  expect((await run(["close", file, "1", "--status", "Fixed", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const listed = JSON.parse((await run(["list", file, "--closed", "--with-body", "--fields", "all", "--json"])).stdout).issues[0];
  const shown = JSON.parse((await run(["show", file, "1", "--json"])).stdout);
  for (const key of ["labels", "labelBlocks", "sentenceLabels", "criteriaBlocks"]) expect({ key, value: listed[key] }).toEqual({ key, value: shown[key] });
  expect(listed.preamble).toEqual(shown.preamble);
  expect(listed.body.text).toBeDefined();
});

test("#395: runtime advice names the ledger, never a literal FILE", async () => {
  const file = fixture();
  const quoted = join(dirname(file), "it's a ledger.md");
  writeFileSync(quoted, readFileSync(file));
  for (const argv of [["priority", quoted, "3,4", "P1", "--dry-run"], ["status", quoted, "3,4", "观察", "--dry-run"], ["body", quoted, "3", "--text", "x"], ["new", quoted, "--text", "x"]]) {
    const r = await run(argv);
    expect({ argv: argv[0], out: `${r.stdout}${r.stderr}` }).not.toEqual(expect.objectContaining({ out: expect.stringMatching(/issuemd \w+ FILE\b/u) }));
  }
});
