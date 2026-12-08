import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { tempDir } from "../tests/kit.js";

// Round 39 §4.6 + §12 item 6 (#239): a whole line `**X**（…）` with nothing
// after the closing parenthesis is a label, named and classified exactly like
// `**X**（…）：`, except inside a criteria block, where it stays content.

const dir = tempDir("issuemd-round39-paren-");
const fixtureText = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const canonical = fixtureText("canonical-clean.md");
const issue2 = "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n";
let sequence = 0;
/** A ledger whose #2 body is `body`, written as bytes (no write verb in between). */
function ledger(body: string): string {
  if (!canonical.includes(issue2)) throw new Error("fixture changed");
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical.replace(issue2, body));
  return path;
}
type Warning = { code: string; message: string; id?: string; line: number };
const criteria = "\n**验收判据**：\n\n1. a\n";

test("paren label without colon anchors --label and --before", async () => {
  const path = ledger(`**背景**：p\n\n**现场**（真实环境，r72）\n正文\n${criteria}`);
  const label = await run(["show", path, "2", "--label", "现场（真实环境，r72）"]);
  expect(label.code).toBe(0);
  expect(label.stdout).toContain("正文");
  const note = join(dir, "note.md");
  writeFileSync(note, "**复核记录**：插在现场之前。\n");
  const before = await run(["body", path, "2", "--append", "--before", "现场（真实环境，r72）", "--body-file", note]);
  expect(before.code).toBe(0);
  expect(readFileSync(path, "utf8")).toMatch(/\*\*复核记录\*\*：插在现场之前。[^\n]*\n\n\*\*现场\*\*（真实环境，r72）\n/u);
});

/** The W261 line of `check` and the write receipt for the same body. */
async function receiptAndCheck(body: string): Promise<{ receipt: string; check: Warning }> {
  const path = ledger(issue2);
  const file = join(dir, `receipt-${sequence}.md`);
  writeFileSync(file, body);
  const written = await run(["body", path, "2", "--body-file", file, "--drop-criteria"]);
  expect(written.code).toBe(0);
  const check = (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as Warning[])
    .find(({ code, id }) => code === "W261" && id === "2")!;
  return { receipt: written.stderr.split("\n").find((line) => line.startsWith("W261:"))!, check };
}

test("W261 receipt and check name the same line and the unreadable line", async () => {
  // Alias renamable: the sync hint leads, the unreadable line comes second.
  const renamable = await receiptAndCheck("**判据**：\n- x\n\n**背景**：p\n\n**验收判据**（全局）说明文字\n\n1. a\n");
  expect(renamable.check.line).toBe(56);
  expect(renamable.receipt).toContain(`at L${renamable.check.line};`);
  expect(renamable.receipt).toContain("--criteria-labels");
  expect(renamable.check.message).toContain("rename **判据** to **验收判据**");
  for (const text of [renamable.receipt, renamable.check.message]) {
    expect(text).toContain("also L61: '**验收判据**（全局）说明文字' is not read as a label");
  }
  // Nothing to rename: the unreadable line leads in both.
  const unreadable = await receiptAndCheck("**背景**：p\n\n**验收判据**（全局）说明文字\n\n1. a\n");
  expect(unreadable.check.line).toBe(58);
  expect(unreadable.receipt).toContain("at L58;");
  for (const text of [unreadable.receipt, unreadable.check.message]) {
    expect(text).toContain("L58: '**验收判据**（全局）说明文字' is not read as a label");
  }
});

test("an unreadable-looking line inside another criteria block is not named", async () => {
  // It is content of **判据** there; the hint is the alias rename, in both.
  const inside = await receiptAndCheck("**背景**：p\n**判据**：\n- x\n**验收判据**（全局）说明文字\n1. a\n");
  expect(inside.check.line).toBe(57);
  expect(inside.check.message).not.toContain("is not read as a label");
  expect(inside.receipt).toContain("at L57;");
  expect(inside.receipt).not.toContain("is not read as a label");
});

