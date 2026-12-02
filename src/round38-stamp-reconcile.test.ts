import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { maxStampSeq, reconcileStamps } from "./round-stamps.js";

// Round 38 Part E (stamp review follow-ups): restore by remaining budget, a
// body-creating append stamps like an append, stamps count on label lines
// only, and manifest totals agree with items[].stamps.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-stamp-reconcile-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const pad = (value: number) => String(value).padStart(2, "0");
const now = new Date();
const D = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const stamp = (seq: number, date = D) => ` <!-- issuemd:seq ${seq} ${date} -->`;
const unstamp = (text: string) => text.replace(/ <!-- issuemd:seq \d+ \d{4}-\d{2}-\d{2} -->/gu, "");
const CRITERIA_BODY = "**现象**：p\n\n**验收判据**\n\n- 甲\n";

let files = 0;
async function ledgerFile(...bodies: string[]): Promise<string> {
  const path = join(dir, `l${++files}.md`);
  writeFileSync(path, template);
  for (const [index, body] of bodies.entries()) {
    const bodyFile = join(dir, `b${files}-${index}.md`);
    writeFileSync(bodyFile, body);
    expect((await run(["new", path, "--title", `t${index + 1}`, "--body-file", bodyFile])).code).toBe(0);
  }
  return path;
}
async function write(path: string, id: string, text: string, ...extra: string[]) {
  const input = join(dir, `w${++files}.md`);
  writeFileSync(input, text);
  return run(["body", path, id, "--body-file", input, ...extra]);
}
async function bodyOnly(path: string, id = "1"): Promise<string> {
  const shown = await run(["show", path, id, "--body-only"]);
  expect(shown.code).toBe(0);
  return shown.stdout;
}

// ---- 1. restore is gated on the remaining budget ----------------------------

test("reconcileStamps restores one stamp text on every label that had it", () => {
  const s1 = stamp(1, "2026-11-01");
  const result = reconcileStamps([`**A**${s1}`, "", `**B**${s1}`], ["**A**", "", "**B**"]);
  expect(result).toMatchObject({ restored: 2, dropped: 0, stripped: 0 });
  expect(result.lines).toEqual([`**A**${s1}`, "", `**B**${s1}`]);
});

test("a stripped replace of a two-round append restores all three stamps and writes nothing", async () => {
  const path = await ledgerFile(CRITERIA_BODY);
  expect((await write(path, "1", "**第1轮复测**：a\n\n**第2轮复测**：b\n", "--append")).code).toBe(0);
  expect((await write(path, "1", "**第3轮复测**：c\n", "--append")).code).toBe(0);
  const before = readFileSync(path, "utf8");
  expect(before).toContain(`**第1轮复测**：a${stamp(1)}`);
  expect(before).toContain(`**第2轮复测**：b${stamp(1)}`);
  expect(before).toContain(`**第3轮复测**：c${stamp(2)}`);
  const result = await write(path, "1", unstamp(await bodyOnly(path)), "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 3, dropped: 0, stripped: 0 });
  expect(readFileSync(path, "utf8")).toBe(before);
});

// ---- 2. an append that creates the body ----------------------------------

test("an append that creates a missing body strips copied stamps and stamps the round", async () => {
  const path = await ledgerFile(CRITERIA_BODY, CRITERIA_BODY);
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("### Issue 2:");
  expect(start).toBeGreaterThan(0);
  const next = text.indexOf("\n## ", start);
  writeFileSync(path, text.slice(0, start) + text.slice(next + 1));
  expect(readFileSync(path, "utf8")).not.toContain("### Issue 2:");
  const result = await write(path, "2", "**旧**：x <!-- issuemd:seq 999999999 2026-12-02 -->\n", "--append", "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).stamps).toEqual({ restored: 0, dropped: 0, stripped: 1 });
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain("999999999");
  expect(after).toContain(`**旧**：x${stamp(1)}\n`);
});

// ---- 3. stamps count on label lines only -----------------------------------

test("a stamp on a prose line is stripped and spends no budget", () => {
  const s1 = stamp(1, "2026-11-01");
  const result = reconcileStamps([`**A**：a${s1}`], [`prose${s1}`, "", "**A**：a"]);
  expect(result).toMatchObject({ restored: 1, dropped: 0, stripped: 1 });
  expect(result.lines).toEqual(["prose", "", `**A**：a${s1}`]);
  // An old stamp on prose is not a stamp at all: nothing to keep or drop.
  expect(reconcileStamps([`prose${s1}`], ["prose"])).toMatchObject({ restored: 0, dropped: 0, stripped: 0 });
});

test("maxStampSeq counts label lines only", () => {
  expect(maxStampSeq([`**A**：a${stamp(3)}`, "", `prose${stamp(99)}`])).toBe(3);
  expect(maxStampSeq([`prose${stamp(99)}`])).toBe(0);
});

test("a prose stamp does not inflate the next append's number", async () => {
  const path = await ledgerFile(`**现象**：p\n\nsome prose${stamp(50)}\n\n**验收判据**\n\n- 甲\n`);
  expect((await write(path, "1", "**第1轮复测**：a\n", "--append")).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**第1轮复测**：a${stamp(1)}\n`);
});

// ---- 4. manifest totals agree with items[].stamps --------------------------

test("--from-manifest: an item that becomes a no-op still reports its counts, marked noChanges, in the total", async () => {
  const path = await ledgerFile(CRITERIA_BODY, CRITERIA_BODY);
  expect((await write(path, "1", "**第1轮复测**：a\n", "--append")).code).toBe(0);
  expect((await write(path, "2", "**第1轮复测**：b\n", "--append")).code).toBe(0);
  const one = join(dir, `m${++files}-1.md`);
  const two = join(dir, `m${files}-2.md`);
  // #1 only loses its stamp (restored, then identical: a no-op); #2 changes.
  writeFileSync(one, unstamp(await bodyOnly(path, "1")));
  writeFileSync(two, unstamp(await bodyOnly(path, "2")).replace("：b", "：b 改"));
  const manifest = join(dir, `m${files}.json`);
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "1", file: one.split("/").at(-1) }, { id: "2", file: two.split("/").at(-1) }] }));
  const preview = await run(["body", path, "--from-manifest", manifest, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const json = JSON.parse(preview.stdout);
  const items = json.items as { id: string; noChanges?: true; stamps?: { restored: number; dropped: number; stripped: number } }[];
  expect(items.map(({ id, noChanges }) => [id, noChanges ?? false])).toEqual([["2", false], ["1", true]]);
  const sum = { restored: 0, dropped: 0, stripped: 0 };
  for (const item of items) for (const key of ["restored", "dropped", "stripped"] as const) sum[key] += item.stamps?.[key] ?? 0;
  expect(json.stamps).toEqual(sum);
  expect(sum).toEqual({ restored: 2, dropped: 0, stripped: 0 });
});
