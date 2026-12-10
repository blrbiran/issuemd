import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 41 A2/A6/A11/A12: criteria hints that do not cut criteria, one relabel
// command for a qualifier outside the bold label, a renumbered --keep-body
// cell, and a close refusal that names --keep-body only once.

const dir = tempDir("issuemd-round41-criteria-");
const issue2 = "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n";
let sequence = 0;
function ledger(body: string): string {
  if (!canonical.includes(issue2)) throw new Error("fixture changed");
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical.replace(issue2, body));
  return path;
}
type Warning = { code: string; message: string; id?: string; line: number };
const warningsOf = async (path: string) =>
  (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as Warning[]).filter(({ id }) => id === "2");
const showJson = async (path: string) => JSON.parse((await run(["show", path, "2", "--json"])).stdout);

const continued = "**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。\n";
const qualified = "**现象**：x\n\n**验收判据**（全局）\n\n1. a\n2. b\n";
const command = '--relabel "验收判据（全局）" --to 验收判据';
const dropped = "the qualifier （全局） is dropped";

test("A6: W261, new and sync --criteria-labels give the same relabel command", async () => {
  const path = ledger(qualified);
  const w261 = (await warningsOf(path)).find(({ code }) => code === "W261")!;
  expect(w261.message).toContain(command);
  expect(w261.message).toContain(dropped);

  const bodyFile = join(dir, `body-${++sequence}.md`);
  writeFileSync(bodyFile, qualified);
  const made = await run(["new", ledger(continued), "--title", "x", "--body-file", bodyFile]);
  expect(made.code).toBe(0);
  expect(made.stderr).toContain(command);
  expect(made.stderr).toContain(dropped);
  expect(made.stderr).not.toContain("manually");

  const sync = await run(["sync", path, "--criteria-labels"]);
  expect(sync.stderr).toContain(command);
  expect(sync.stderr).toContain(dropped);

  const preview = await run(["body", path, "2", "--relabel", "验收判据（全局）", "--to", "验收判据", "--dry-run"]);
  const snapshot = /--if-unchanged ([0-9a-f]{16})/.exec(preview.stdout + preview.stderr)?.[1];
  expect(snapshot).toBeDefined();
  const done = await run(["body", path, "2", "--relabel", "验收判据（全局）", "--to", "验收判据", "--if-unchanged", snapshot!]);
  expect(done.code).toBe(0);
  expect((await warningsOf(path)).filter(({ code }) => code === "W261")).toEqual([]);
  expect((await showJson(path)).criteriaItems).toEqual(["a", "b"]);
});

