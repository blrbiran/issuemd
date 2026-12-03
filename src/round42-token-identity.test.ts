import { afterAll, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { inputDigest, run } from "./cli.js";

// Round 42 B3 (#213): a preview token binds the file it was previewed on as
// well as the inputs. `S-I2`: I2 is 32 hex, the first half a digest of the
// ledger's identity (realpath + parent dev:ino), the second the input digest.
// A same-content copy no longer accepts the original's preview; a bare S from
// a read view still checks content only.

const root = mkdtempSync(join(tmpdir(), "issuemd-token-identity-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text = canonical, name = "x.md"): string {
  const dir = join(root, `${++sequence}`);
  mkdirSync(dir);
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
const TOKEN = /^[0-9a-f]{16}-[0-9a-f]{48}$/;

async function preview(argv: string[]): Promise<{ ifUnchanged: string; inputs?: string }> {
  const dry = await run([...argv, "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  const json = JSON.parse(dry.stdout);
  expect(json.ifUnchanged).toMatch(TOKEN);
  expect(json.nextCommand).toContain(json.ifUnchanged);
  return json;
}

test("a preview token binds the file and the inputs; nextCommand carries it", async () => {
  const path = fixture();
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n", "b.md");
  const dry = await preview(["body", path, "2", "--body-file", body]);
  expect(dry.ifUnchanged.slice(33, 49)).toBe(inputDigest([{ flag: "--body-file", bytes: readFileSync(body) }]));
  const status = await preview(["status", path, "2", "观察"]);
  expect(status.ifUnchanged.slice(33, 49)).toBe(inputDigest([]));
  expect(status.inputs).toBeUndefined();
});

test("a same-content copy is another file: exit 4 with no bytes written to the copy", async () => {
  const path = fixture();
  const copy = join(dirname(path), "copy.md");
  copyFileSync(path, copy);
  const dry = await preview(["status", path, "2", "观察"]);
  const originalBefore = readFileSync(path);
  const copyBefore = readFileSync(copy);
  const refused = await run(["status", copy, "2", "观察", "--if-unchanged", dry.ifUnchanged, "--json"]);
  expect(refused.code).toBe(4);
  expect(refused.stderr).toContain("E132");
  expect(refused.stderr).toContain("another file");
  expect(refused.stderr).toContain(copy);
  expect(refused.stderr).toContain("re-run with --dry-run");
  expect(refused.stderr).not.toContain("inputs changed");
  expect(readFileSync(copy)).toEqual(copyBefore);
  expect(readFileSync(path)).toEqual(originalBefore);
  // The original still applies with the same token.
  expect((await run(["status", path, "2", "观察", "--if-unchanged", dry.ifUnchanged])).code).toBe(0);
});

test("a symlink and a different spelling of the same path are the same file", async () => {
  const path = fixture();
  const link = join(dirname(path), "link.md");
  symlinkSync(path, link);
  const dry = await preview(["status", path, "2", "观察"]);
  expect((await run(["status", link, "2", "观察", "--if-unchanged", dry.ifUnchanged])).code).toBe(0);
  // A relative-style spelling of the same file, previewed afresh (the apply
  // above moved the snapshot).
  const dry2 = await preview(["status", path, "2", "未决"]);
  const odd = relative(process.cwd(), path);
  expect((await run(["status", odd, "2", "未决", "--if-unchanged", dry2.ifUnchanged])).code).toBe(0);
});

test("changed input after preview exits 4 naming expected and actual digests", async () => {
  const path = fixture();
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n", "b.md");
  const dry = await preview(["body", path, "2", "--body-file", body]);
  // The token's middle segment is the input digest.
  const expected = dry.ifUnchanged.slice(33, 49);
  expect(expected).toBe(dry.inputs);
  writeFileSync(body, "**现象**：改过。\n\n**验收判据**：乙。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run(["body", path, "2", "--body-file", body, "--if-unchanged", dry.ifUnchanged]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("E132 inputs changed since the preview");
  expect(applied.stderr).toContain(`expected ${expected}`);
  const actual = inputDigest([{ flag: "--body-file", bytes: readFileSync(body) }]);
  expect(actual).not.toBe(expected);
  expect(applied.stderr).toContain(`now ${actual}`);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a bare snapshot from a read view still applies", async () => {
  const path = fixture();
  const snap = JSON.parse((await run(["list", path, "--json"])).stdout).snapshot;
  expect(snap).toMatch(/^[0-9a-f]{16}$/);
  expect((await run(["status", path, "2", "观察", "--if-unchanged", snap])).code).toBe(0);
  const shown = JSON.parse((await run(["show", path, "2", "--json"])).stdout).snapshot;
  expect((await run(["body", path, "2", "--drop-block", "根因", "--if-unchanged", shown])).code).toBe(0);
});

test("a round-41 S-I (16+16) is from an older build: exit 4, not an input mismatch", async () => {
  const path = fixture();
  const snap = JSON.parse((await run(["show", path, "2", "--json"])).stdout).snapshot;
  const before = readFileSync(path, "utf8");
  const old = await run(["status", path, "2", "观察", "--if-unchanged", `${snap}-0123456789abcdef`]);
  expect(old.code).toBe(4);
  expect(old.stderr).toContain("older build");
  expect(old.stderr).toContain("re-run --dry-run");
  expect(old.stderr).not.toContain("inputs changed");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("body --drop-block rejects the wrong-file token and writes nothing", async () => {
  const a = fixture();
  const b = join(dirname(a), "b.md");
  copyFileSync(a, b);
  const dry = await preview(["body", a, "2", "--drop-block", "根因"]);
  const before = readFileSync(b);
  const refused = await run(["body", b, "2", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged]);
  expect(refused.code).toBe(4);
  expect(refused.stderr).toContain("another file");
  expect(readFileSync(b)).toEqual(before);
});

test("expunge rejects the wrong-file token and writes nothing", async () => {
  const a = fixture();
  const b = join(dirname(a), "b.md");
  copyFileSync(a, b);
  const target = join(dirname(a), "expunged.md");
  const dry = await preview(["expunge", a, "5", "--to", target]);
  const before = readFileSync(b);
  const refused = await run(["expunge", b, "5", "--to", target, "--if-unchanged", dry.ifUnchanged]);
  expect(refused.code).toBe(4);
  expect(refused.stderr).toContain("another file");
  expect(readFileSync(b)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("identity is checked before inputs, and inputs before ledger bytes", async () => {
  const path = fixture();
  const copy = fixture();
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n", "b.md");
  const dry = await preview(["new", path, "--title", "新条目", "--body-file", body]);
  writeFileSync(body, "**现象**：改过。\n\n**验收判据**：乙。\n");
  expect((await run(["priority", path, "2", "P0"])).code).toBe(0);
  const apply = (file: string) => run(["new", file, "--title", "新条目", "--body-file", body, "--if-unchanged", dry.ifUnchanged]);
  const wrongFile = await apply(copy);
  expect(wrongFile.code).toBe(4);
  expect(wrongFile.stderr).toContain("another file");
  const changedInputs = await apply(path);
  expect(changedInputs.code).toBe(4);
  expect(changedInputs.stderr).toContain("inputs changed since the preview");
});

test("an already-open issue still rejects a preview token for another file", async () => {
  const original = fixture();
  const copy = fixture();
  const dry = await preview(["status", original, "2", "观察"]);
  const refused = await run(["reopen", copy, "2", "--if-unchanged", dry.ifUnchanged]);
  expect(refused.code).toBe(4);
  expect(refused.stderr).toContain("another file");
});

test.each(["new", "narrow"] as const)("%s checks preview inputs before validating their contents", async (verb) => {
  const original = fixture();
  const copy = fixture();
  const body = verb === "new";
  const flag = body ? "--body-file" : "--note-file";
  const reviewed = body ? "**现象**：甲。\n\n**验收判据**：乙。\n" : "复测通过。\n";
  const invalid = body ? "### Issue 9: 意外标题\n" : "## 意外标题\n";
  const input = fixture(reviewed, "input.md");
  const criteria = fixture("1. 新判据甲。\n2. 新判据乙。\n", "criteria.md");
  const args = (file: string) => [verb, file, ...(body ? ["--title", "新条目"] : ["2", "--criteria-file", criteria]), flag, input];
  const dry = await preview(args(original));
  const apply = (file: string) => run([...args(file), "--if-unchanged", dry.ifUnchanged]);
  const wrongFile = await apply(copy);
  expect(wrongFile.code).toBe(4);
  expect(wrongFile.stderr).toContain(`another file (${copy})`);
  writeFileSync(input, invalid);
  const changed = await apply(original);
  expect(changed.code).toBe(4);
  expect(changed.stderr).toContain("inputs changed since the preview");
  const actual = inputDigest([
    ...(body ? [] : [{ flag: "--criteria-file", bytes: readFileSync(criteria) }]),
    { flag, bytes: Buffer.from(invalid) },
  ]);
  expect(changed.stderr).toContain(`expected ${dry.inputs}, now ${actual}`);
  const wrongFileWithInvalidInput = await apply(copy);
  expect(wrongFileWithInvalidInput.code).toBe(4);
  expect(wrongFileWithInvalidInput.stderr).toContain(`another file (${copy})`);
  expect(readFileSync(original, "utf8")).toBe(canonical);
  expect(readFileSync(copy, "utf8")).toBe(canonical);
});
