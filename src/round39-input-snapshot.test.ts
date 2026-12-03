import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ledgerIdentityDigest } from "./body-manifest.js";
import { inputDigest, parseIfUnchanged, run } from "./cli.js";

// #251: `--if-unchanged S` only compared the ledger bytes. Editing the
// --body-file/--criteria-file/--note-file between the preview and the apply
// wrote content nobody reviewed, exit 0. The preview now prints a composite
// `S-I` and refuses changed inputs (E132). Round 42 adds the file identity
// alongside the input digest in I.

const dir = mkdtempSync(join(tmpdir(), "issuemd-input-snapshot-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string, name = `${++sequence}.md`): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
const COMPOSITE = /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{48})/;

async function preview(argv: string[]): Promise<string> {
  const result = await run([...argv, "--dry-run"]);
  expect(result.code).toBe(0);
  const match = COMPOSITE.exec(result.stderr);
  expect(match).not.toBeNull();
  return match![1]!;
}

test("inputDigest and parseIfUnchanged", () => {
  const a = inputDigest([{ flag: "--body-file", bytes: Buffer.from("x") }]);
  expect(a).toMatch(/^[0-9a-f]{16}$/);
  expect(inputDigest([{ flag: "--note-file", bytes: Buffer.from("x") }])).not.toBe(a);
  // The length separator keeps a byte from moving across the part boundary.
  expect(inputDigest([{ flag: "--a", bytes: Buffer.from("xy") }, { flag: "--b", bytes: Buffer.from("") }]))
    .not.toBe(inputDigest([{ flag: "--a", bytes: Buffer.from("x") }, { flag: "--b", bytes: Buffer.from("y") }]));
  expect(parseIfUnchanged("0123456789abcdef")).toEqual({ ledger: "0123456789abcdef" });
  expect(parseIfUnchanged("0123456789abcdef-fedcba98765432100123456789abcdefaaaaaaaaaaaaaaaa")).toEqual(
    { ledger: "0123456789abcdef", identity: "fedcba9876543210", inputs: "0123456789abcdef", operation: "aaaaaaaaaaaaaaaa" });
  expect(parseIfUnchanged("0123456789abcdef-fedcba98765432100123456789abcdef")).toEqual({ ledger: "0123456789abcdef", legacy: true });
  // A round-41 token (16-hex I) is recognised only to be refused.
  expect(parseIfUnchanged("0123456789abcdef-fedcba9876543210")).toEqual({ ledger: "0123456789abcdef", legacy: true });
  expect(parseIfUnchanged("0123456789abcdef-")).toBeUndefined();
  expect(parseIfUnchanged("xyz")).toBeUndefined();
});

test("preview with --body-file prints S-I", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n");
  const text = await run(["body", path, "2", "--body-file", body, "--dry-run"]);
  expect(text.code).toBe(0);
  expect(text.stderr).toMatch(/apply this reviewed operation: add --if-unchanged [0-9a-f]{16}-[0-9a-f]{48}\)/);
  const json = JSON.parse((await run(["body", path, "2", "--body-file", body, "--dry-run", "--json"])).stdout);
  expect(json.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(json.inputs).toMatch(/^[0-9a-f]{16}$/);
  expect(json.ifUnchanged.slice(0, 49)).toBe(`${json.snapshot}-${ledgerIdentityDigest(path)}${json.inputs}`);
  expect(text.stderr).toContain(`--if-unchanged ${json.ifUnchanged}`);
});

test("changed input after preview exits 4 with E132", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n");
  const token = await preview(["body", path, "2", "--body-file", body]);
  writeFileSync(body, "**现象**：没审阅过的内容。\n\n**验收判据**：乙。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run(["body", path, "2", "--body-file", body, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("E132");
  expect(applied.stderr).toContain(`--body-file ${body}`);
  expect(applied.stderr).toContain("re-run with --dry-run");
  expect(readFileSync(path, "utf8")).toBe(before);
  const json = JSON.parse((await run(["body", path, "2", "--body-file", body, "--if-unchanged", token, "--json"])).stdout);
  expect(json.ok).toBe(false);
  expect(json.code).toBe(4);
});

test("same input applies", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n");
  const token = await preview(["body", path, "2", "--body-file", body]);
  const applied = await run(["body", path, "2", "--body-file", body, "--if-unchanged", token]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).not.toContain("inputs were not compared");
  expect(readFileSync(path, "utf8")).toContain("**现象**：甲。");
});

test("a changed ledger is still E130, not E132", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n");
  const token = await preview(["body", path, "2", "--body-file", body]);
  expect((await run(["priority", path, "2", "P0"])).code).toBe(0);
  const applied = await run(["body", path, "2", "--body-file", body, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("E130");
  expect(applied.stderr).not.toContain("E132");
});

async function cliWithStdin(args: string[], input: string) {
  const child = Bun.spawn(["bun", "run", "bin/issuemd.ts", ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  child.stdin.write(input);
  child.stdin.end();
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}

test("--body-file -: the digest covers the bytes read from stdin", async () => {
  const path = fixture(canonical);
  const args = ["new", path, "--title", "新条目", "--body-file", "-"];
  const reviewed = "**现象**：甲。\n\n**验收判据**：乙。\n";
  const dry = await cliWithStdin([...args, "--dry-run"], reviewed);
  expect(dry.code).toBe(0);
  const token = COMPOSITE.exec(dry.stderr)![1]!;
  const changed = await cliWithStdin([...args, "--if-unchanged", token], "**现象**：丙。\n\n**验收判据**：乙。\n");
  expect(changed.code).toBe(4);
  expect(changed.stderr).toContain("E132 inputs changed since the preview (--body-file -)");
  const same = await cliWithStdin([...args, "--if-unchanged", token], reviewed);
  expect(same.code).toBe(0);
}, 30_000);

test("new --body-file: changed input is E132", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n");
  const token = await preview(["new", path, "--title", "新条目", "--body-file", body]);
  writeFileSync(body, "**现象**：丙。\n\n**验收判据**：乙。\n");
  const applied = await run(["new", path, "--title", "新条目", "--body-file", body, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("E132");
});

test("bare S still applies with a note", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n");
  const token = await preview(["body", path, "2", "--body-file", body]);
  const applied = await run(["body", path, "2", "--body-file", body, "--if-unchanged", token.slice(0, 16)]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain(
    `note: --if-unchanged ${token.slice(0, 16)} checks the ledger only; inputs were not compared (use S-I from the preview)`,
  );
});

test("close --criteria-file: changed input is E132", async () => {
  const path = fixture(canonical);
  const criteria = fixture("重启后保持上次宽度。\n");
  const token = await preview(["close", path, "2", "--status", "已修", "--criteria-file", criteria]);
  writeFileSync(criteria, "别的判据。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run(["close", path, "2", "--status", "已修", "--criteria-file", criteria, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain(`E132 inputs changed since the preview (--criteria-file ${criteria})`);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("close --note-file: changed input is E132", async () => {
  const path = fixture(canonical);
  const note = fixture("复测通过。\n");
  // A close --note preview names --if-plan (#242); the S-I gate still applies
  // and is still reported as --json ifUnchanged.
  const dry = JSON.parse((await run(["close", path, "2", "--status", "已修", "--note-file", note, "--dry-run", "--json"])).stdout);
  const token: string = dry.ifUnchanged;
  expect(token).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  writeFileSync(note, "没复测。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run(["close", path, "2", "--status", "已修", "--note-file", note, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain(`E132 inputs changed since the preview (--note-file ${note})`);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("narrow --note-file and --criteria-file: changed input is E132", async () => {
  const path = fixture(canonical);
  const note = fixture("复测通过。\n");
  const criteria = fixture("1. 新判据甲。\n2. 新判据乙。\n");
  const argv = ["narrow", path, "2", "--note-file", note, "--criteria-file", criteria];
  const token = await preview(argv);
  writeFileSync(note, "改过的复核。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run([...argv, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain(`E132 inputs changed since the preview (--criteria-file ${criteria}, --note-file ${note})`);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("swapping input flags between preview and apply still applies", async () => {
  const path = fixture(canonical);
  const note = fixture("复测通过。\n");
  const criteria = fixture("1. 新判据甲。\n2. 新判据乙。\n");
  const token = await preview(["narrow", path, "2", "--note-file", note, "--criteria-file", criteria]);
  const applied = await run(["narrow", path, "2", "--criteria-file", criteria, "--note-file", note, "--if-unchanged", token]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("新判据甲");
});

test("body --from-manifest stays plan-gated: a changed item file is refused with exit 4", async () => {
  // --if-plan already binds every item's bytes (#159); it is not an
  // --if-unchanged verb, so it keeps its own refusal and no S-I.
  const path = fixture(canonical);
  const item = fixture("**现象**：甲。\n\n**验收判据**：重启后保持上次宽度。\n", "item.md");
  const manifest = fixture(JSON.stringify({ version: 1, items: [{ id: "2", file: "item.md", allowRemove: ["根因", "期望"] }] }), "m.json");
  const dry = await run(["body", path, "--from-manifest", manifest, "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  const plan = JSON.parse(dry.stdout);
  expect(plan.ifUnchanged).toBeUndefined();
  writeFileSync(item, "**现象**：没审阅过。\n\n**验收判据**：重启后保持上次宽度。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run(["body", path, "--from-manifest", manifest, "--if-plan", plan.plan]);
  expect(applied.code).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("--criteria TEXT reads no input, but the preview still binds the file", async () => {
  // Round 42 B3 (#213): every preview of an --if-unchanged verb prints S-I;
  // with no input files the second half is the empty-input digest.
  const path = fixture(canonical);
  const result = await run(["criteria", path, "2", "--criteria", "新判据。", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/--if-unchanged [0-9a-f]{16}-[0-9a-f]{48}\)/);
  const json = JSON.parse((await run(["criteria", path, "2", "--criteria", "新判据。", "--dry-run", "--json"])).stdout);
  expect(json.inputs).toBeUndefined();
  expect(json.ifUnchanged.slice(0, 49)).toBe(`${json.snapshot}-${ledgerIdentityDigest(path)}${inputDigest([])}`);
});

test("a nonempty input digest on a verb that reads no inputs is E132", async () => {
  const path = fixture(canonical);
  const args = ["priority", path, "2", "P0"];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const token = preview.ifUnchanged as string;
  const applied = await run([...args, "--if-unchanged", token.slice(0, 33) + "0123456789abcdef" + token.slice(49)]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("E132 inputs changed since the preview (no input files were read)");
});

test("a malformed composite is a usage error", async () => {
  const path = fixture(canonical);
  const applied = await run(["priority", path, "2", "P0", "--if-unchanged", "0123456789abcdef-12"]);
  expect(applied.code).toBe(2);
  expect(applied.stderr).toContain("S-I");
});
