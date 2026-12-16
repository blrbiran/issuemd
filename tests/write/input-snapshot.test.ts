import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { ledgerIdentityDigest } from "../../src/body-manifest.js";
import { run } from "../../src/cli.js";
import { inputDigest, parseIfUnchanged } from "../../src/cli-token.js";
import { canonical, tempDir, writer, archiveWrites, pinnedDate, skipOnWin32, WIN32 } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// #251: `--if-unchanged S` only compared the ledger bytes. Editing the
// --body-file/--criteria-file/--note-file between the preview and the apply
// wrote content nobody reviewed, exit 0. The preview now prints a composite
// `S-I` and refuses changed inputs (E132). Round 42 adds the file identity
// alongside the input digest in I.

const dir = tempDir("issuemd-input-snapshot-");
const fixture = writer(dir);
const COMPOSITE = /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{48}(?:-r[12]-\d{4}-\d{2}-\d{2}-[0-9a-f]{64})?)(?=[\s)]|$)/;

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
  expect(text.stderr).toMatch(/apply this reviewed operation: add --if-unchanged [0-9a-f]{16}-[0-9a-f]{48}-r1-2026-12-08-[0-9a-f]{64}\)/);
  const json = JSON.parse((await run(["body", path, "2", "--body-file", body, "--dry-run", "--json"])).stdout);
  expect(json.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(json.inputs).toMatch(/^[0-9a-f]{16}$/);
  expect(json.ifUnchanged.slice(0, 49)).toBe(`${json.snapshot}-${ledgerIdentityDigest(path)}${json.inputs}`);
  expect(text.stderr).toContain(`--if-unchanged ${json.ifUnchanged}`);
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

test("empty stdin is invalid, but an input emptied after a preview is drift", async () => {
  const path = fixture(canonical);
  const before = readFileSync(path);
  const argv = ["new", path, "--title", "generated body", "--body-file", "-"];
  const invalid = await cliWithStdin(argv, "\n\t");
  expect(invalid.code).toBe(2);
  expect(invalid.stderr).toContain("--body-file is empty (2 bytes)");
  const preview = await cliWithStdin([...argv, "--dry-run"], "**验收判据**：reviewed\n");
  expect(preview.code).toBe(0);
  const token = COMPOSITE.exec(preview.stderr)![1]!;
  const stale = await cliWithStdin([...argv, "--if-unchanged", token], "");
  expect(stale.code).toBe(4);
  expect(stale.stderr).toContain("E132 inputs changed");
  expect(readFileSync(path)).toEqual(before);
}, 30_000);

test("append cannot apply changed input using a bare snapshot", async () => {
  const path = fixture(canonical);
  const body = fixture("**复核记录（2026-12-01）**：甲。\n");
  const before = readFileSync(path);
  const argv = ["body", path, "2", "--append", "--body-file", body];
  const token = await preview(argv);
  writeFileSync(body, "**复核记录（2026-12-01）**：乙。\n");
  const bare = await run([...argv, "--if-unchanged", token.slice(0, 16), "--json"]);
  expect(bare.code).toBe(4);
  expect(JSON.parse(bare.stdout).reason).toBe("plan-changed");
  const stale = await run([...argv, "--if-unchanged", token, "--json"]);
  expect(stale.code).toBe(4);
  expect(JSON.parse(stale.stdout).reason).toBe("inputs-changed");
  expect(readFileSync(path)).toEqual(before);
  expect((await run([...argv, "--if-unchanged", await preview(argv)])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("乙。");
});

test.each([
  ["new", ["--title", "new issue", "--body-file"]],
  ["criteria", ["2", "--criteria-file"]],
  ["narrow", ["2", "--criteria", "criterion", "--note-file"]],
  ["close", ["2", "--status", "已修", "--note-file"]],
  ["close batch", ["2", "3", "--notes-dir"]],
] as const)("%s refuses bare S before opening a missing source", async (label, flags) => {
  const path = fixture(canonical);
  const before = readFileSync(path);
  const { snapshot } = JSON.parse((await run(["check", path, "--json"])).stdout);
  const result = await run([label.split(" ")[0]!, path, ...flags, `${path}.missing-input`, "--if-unchanged", snapshot, "--json"]);
  expect(result.code).toBe(4);
  expect(JSON.parse(result.stdout).reason).toBe("plan-changed");
  expect(readFileSync(path)).toEqual(before);
});

test.each([
  ["criteria", ["2", "--criteria", "x", "--criteria-file"]],
  ["close", ["2", "--criteria", "x", "--criteria-file"]],
  ["close note", ["2", "--note", "x", "--note-file"]],
] as const)("%s reports conflicting options before checking the bare snapshot", async (label, flags) => {
  const path = fixture(canonical);
  const before = readFileSync(path);
  const { snapshot } = JSON.parse((await run(["check", path, "--json"])).stdout);
  const result = await run([label.split(" ")[0]!, path, ...flags, `${path}.missing-input`, "--if-unchanged", snapshot]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("choose");
  expect(readFileSync(path)).toEqual(before);
});

test("body append refuses a plan gate that would otherwise be ignored", async () => {
  const path = fixture(canonical);
  const body = fixture("**复核记录（2026-12-01）**：甲。\n");
  const before = readFileSync(path);
  const result = await run(["body", path, "2", "--append", "--body-file", body, "--if-plan", "not-a-body-plan"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--if-plan");
  expect(readFileSync(path)).toEqual(before);
});

test.skipIf(!archiveWrites)("close --note-file: changed input is E132", async () => {
  const path = fixture(canonical);
  const note = fixture("复测通过。\n");
  // A close --note preview names --if-plan (#242); the S-I gate still applies
  // and is still reported as --json ifUnchanged.
  const dry = JSON.parse((await run(["close", path, "2", "--status", "已修", "--note-file", note, "--dry-run", "--json"])).stdout);
  const token: string = dry.ifUnchanged;
  expect(token).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}-r1-2026-12-08-[0-9a-f]{64}$/);
  writeFileSync(note, "没复测。\n");
  const before = readFileSync(path, "utf8");
  const applied = await run(["close", path, "2", "--status", "已修", "--note-file", note, "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain(`E132 inputs changed since the preview (--note-file ${note})`);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test.skipIf(skipOnWin32(WIN32.manifest))("body --from-manifest stays plan-gated: a changed item file is refused with exit 4", async () => {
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
