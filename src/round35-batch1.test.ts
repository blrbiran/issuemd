import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 35, batch 1: defects found while re-verifying dogfood items against
// the current build (issuemd_dogfooding/issue-20261124.md).

const dir = tempDir("issuemd-round35-");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const write = (name: string, text: string) => { const p = join(dir, `${++seq}-${name}`); writeFileSync(p, text); return p; };

test("body --from-manifest leaves the same bytes as the equivalent single body writes", async () => {
  const batch = fixture();
  const serial = fixture();
  const bodies = [
    { id: "2", body: "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n" },
    { id: "3", body: "**现象**：导出 CSV 保留空行。\n\n**验收判据**：空行原样导出。\n" },
  ];
  const items = bodies.map((item) => ({ id: item.id, file: write(`b${item.id}.md`, item.body) }));
  // Both bodies drop 根因/期望; a batch must name the blocks it removes (round 36, #215).
  const manifest = write("m.json", JSON.stringify({ version: 1, items: items.map((item) => ({ ...item, allowRemove: ["根因", "期望"] })) }));
  const preview = JSON.parse((await run(["body", batch, "--from-manifest", manifest, "--dry-run", "--json"])).stdout);
  expect((await run(["body", batch, "--from-manifest", manifest, "--if-plan", preview.plan])).code).toBe(0);
  for (const item of items) expect((await run(["body", serial, item.id, "--body-file", item.file])).code).toBe(0);
  expect(readFileSync(batch, "utf8")).toBe(readFileSync(serial, "utf8"));
});

// #202: one hand-written `### 关闭复核记录 #N` heading with no marker frame
// (W273) used to make every appendix-writing verb exit 3 on the whole ledger.
const validNote = (id: string, text: string) =>
  `### 关闭复核记录 #${id}（2026-11-30）\n<!-- issuemd:close-note:v1 key=${id}.1 lines=1 -->\n~~~\n${text}\n~~~\n<!-- issuemd:close-note:end -->\n`;
const damagedLedger = () => fixture(
  `${canonical.trimEnd()}\n\n${validNote("1", "first review")}\n### 关闭复核记录 #1（2026-12-01）\n\n手写的复核段落，没有 marker。\n`,
);
const w273 = async (path: string) =>
  JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === "W273");

test("#202 move-evidence works next to an existing W273", async () => {
  const path = damagedLedger();
  const result = await run(["body", path, "2", "--move-evidence", "现象"]);
  expect(result.code).toBe(0);
  expect((await w273(path)).length).toBe(1);
});

test("#202 editing the damaged history itself is still refused", async () => {
  const path = damagedLedger();
  const text = readFileSync(path, "utf8");
  const { closeNotesPreserved } = await import("./close-note-protection.js");
  const { parseLedger } = await import("./ledger.js");
  const edited = text.replace("手写的复核段落", "改过的复核段落");
  expect(closeNotesPreserved(parseLedger(text), parseLedger(edited))).toBe(false);
  const inserted = text.replace("### 关闭复核记录 #1（2026-12-01）", "插入一行\n### 关闭复核记录 #1（2026-12-01）");
  expect(closeNotesPreserved(parseLedger(text), parseLedger(inserted))).toBe(false);
});

test("#202 a change after damaged history is refused at its source line with a repair hint", async () => {
  const path = damagedLedger();
  expect((await run(["close", path, "3", "--status", "已修", "--criteria", "x", "--keep-body"])).code).toBe(0);
  const line = (await w273(path))[0].line;
  const before = readFileSync(path);
  const pruned = await run(["prune", path, "3", "--dry-run"]);
  expect(pruned.code).toBe(3);
  expect(pruned.stderr).toContain(`L${line} #1 Malformed or truncated close note frame`);
  expect(pruned.stderr).toMatch(/rename it \(for example `### 复核记录 #N`\)/);
  expect(readFileSync(path)).toEqual(before);
});

// #205: every command that parses --json says so in its usage line.

test("#199 the label overflow hint points at a command that lists labels", async () => {
  const many = Array.from({ length: 9 }, (_, index) => `**标签${index}**：x\n`).join("\n");
  const path = fixture();
  expect((await run(["body", path, "2", "--body-file", write("many.md", `${many}\n**验收判据**：y\n`)])).code).toBe(0);
  const miss = await run(["body", path, "2", "--append", "--before", "不存在的", "--body-file", write("a.md", "z\n")]);
  expect(miss.stderr).toContain(`issuemd show '${path}' 2 --json`);
  expect(miss.stderr).not.toContain("--label NAME");
});

