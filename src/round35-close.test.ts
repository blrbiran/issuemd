import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 35 D1 (#191, #183): closing an issue whose body holds prose is never
// a silent deletion. Since round 36 the default backs the body up to the
// archive file; the D1 refusal (with its prose summary and both exits) is
// what a close gets when that file cannot take the backup. These tests keep
// exercising the prose classification through that refusal: each fixture
// gets a read-only archive file, which refuses with exit 2 like D1 did.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round35-close-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
/** A ledger whose archive file exists, is valid, and is read-only. */
const fixture = (text = canonical) => {
  const p = join(dir, `${++seq}.md`);
  writeFileSync(p, text);
  const archive = join(dir, `${seq}.archive.md`);
  writeFileSync(archive, `# ${seq}.md 归档\n<!-- issuemd:archive-file:v1 ledger=${seq}.md -->\n`);
  chmodSync(archive, 0o444);
  return p;
};
const file = (text: string) => { const p = join(dir, `${++seq}-b.md`); writeFileSync(p, text); return p; };
const withBody = async (body: string) => {
  const path = fixture();
  const result = await run(["body", path, "2", "--body-file", file(body), "--drop-criteria"]);
  expect(result.code).toBe(0);
  return path;
};

test("every body-deleting close refuses when the body has prose, byte for byte", async () => {
  for (const args of [
    [],
    ["--criteria-from-body"],
    ["--status", "已修", "--criteria", "x"],
    ["--no-criteria"],
    ["--status", "已修", "--criteria", "x", "--note", "n"],
    ["--criteria-from-body", "--dry-run"],
  ]) {
    const path = fixture();
    const before = readFileSync(path);
    const result = await run(["close", path, "2", ...args]);
    expect({ args, code: result.code }).toEqual({ args, code: 2 });
    expect(result.stderr).toMatch(/#2 body has \d+ line\(s\), \d+ bytes/);
    expect(result.stderr).toContain("cannot be backed up");
    expect(result.stderr).toContain("--keep-body");
    expect(result.stderr).toContain("--drop-body");
    expect(readFileSync(path)).toEqual(before);
  }
});

test("the refusal names the mode: promoted criteria versus the whole body", async () => {
  const promoted = await run(["close", fixture(), "2", "--criteria-from-body"]);
  expect(promoted.stderr).toContain("besides the criteria it promotes");
  expect(promoted.stderr).toContain("(labels: 现象, 根因, 期望)");
  const whole = await run(["close", fixture(), "2", "--status", "已修", "--criteria", "x"]);
  expect(whole.stderr).toContain("the whole body");
});

test("--drop-body closes and says nothing about --keep-body", async () => {
  const path = fixture();
  const result = await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/removed \d+ body line\(s\)/);
  expect(result.stderr).not.toContain("use --keep-body");
  expect(readFileSync(path, "utf8")).not.toContain("### Issue 2:");
});

test("--keep-body behaves as before; both flags together are a usage error", async () => {
  expect((await run(["close", fixture(), "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  expect((await run(["close", fixture(), "2", "--keep-body", "--drop-body"])).code).toBe(2);
});

test("a skeleton-plus-criteria body closes without a flag", async () => {
  const path = await withBody("**现象**：\n\n**根因**：\n\n**期望**：\n\n**验收判据**：1. 甲\n");
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(0);
});

test("fenced logs and HTML comments count as prose", async () => {
  for (const extra of ["```text\nlog line\n```\n", "<!-- 待查：xyz -->\n"]) {
    const path = await withBody(`**现象**：\n\n${extra}\n**验收判据**：1. 甲\n`);
    const result = await run(["close", path, "2"]);
    expect({ extra, code: result.code }).toEqual({ extra, code: 2 });
  }
});

test("a repeated identical canonical criteria block is not prose", async () => {
  const path = await withBody("**验收判据**：1. 甲\n\n**验收判据**：1. 甲\n");
  const result = await run(["close", path, "2", "--status", "已修", "--criteria-from-body"]);
  expect(result.stderr).not.toContain("body has");
});

test("--drop-body is ignored on already closed rows (note, retry, criteria update)", async () => {
  const path = fixture();
  expect((await run(["close", path, "1", "--note", "n", "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "1", "--drop-body"])).stdout).toBe("(no changes)\n");
  expect((await run(["close", path, "1", "--criteria", "新判据", "--drop-body"])).code).toBe(0);
});

test("with a usable archive file the default close backs the body up instead of refusing", async () => {
  const path = join(dir, "usable.md");
  writeFileSync(path, canonical);
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("#2 body backed up to usable.archive.md");
  expect(readFileSync(path, "utf8")).not.toContain("### Issue 2:");
});

test("--json refusal carries the prose summary", async () => {
  const envelope = JSON.parse((await run(["close", fixture(), "2", "--json"])).stdout);
  expect(envelope).toMatchObject({ ok: false, code: 2, prose: { lines: expect.any(Number), bytes: expect.any(Number), labels: ["现象", "根因", "期望"] } });
});

test("hints that used to suggest --no-criteria say what happens to the body", async () => {
  // Round 36: the default close backs a prose body up, so the hint says so
  // instead of demanding --keep-body/--drop-body.
  const path = await withBody("**现象**：x\n");
  const result = await run(["close", path, "2", "--criteria-from-body"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("backs the body up to the archive file");
});

test("a long label list is capped in text and complete in JSON", async () => {
  const many = Array.from({ length: 9 }, (_, index) => `**块${index}**：x\n`).join("\n");
  const path = await withBody(`${many}\n**验收判据**：1. 甲\n`);
  const text = await run(["close", path, "2"]);
  expect(text.stderr).toContain("… 3 more");
  const envelope = JSON.parse((await run(["close", path, "2", "--json"])).stdout);
  expect(envelope.prose.labels).toHaveLength(9);
});

test("review: a comment inside or after the criteria block is prose", async () => {
  const path = await withBody("**验收判据**：重启后保持上次宽度。\n<!--\n调查记录：花了三天定位。\n-->\n");
  const before = readFileSync(path);
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(2);
  expect(readFileSync(path)).toEqual(before);
});

test("review: text after the criteria with no label is not called preamble; --no-criteria wording", async () => {
  const path = await withBody("**现象**：\n\n**验收判据**：\n\n1. 甲\n\n```text\nlog\n```\n");
  const result = await run(["close", path, "2", "--no-criteria"]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("preamble");
  expect(result.stderr).not.toContain("command line");
});
