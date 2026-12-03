import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 A2/A6/A11/A12: criteria hints that do not cut criteria, one relabel
// command for a qualifier outside the bold label, a renumbered --keep-body
// cell, and a close refusal that names --keep-body only once.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round41-criteria-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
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

test("A2: W281 does not suggest renumbering", async () => {
  const w281 = (await warningsOf(ledger(continued))).find(({ code }) => code === "W281")!;
  expect(w281.message).toContain("move the item into 验收判据 (renumbering it only hides it from the criteria)");
  expect(w281.message).not.toContain("or renumber it");
});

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

test("A11: close --keep-body numbers two criteria blocks like the read view", async () => {
  const path = ledger("**现象**：x\n\n**验收判据**\n\n1. A\n2. B\n\n**现场**：y\n\n**验收判据**\n\n1. C\n");
  const view = (await showJson(path)).criteria;
  expect(view).toBe("1. A；2. B；3. C");
  const closed = await run(["close", path, "2", "--keep-body", "--criteria-from-body"]);
  expect(closed.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("1. A；2. B；3. C");
  expect((await run(["show", path, "2", "--json"])).stdout).toContain("1. A；2. B；3. C");
});

test("A11: new with duplicate criteria labels prints W206 on stderr", async () => {
  const file = join(dir, `body-${++sequence}.md`);
  writeFileSync(file, "**验收判据**：\n\n1. a\n\n**现场**：y\n\n**验收判据**：\n\n1. b\n");
  const made = await run(["new", ledger(continued), "--title", "dup", "--body-file", file]);
  expect(made.code).toBe(0);
  expect(made.stderr.split("\n").some((line) => line.startsWith("warning: W206"))).toBe(true);
});

test("A12: W268 + W281 refusal names --keep-body once; check W268 drops the 复核记录 advice", async () => {
  const path = ledger(`**现象**：x\n\n**验收判据**\n\n1. 甲。\n\n**说明**：这是一段叙述，不属于判据本身。\n\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。\n`);
  const found = await warningsOf(path);
  expect(found.map(({ code }) => code)).toContain("W281");
  const w268 = found.filter(({ code }) => code === "W268");
  expect(w268.length).toBeGreaterThan(0);
  for (const w of w268) expect(w.message).not.toContain("**复核记录**");
  const refused = await run(["close", path, "2", "--keep-body", "--criteria-from-body"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr.split("--keep-body").length - 1).toBe(1);
  expect(refused.stderr).toContain("--keep-body does not help");
});

test("final review Minor 3: W264 + W281 refusal names --keep-body once", async () => {
  const path = ledger(`**现象**：x\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。\n\n**补充判据**：丁。\n`);
  const codes = (await warningsOf(path)).map(({ code }) => code);
  expect(codes).toContain("W281");
  expect(codes).toContain("W264");
  const refused = await run(["close", path, "2", "--keep-body", "--criteria-from-body"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("W264 ");
  expect(refused.stderr).toContain("Merge it with 'issuemd sync FILE --merge-nearby', or pass reviewed --criteria TEXT");
  expect(refused.stderr.split("--keep-body").length - 1).toBe(1);
  expect(refused.stderr).toContain("--keep-body does not help");
});
