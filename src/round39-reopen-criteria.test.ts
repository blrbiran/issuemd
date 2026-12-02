import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { isCriteriaLabel, isSentenceLikeLabel } from "./ledger-edit.js";
import { classifyLabel } from "./compaction.js";

// Round 39 §4.2 / §12-2 (#237): a closed row whose criteria were rewritten
// with `close --criteria` reopens with the table's criteria as **验收判据**;
// the body's old criteria blocks become one history block, verbatim.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round39-reopen-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  const sub = join(dir, `${++sequence}`);
  // One directory per ledger so archive files never collide.
  mkdirSync(sub);
  const path = join(sub, "x.md");
  writeFileSync(path, text);
  return path;
}
const withCriteria = (block: string) => canonical.replace("**验收判据**：重启后保持上次宽度。", block);
async function show(path: string, id = "2") {
  const result = await run(["show", path, id, "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
}
async function errors(path: string) {
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  return { errors: checked.errors as { code: string }[], warnings: checked.warnings as { code: string; id?: string }[] };
}
const bodyOf = (path: string) => {
  const text = readFileSync(path, "utf8");
  return text.slice(text.indexOf("### Issue 2:"), text.indexOf("### Issue 3:"));
};

const HISTORY = "重开前的验收条件";

test("the history label is not a criteria label, a round/review head or a sentence", () => {
  expect(isCriteriaLabel(HISTORY)).toBe(false);
  expect(isSentenceLikeLabel(HISTORY)).toBe(false);
  expect(classifyLabel(HISTORY, false)).not.toBe("round");
});

test("reopen promotes rewritten table criteria", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria", "1. new-a；2. new-b"])).code).toBe(0);
  const closed = await show(path);
  expect(closed.criteriaItems).toEqual(["new-a", "new-b"]);

  const preview = await run(["reopen", path, "2", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("#2 criteria in the table differ from the body; the table's 2 items would become 验收判据");
  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  const receipt = JSON.parse(reopened.stdout);
  expect(receipt.report).toContain("criteria in the table differ");
  expect(receipt.criteriaPromoted).toEqual({ from: ["old-a", "old-b"], to: ["new-a", "new-b"] });

  const open = await show(path);
  expect(open.criteriaItems).toEqual(closed.criteriaItems);
  const body = bodyOf(path);
  expect(body).toContain(`**${HISTORY}**`);
  const history = body.slice(body.indexOf(`**${HISTORY}**`));
  expect(history).toContain("old-a");
  expect(history).toContain("old-b");
  // The 关闭时判据 line stays (history record, round 18/36 behavior).
  expect(body).toContain("**关闭时判据**");
  expect((await errors(path)).errors).toEqual([]);

  // A later default close reads the promoted body, not the old criteria.
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await show(path)).criteriaItems).toEqual(["new-a", "new-b"]);
});

test("reopen unchanged when table equals body", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  const before = bodyOf(path);
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  const receipt = JSON.parse(reopened.stdout);
  expect(receipt.report ?? "").not.toContain("criteria in the table differ");
  expect(receipt.criteriaPromoted).toBeUndefined();
  expect(bodyOf(path)).toBe(before);
});

test("alias criteria blocks go into the history block too", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n\n**追加判据**：\n- old-b"));
  // The alias block makes --criteria-from-body refuse (W264); the reviewed
  // criteria go in the table and the body is kept verbatim.
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. new-a；2. new-b", "--keep-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "2"]);
  expect(reopened.code).toBe(0);
  const open = await show(path);
  expect(open.criteriaItems).toEqual(["new-a", "new-b"]);
  expect(open.criteriaBlocks).toHaveLength(1);
  const body = bodyOf(path);
  expect(body).toContain("old-a");
  expect(body).toContain("old-b");
  expect(body).not.toContain("**追加判据**");
  const checked = await errors(path);
  expect(checked.errors).toEqual([]);
  expect(checked.warnings.filter(({ code }) => code === "W206")).toEqual([]);
});

test("a closure reason is not promoted: only an 已修 cell holds criteria (skeleton rule)", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  expect((await run(["close", path, "2", "--status", "决定不改", "--criteria", "产品裁决：不做", "--keep-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  const receipt = JSON.parse(reopened.stdout);
  expect(receipt.criteriaPromoted).toBeUndefined();
  expect(receipt.report ?? "").not.toContain("criteria in the table differ");
  const open = await show(path);
  expect(open.criteriaItems).toEqual(["old-a", "old-b"]);
  expect(bodyOf(path)).not.toContain(`**${HISTORY}**`);
  // Round 38 behavior: the reason is kept as the 关闭时判据 history line.
  expect(open.labels["关闭时判据"]).toBe("产品裁决：不做");
});

async function moveCell(path: string) {
  const preview = await run(["close", path, "2", "--criteria-to-archive", "--summary", "auto", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const snapshot = JSON.parse(preview.stdout).snapshot;
  expect((await run(["close", path, "2", "--criteria-to-archive", "--summary", "auto", "--if-unchanged", snapshot])).code).toBe(0);
  expect((await show(path)).criteria).toContain("（全文已外移）");
}

test("a moved cell is compared by its archived full text: differing items are promoted", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. new-a；2. new-b"])).code).toBe(0);
  await moveCell(path);
  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  expect(JSON.parse(reopened.stdout).criteriaPromoted).toEqual({ from: ["old-a", "old-b"], to: ["new-a", "new-b"] });
  expect((await show(path)).criteriaItems).toEqual(["new-a", "new-b"]);
  expect((await errors(path)).errors).toEqual([]);
});

test("a moved cell whose archived full text equals the body is not promoted", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  const before = bodyOf(path);
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  await moveCell(path);
  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  expect(JSON.parse(reopened.stdout).criteriaPromoted).toBeUndefined();
  expect(bodyOf(path)).toBe(before);
});

async function promoteFrom(block: string) {
  const path = fixture(withCriteria(block));
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. new-a；2. new-b", "--keep-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  return { path, receipt: JSON.parse(reopened.stdout) };
}
async function assertOneCriteriaBlock(path: string) {
  const open = await show(path);
  expect(open.criteriaItems).toEqual(["new-a", "new-b"]);
  expect(open.criteriaBlocks).toHaveLength(1);
  const checked = await errors(path);
  expect(checked.errors).toEqual([]);
  expect(checked.warnings.filter(({ code }) => code === "W206")).toEqual([]);
  // The next default close takes the promoted criteria.
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await show(path)).criteriaItems).toEqual(["new-a", "new-b"]);
}

test("a label behind an HTML comment is renamed where the parser sees it", async () => {
  const { path, receipt } = await promoteFrom("<!-- n -->**验收判据**：\n1. old-a\n2. old-b");
  expect(receipt.criteriaPromoted).toEqual({ from: ["old-a", "old-b"], to: ["new-a", "new-b"] });
  expect(bodyOf(path)).toContain(`<!-- n -->**${HISTORY}**：\n1. old-a`);
  await assertOneCriteriaBlock(path);
});

test("an alias label behind an HTML comment is demoted where the parser sees it", async () => {
  const { path, receipt } = await promoteFrom("**验收判据**：\n1. old-a\n\n<!-- n -->**追加判据**：\n- old-b");
  expect(receipt.criteriaPromoted).toBeDefined();
  expect(bodyOf(path)).toContain("<!-- n -->追加判据：\n- old-b");
  await assertOneCriteriaBlock(path);
});

test("a qualifier inside the bold is carried into the history label", async () => {
  const label = `${HISTORY}（v2）`;
  expect(isCriteriaLabel(label)).toBe(false);
  expect(isSentenceLikeLabel(label)).toBe(false);
  expect(classifyLabel(label, false)).not.toBe("round");
  const { path, receipt } = await promoteFrom("**验收判据（v2）**：\n1. old-a\n2. old-b");
  expect(receipt.criteriaPromoted).toBeDefined();
  expect(bodyOf(path)).toContain(`**${label}**：\n1. old-a`);
  await assertOneCriteriaBlock(path);
});

test("a qualifier outside the bold stays where it was", async () => {
  const { path, receipt } = await promoteFrom("**验收判据**（全局）：\n1. old-a\n2. old-b");
  expect(receipt.criteriaPromoted).toBeDefined();
  expect(bodyOf(path)).toContain(`**${HISTORY}**（全局）：\n1. old-a`);
  await assertOneCriteriaBlock(path);
});

test("reopen writes table items verbatim: a bare hash is not wrapped (§4.2 round trip)", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria", "1. 甲 abc1234def 通过；2. new-b"])).code).toBe(0);
  const closed = await show(path);
  const row = (text: string) => text.split("\n").find((line) => /^\| *2 *\|/.test(line));
  const cellBefore = row(readFileSync(path, "utf8"));

  const reopened = await run(["reopen", path, "2", "--json"]);
  expect(reopened.code).toBe(0);
  const receipt = JSON.parse(reopened.stdout);
  expect(receipt.criteriaPromoted.to).toEqual(closed.criteriaItems);
  const open = await show(path);
  expect(open.criteriaItems).toEqual(closed.criteriaItems);
  expect(bodyOf(path)).toContain("**验收判据**：\n1. 甲 abc1234def 通过\n");

  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect(row(readFileSync(path, "utf8"))).toBe(cellBefore);
});

test("reopen evidence wraps only digit-bearing hashes, the W202 rule (#27)", async () => {
  const path = fixture(withCriteria("**验收判据**：\n1. old-a\n2. old-b"));
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria", "1. deadbeef 与 abc1234 通过；2. new-b"])).code).toBe(0);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  const evidence = bodyOf(path).split("\n").find((line) => line.startsWith("**关闭时判据**"));
  expect(evidence).toBe("**关闭时判据**：1. deadbeef 与 ` abc1234 ` 通过；2. new-b");
});

for (const [what, block] of [
  ["several items", "**验收判据**：\n1. 甲 abc1234def 通过\n2. new-b"],
  ["one item", "**验收判据**：甲 abc1234def 通过"],
] as const) {
  test(`skeleton reopen after --drop-body writes criteria verbatim (${what}; §4.2 round trip)`, async () => {
    const path = fixture(withCriteria(block));
    expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
    const closed = await show(path);
    const row = (text: string) => text.split("\n").find((line) => /^\| *2 *\|/.test(line));
    const cellBefore = row(readFileSync(path, "utf8"));
    expect((await run(["reopen", path, "2"])).code).toBe(0);
    expect((await show(path)).criteriaItems).toEqual(closed.criteriaItems);
    expect(bodyOf(path)).not.toContain("` abc1234def `");
    expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
    expect(row(readFileSync(path, "utf8"))).toBe(cellBefore);
  });
}
