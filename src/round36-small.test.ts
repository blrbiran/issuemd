import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 36: smaller dogfood fixes (issuemd_dogfooding/issue-20261124.md).

const dir = mkdtempSync(join(tmpdir(), "issuemd-r36-small-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, `${++seq}-${name}`); writeFileSync(p, text); return p; };
const ledger = () => write("L.md", template);

test("#206 a fenced heading-only close-note example can be written with new and body --append", async () => {
  const path = ledger();
  const body = write("b.md", "**现象**\n\n```text\n### 关闭复核记录 #191（2026-12-01）\n\nbody\n```\n\n**验收判据**\n- a\n");
  const created = await run(["new", path, "--title", "repro fence heading", "--body-file", body]);
  expect(created.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("### 关闭复核记录 #191（2026-12-01）\n\nbody");
  const more = write("m.md", "**复测记录**：\n\n```text\n### 关闭复核记录 #191（2026-12-01）\n\nbody\n```\n");
  expect((await run(["body", path, "1", "--append", "--body-file", more])).code).toBe(0);
  // Heading + marker examples still pass (#187).
  const framed = write("f.md", "**复测记录 2**：\n\n```text\n### 关闭复核记录 #1（2026-12-01）\n<!-- issuemd:close-note:v1 key=1.1 lines=1 -->\n```\n");
  expect((await run(["body", path, "1", "--append", "--body-file", framed])).code).toBe(0);
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.warnings.filter((w: { code: string }) => w.code === "W273")).toEqual([]);
});

test("#206 an unfenced heading-only frame is still refused at its own line", async () => {
  const path = ledger();
  const body = write("b.md", "**现象**\n\n### 关闭复核记录 #191（2026-12-01）\n\nbody\n");
  const created = await run(["new", path, "--title", "x", "--body-file", body]);
  expect(created.code).not.toBe(0);
});

test("#221 a note on a closed issue previews a plan and applies it once", async () => {
  const path = ledger();
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const preview = JSON.parse((await run(["close", path, "1", "--note", "n1", "--dry-run", "--json"])).stdout);
  expect(preview.plan).toMatch(/^v1:[0-9a-f]{64}$/);
  const applied = await run(["close", path, "1", "--note", "n1", "--if-plan", preview.plan]);
  expect(applied.code).toBe(0);
  const again = await run(["close", path, "1", "--note", "n1", "--if-plan", preview.plan]);
  expect(again.code).toBe(4);
  expect(again.stderr.match(/no longer matches/g)?.length).toBe(1);
  const notes = JSON.parse((await run(["show", path, "1", "--json"])).stdout).closeNotes;
  expect(notes.length).toBe(1);
});

test("#216 a repeated label: show --label says which copy, every refusal names the round trip", async () => {
  const path = ledger();
  const body = write("b.md", "**复核记录**：first\n\n**复核记录**：second\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  const shown = await run(["show", path, "1", "--label", "复核记录"]);
  expect(shown.code).toBe(0);
  expect(shown.stderr).toContain("occurs 2 times in #1");
  expect(shown.stderr).toContain("showing the first");
  const json = JSON.parse((await run(["show", path, "1", "--label", "复核记录", "--json"])).stdout);
  expect(json.labelOccurrences.length).toBe(2);
  const refusals = [
    await run(["body", path, "1", "--drop-block", "复核记录", "--dry-run"]),
    await run(["body", path, "1", "--move-evidence", "复核记录", "--dry-run"]),
    await run(["body", path, "1", "--append", "--before", "复核记录", "--body-file", write("x.md", "**复测记录**：x\n")]),
  ];
  for (const refusal of refusals) {
    expect(refusal.code).toBe(2);
    expect(refusal.stderr).toContain("--body-only > b.md");
    expect(refusal.stderr).not.toMatch(/rename one first|choose a unique label|edit the body instead/);
  }
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.warnings.find((w: { code: string }) => w.code === "W275").message).toContain("--body-only > b.md");
});

test("#219 find searches moved-evidence and close-note frames under their owner id", async () => {
  const path = ledger();
  const body = write("b.md", "**背景**：p\n**取证**：ZZMOVED123 只在此段\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["body", path, "1", "--move-evidence", "取证"])).code).toBe(0);
  const moved = JSON.parse((await run(["find", path, "ZZMOVED123", "--json"])).stdout);
  expect(moved.matches.map((m: { id: string; where: string }) => [m.id, m.where])).toEqual([["1", "evidence"]]);
  expect(moved.scope.frames).toBe(1);
  expect(moved.scope.framesSkipped).toBe(0);
  expect((await run(["close", path, "1", "--criteria-from-body", "--keep-body", "--note", "ZZNOTE123 conclusion"])).code).toBe(0);
  const noted = JSON.parse((await run(["find", path, "ZZNOTE123", "--json"])).stdout);
  expect(noted.matches.length).toBe(1);
  expect(noted.matches[0].id).toBe("1");
  expect(noted.matches[0].where).toBe("close-note");
  expect(readFileSync(path, "utf8").split("\n")[noted.matches[0].line - 1]).toContain("ZZNOTE123");
});

test("#214 section --drop takes '### TITLE' inside 附录 and refuses issuemd frames", async () => {
  const path = write("L.md", template.trimEnd() + "\n\n### 小节甲\n\n内容甲\n\n### 小节乙\n\n内容乙\n");
  const hint = await run(["section", path, "小节甲", "--drop", "--dry-run"]);
  expect(hint.code).toBe(1);
  expect(hint.stderr).toContain('pass "### 小节甲"');
  expect(hint.stderr).not.toContain("## ###");
  const dry = await run(["section", path, "### 小节甲", "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toMatch(/section "小节甲": L\d+–L\d+, \d+ lines, \d+ bytes/);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(dry.stderr)![1]!;
  expect((await run(["section", path, "### 小节甲", "--drop", "--if-unchanged", snapshot])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("小节甲");
  expect(text).toContain("### 小节乙\n\n内容乙");
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).errors).toEqual([]);
  const appendix = await run(["section", path, "附录", "--drop", "--dry-run"]);
  expect(appendix.code).toBe(2);
  expect(appendix.stderr).toContain("### TITLE");
});

test("#214 a duplicate H3 lists both lines; a close-note frame is refused", async () => {
  const path = write("L.md", template.trimEnd() + "\n\n### 同名\n\na\n\n### 同名\n\nb\n");
  const dup = await run(["section", path, "### 同名", "--drop", "--dry-run"]);
  expect(dup.code).toBe(2);
  expect(dup.stderr).toMatch(/occurs 2 times \(L\d+, L\d+\)/);
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  const noted = write("N.md", template);
  expect((await run(["new", noted, "--title", "t", "--body-file", body])).code).toBe(0);
  expect((await run(["close", noted, "1", "--criteria-from-body", "--drop-body", "--note", "n"])).code).toBe(0);
  const heading = readFileSync(noted, "utf8").split("\n").find((line) => line.startsWith("### 关闭复核记录"))!;
  const refused = await run(["section", noted, heading, "--drop", "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("frame issuemd manages");
});
