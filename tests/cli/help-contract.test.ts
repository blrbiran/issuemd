import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { COMMANDS } from "../../src/cli-help.js";
import { BODY_ITEM_KEYS } from "../../src/body-manifest.js";
import { NEW_ITEM_KEYS } from "../../src/new-manifest.js";
import { canonical, tempDir, writer, pinnedDate } from "../kit.js";

pinnedDate("2026-12-15");
const make = writer(tempDir("issuemd-help-contract-"));

test("the top level, command and error views describe the same accepted usage", async () => {
  const all = (await run(["--help"])).stdout;
  for (const [command, spec] of Object.entries(COMMANDS)) {
    const help = await run([command, "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toStartWith(`usage: ${spec.usage}\n`);
    expect(all).toContain(spec.usage);
    for (const flag of spec.options) expect(spec.usage.match(/--[\w-]+/g)).toContain(`--${flag}`);
  }
  const listError = await run(["list", "--dry-run"]);
  expect(listError.code).toBe(2);
  expect(listError.stderr).toContain(`usage: ${COMMANDS.list.usage}`);
  const oneClose = COMMANDS.close.usage.split("\n")[0]!;
  for (const option of ["--archive-patch", "--dry-run", "--if-unchanged"]) expect(oneClose).toContain(option);
  expect(COMMANDS.limits.usage.split("\n")[1]).not.toContain("--dry-run");
});

test("close help distinguishes default criteria close from a note requiring status", async () => {
  const file = make(canonical);
  const help = (await run(["close", "--help"])).stdout;
  expect((await run(["close", file, "2", "--criteria", "verified", "--dry-run"])).code).toBe(0);
  expect((await run(["close", file, "2", "--note", "verified", "--dry-run"])).code).toBe(2);
  expect(help.match(/close: table-cell text[^\n]*/u)?.[0]).toContain("uses the default closed status");
  expect(help).toContain("on an open issue it closes it (requires --status)");
});

test("preview stdout stays a diff and stderr's next line agrees with machine JSON", async () => {
  const file = make(canonical);
  const args = ["narrow", file, "2", "--note", "实测记录", "--dry-run"];
  const text = await run(args);
  const json = JSON.parse((await run([...args, "--json"])).stdout);
  expect(text.stdout).toStartWith("--- ");
  expect(text.stdout).not.toContain("next:");
  expect(text.stderr.trimEnd().split("\n").at(-1)).toBe(`next: ${json.nextCommand}`);
  expect((await run(["adopt", "--help"])).stdout).toMatch(/report.*new.*(?:\n[^\n]*)*even with --dry-run/);
});

test("an apply token is written one way everywhere: the S-I a preview prints (#492)", async () => {
  const root = new URL("../../", import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, root), "utf8");
  const skill = [...new Bun.Glob("skills/issuemd/**/*.md").scanSync(fileURLToPath(root))];
  const source = [...new Bun.Glob("src/**/*.ts").scanSync(fileURLToPath(root))];
  for (const path of [...skill, ...source]) {
    const wrong = read(path).match(/--if-unchanged (?:SNAPSHOT|S(?![\w-])).*/gu) ?? [];
    expect({ path, wrong }).toEqual({ path, wrong: [] });
  }
});

test("an unknown option is answered for its command, near miss or not (#493)", async () => {
  const file = make(canonical);
  for (const [command, args] of [["list", ["--table", "closed"]], ["check", ["--bogus"]], ["close", ["2", "--bogus", "--other"]]] as const) {
    const result = await run([command, file, ...args]);
    expect(result.code).toBe(2);
    expect(result.stderr).toStartWith(`issuemd ${command}: Unknown option '${args.find((arg) => arg.startsWith("--"))}'. Try 'issuemd ${command} --help'.\nusage: issuemd ${command}`);
    expect(result.stderr).not.toContain("positional argument");
  }
  expect((await run(["list", file, "--closedd"])).stderr).toContain("did you mean '--closed'?");
  const json = JSON.parse((await run(["list", file, "--table", "closed", "--json"])).stdout);
  expect(json).toMatchObject({ ok: false, code: 2, command: "list" });
  expect(json.error).toStartWith("issuemd list: Unknown option '--table'.");
  // Text that begins with a dash still learns where to put it.
  expect((await run(["rename", file, "2", "--table closes"])).stderr).toContain("place it at the end of the command after '--'");
  expect((await run(["nonsense", "--table"])).stderr).toContain("'--table'");
});

test("every manifest item key is in the help, the skill and the spec (#515)", async () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const between = (text: string, start: string, end: string) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start) + 1));
  const writing = read("skills/issuemd/references/writing.md");
  const spec = read("docs/spec.md");
  for (const [verb, keys, places] of [
    ["new", NEW_ITEM_KEYS, [between(writing, "## File several issues at once", "\n## "), between(spec, "**原子批量登记（#388）**", "\n\n")]],
    ["body", BODY_ITEM_KEYS, [between(writing, "- **`body FILE --from-manifest PATH`**", "\n- **")]],
  ] as const) {
    const help = between((await run([verb, "--help"])).stdout, "--from-manifest <path>", "\n  --");
    const list = verb === "new" ? /items? \{|file ordered (\{[^}]*\})/u.exec(help)![1]! : /body items (\{[^}]*\})/u.exec(help)![1]!;
    expect([...list.match(/\w+/gu) ?? []].sort()).toEqual([...keys].sort());
    for (const place of places) for (const key of keys) expect(place).toContain(key);
  }
});
