import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 35, batch 1: defects found while re-verifying dogfood items against
// the current build (issuemd_dogfooding/issue-20261124.md).

const dir = mkdtempSync(join(tmpdir(), "issuemd-round35-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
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

test("#202 an existing W273 does not block close paths that write the appendix", async () => {
  for (const args of [
    ["close", "3", "--status", "已修", "--criteria", "x", "--note", "n", "--drop-body"],
    ["close", "3", "--status", "已修", "--criteria", "x", "--keep-body"],
    ["close", "2", "--criteria-from-body", "--drop-body"],
  ]) {
    const path = damagedLedger();
    const before = await w273(path);
    expect(before.length).toBe(1);
    const result = await run([args[0]!, path, ...args.slice(1)]);
    expect({ args, code: result.code, stderr: result.stderr }).toMatchObject({ code: 0 });
    expect(result.stderr).toMatch(/existing W273 left unchanged \(L\d+\)/);
    const after = await w273(path);
    expect(after.map((w: { id: string; message: string }) => [w.id, w.message]))
      .toEqual(before.map((w: { id: string; message: string }) => [w.id, w.message]));
  }
});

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

// #204: --json receipts must say each thing once and always be an envelope.
const lineCount = (text: string, needle: string) => text.split("\n").filter((line) => line.includes(needle)).length;

test("#204 narrow --json reports 'criteria replaced' once", async () => {
  const path = fixture();
  const result = JSON.parse((await run(["narrow", path, "3", "--criteria", "1. x", "--json"])).stdout);
  expect(lineCount(result.report, "criteria replaced")).toBe(1);
});

test("#204 close --note --json reports the removal and the note key once", async () => {
  const path = fixture();
  const result = JSON.parse((await run(["close", path, "3", "--status", "已修", "--criteria", "x", "--note", "n", "--json", "--drop-body"])).stdout);
  expect(lineCount(result.report, "removed ")).toBe(1);
  expect(lineCount(result.report, "note: 3.1")).toBe(1);
});

test("#204 text mode stderr is unchanged by the dedupe", async () => {
  const path = fixture();
  const result = await run(["narrow", path, "3", "--criteria", "1. x"]);
  expect(lineCount(result.stderr, "criteria replaced")).toBe(1);
});

test("#204 an unknown option under --json still prints one envelope", async () => {
  const path = fixture();
  const result = await run(["new", path, "--title", "t", "--bogus", "--json"]);
  expect(result.code).toBe(2);
  const envelope = JSON.parse(result.stdout);
  expect(envelope).toMatchObject({ ok: false, code: 2, command: "new" });
  expect(envelope.error).toContain("--bogus");
});

test("#204 reopen --json carries the id", async () => {
  const path = fixture();
  const result = JSON.parse((await run(["reopen", path, "1", "--json"])).stdout);
  expect(result).toMatchObject({ ok: true, command: "reopen", id: "1" });
});

// #205: every command that parses --json says so in its usage line.
test("#205 usage lines advertise --json exactly where the option exists", async () => {
  const { COMMANDS } = await import("./cli.js") as unknown as { COMMANDS: Record<string, { usage: string; options: string[] }> };
  for (const [name, spec] of Object.entries(COMMANDS)) {
    expect({ name, advertised: spec.usage.includes("--json") }).toEqual({ name, advertised: spec.options.includes("json") });
  }
  const help = (await run(["--help"])).stdout;
  expect(help).not.toContain("(read commands)");
  for (const name of ["close", "body", "narrow", "criteria", "sync"]) {
    expect((await run([name, "--help"])).stdout.split("\n")[0]).toContain("--json");
  }
});

test("#195 body on a closed issue names close --note and the keep-body round trip", async () => {
  const path = fixture();
  const result = await run(["body", path, "1", "--body-file", write("n.md", "x\n")]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(`issuemd close ${path} 1 --note`);
  expect(result.stderr).toContain("--keep-body");
});

test("#194 close --keep-body --note reports the archive heading line", async () => {
  const path = fixture();
  const result = await run(["close", path, "2", "--status", "已修", "--no-criteria", "--keep-body", "--note", "hi"]);
  expect(result.code).toBe(0);
  const at = Number(/in 附录 at L(\d+)/.exec(result.stderr)![1]);
  expect(readFileSync(path, "utf8").split("\n")[at - 1]).toContain("（已关闭，正文保留）");
});

test("#194 --move-evidence accepts **stars** and names candidates on a miss", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--move-evidence", "**现象**"])).code).toBe(0);
  const miss = await run(["body", fixture(), "2", "--move-evidence", "现像"]);
  expect(miss.code).not.toBe(0);
  expect(miss.stderr).toContain("did you mean **现象**?");
  // Round 38 #199: with a suggestion, only the pointer to the full list.
  expect(miss.stderr).toMatch(/all \d+ labels \(the labels field\): issuemd show .* 2 --json/);
});

test("#194 --move-evidence does not claim a W201 it never had", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--move-evidence", "现象"]);
  expect(result.stderr).not.toContain("W201 cleared");
});

test("#199 the label overflow hint points at a command that lists labels", async () => {
  const many = Array.from({ length: 9 }, (_, index) => `**标签${index}**：x\n`).join("\n");
  const path = fixture();
  expect((await run(["body", path, "2", "--body-file", write("many.md", `${many}\n**验收判据**：y\n`)])).code).toBe(0);
  const miss = await run(["body", path, "2", "--append", "--before", "不存在的", "--body-file", write("a.md", "z\n")]);
  expect(miss.stderr).toContain(`issuemd show '${path}' 2 --json`);
  expect(miss.stderr).not.toContain("--label NAME");
});

test("#201 the duplicate-label refusal uses file line numbers", async () => {
  const path = fixture();
  const note = write("dup.md", "**复核记录**：一\n");
  expect((await run(["body", path, "2", "--append", "--body-file", note])).code).toBe(0);
  const refused = await run(["body", path, "2", "--append", "--body-file", note]);
  expect(refused.code).toBe(2);
  const at = Number(/existing at L(\d+)/.exec(refused.stderr)![1]);
  expect(readFileSync(path, "utf8").split("\n")[at - 1]).toContain("**复核记录**");
});

test("#176 an empty canonical plus **判据（不变）** list merges and then closes", async () => {
  const path = fixture();
  const body = write("176.md", "**现象**：x\n\n**验收判据**：\n\n**判据（不变）**\n\n1. 甲\n2. 乙\n");
  expect((await run(["body", path, "2", "--body-file", body, "--drop-criteria"])).code).toBe(0);
  const merged = await run(["sync", path, "--merge-nearby"]);
  expect({ code: merged.code, stderr: merged.stderr }).toMatchObject({ code: 0 });
  expect(merged.stderr).not.toContain("skipped #2");
  const closed = await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  expect(closed.code).toBe(0);
  expect((await run(["list", path, "--closed"])).stdout).toMatch(/^2 .*1\. 甲；2\. 乙/m);
});

test("#176 W261 does not offer a sentence-shaped bold line as a rename target", async () => {
  const path = fixture();
  const body = write("176b.md", "**现象**：x\n\n**第三十九轮复核（x）：主形态已修，判据不变**\n\n1. 甲\n");
  expect((await run(["body", path, "2", "--body-file", body, "--drop-criteria"])).code).toBe(0);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  const w261 = checked.warnings.find((w: { code: string; id: string }) => w.code === "W261" && w.id === "2");
  expect(w261?.message ?? "").not.toMatch(/rename/i);
});

test("#171 W271's 'register the id' works: new --id registers a prose-reserved number", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--append", "--body-file", write("r.md", "见 #21\n")])).code).toBe(0);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).warnings.some((w: { code: string; id: string }) => w.code === "W271" && w.id === "21")).toBe(true);
  const created = await run(["new", path, "--id", "21", "--title", "被引用的那条"]);
  expect({ code: created.code, stderr: created.stderr }).toMatchObject({ code: 0 });
  expect(created.stderr).toMatch(/registers #21 referenced at L\d+/);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).warnings.some((w: { code: string }) => w.code === "W271")).toBe(false);
});

test("#171 a body citing its own id is accepted the same way with and without --id", async () => {
  const auto = fixture();
  const explicit = fixture();
  const body = write("self.md", "**现象**：见 #21\n\n**验收判据**：x\n");
  expect((await run(["new", auto, "--title", "t", "--body-file", body])).stdout.trim()).toBe("21");
  expect((await run(["new", explicit, "--id", "21", "--title", "t", "--body-file", body])).code).toBe(0);
});

test("#104 close without criteria only mentions code fences when one hides a label", async () => {
  const plain = fixture();
  await run(["body", plain, "2", "--body-file", write("nc.md", "**现象**：x\n"), "--drop-criteria"]);
  const refused = await run(["close", plain, "2", "--criteria-from-body", "--drop-body"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).not.toContain("code fence");
  const fenced = fixture();
  await run(["body", fenced, "2", "--body-file", write("fc.md", "**现象**：x\n\n```md\n**验收判据**：example\n```\n"), "--drop-criteria"]);
  expect((await run(["close", fenced, "2", "--criteria-from-body", "--drop-body"])).stderr).toContain("code fence");
});

test("#104 standard synonyms (验收标准/完成标准/判定标准/必须满足) get a hint and a mechanical rename", async () => {
  for (const label of ["验收标准", "完成标准", "判定标准", "必须满足"]) {
    const path = fixture();
    await run(["body", path, "2", "--body-file", write("syn.md", `**现象**：x\n\n**${label}**：\n\n1. 甲\n2. 乙\n`), "--drop-criteria"]);
    const w261 = JSON.parse((await run(["check", path, "--json"])).stdout).warnings.find((w: { code: string; id: string }) => w.code === "W261" && w.id === "2");
    expect({ label, message: w261?.message ?? "" }).toEqual({ label, message: expect.stringContaining("--criteria-labels") });
    expect((await run(["sync", path, "--criteria-labels"])).code).toBe(0);
    expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  }
});

test("#115 the check summary separates --strict blockers from advisory warnings and names the cause", async () => {
  const path = fixture();
  // W261 (blocks --strict) on #2, plus a W271 (advisory).
  await run(["body", path, "2", "--body-file", write("s.md", "**现象**：见 #21\n"), "--drop-criteria"]);
  const result = await run(["check", path, "--strict"]);
  expect(result.code).toBe(3);
  const summary = result.stdout.trim().split("\n").at(-1)!;
  expect(summary).toMatch(/strict 1/);
  expect(summary).toMatch(/other 1/);
  expect(result.stdout).toContain("--strict fails on: W261 x1");
  const plain = await run(["check", path]);
  expect(plain.stdout).not.toContain("--strict fails on");
});

test("#124 text show and list --with-body say when W268 cuts the criteria", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", write("w268.md", "**现象**：x\n\n**验收判据**：\n\n1. 甲\n\n**根因 A 已验证是纯环境。**：说明\n\n2. 乙\n"), "--drop-criteria"]);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).warnings.some((w: { code: string }) => w.code === "W268")).toBe(true);
  for (const args of [["show", path, "2"], ["show", path, "2", "--body-only"], ["list", path, "--json", "--with-body", "--fields", "all"]]) {
    const result = await run(args);
    expect({ args, stderr: result.stderr }).toEqual({ args, stderr: expect.stringMatching(/note: #2 criteria end at L\d+ \(W268\)/) });
  }
  expect((await run(["show", path, "3"])).stderr).not.toContain("W268");
});

test("#127 find by issue id returns that issue's row", async () => {
  const path = fixture();
  expect((await run(["new", path, "--id", "91", "--title", "ninety one"])).code).toBe(0);
  for (const pattern of ["91", "#91"]) {
    const result = JSON.parse((await run(["find", path, pattern, "--json"])).stdout);
    expect({ pattern, hit: result.matches.find((m: { where: string }) => m.where === "id") })
      .toEqual({ pattern, hit: expect.objectContaining({ id: "91", where: "id", table: "open" }) });
  }
  const text = await run(["find", path, "#91"]);
  expect(text.stdout).toContain("#91");
  const range = JSON.parse((await run(["find", path, "9", "--json"])).stdout);
  expect(range.matches.find((m: { where: string }) => m.where === "id")).toMatchObject({ table: "closed" });
});
