// Round 34: many open ids close with one edit and one proof. The one-by-one
// path is the reference: with and without batching, every file is the same.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __resetTestParseCounts, __setTestHook, __testParseCounts } from "../../src/io.js";
import { archiveWrites, canonical, printedToken, tempDir } from "../kit.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { sectionHeading, VOCABULARIES, type Lang } from "../../src/vocabulary.js";
import { starterLines } from "../../src/start-ledger.js";

const root = tempDir("issuemd-close-together-");
const saved = { hooks: process.env.ISSUEMD_TEST_HOOKS, date: process.env.ISSUEMD_TEST_DATE };
const restore = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
beforeEach(() => { process.env.ISSUEMD_TEST_HOOKS = "1"; process.env.ISSUEMD_TEST_DATE = "2026-02-02"; });
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_CLOSE_BATCH;
  restore("ISSUEMD_TEST_HOOKS", saved.hooks);
  restore("ISSUEMD_TEST_DATE", saved.date);
});

let seq = 0;
type Outcome = { code: number; applied: number | undefined; ledger: string; archive: string; stderr: string; stages: string[]; parsed: number };

/** Preview, then apply when the preview passes. */
async function close(text: string, args: string[], { batch = true, archive, apply = true }: { batch?: boolean; archive?: string; apply?: boolean } = {}): Promise<Outcome> {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const file = join(dir, "x.md"), companion = join(dir, "x.archive.md");
  writeFileSync(file, text);
  if (archive !== undefined) writeFileSync(companion, archive);
  if (batch) delete process.env.ISSUEMD_TEST_CLOSE_BATCH; else process.env.ISSUEMD_TEST_CLOSE_BATCH = "off";
  const stages: string[] = [];
  __setTestHook((stage) => { stages.push(stage); });
  __resetTestParseCounts();
  const preview = await run(["close", file, ...args, "--dry-run"]);
  const parsed = __testParseCounts().characters;
  __setTestHook(undefined);
  const applied = preview.code === 0 && apply ? await run(["close", file, ...args, "--if-unchanged", printedToken(preview.stderr)]) : undefined;
  delete process.env.ISSUEMD_TEST_CLOSE_BATCH;
  return {
    code: preview.code, applied: applied?.code, ledger: readFileSync(file, "utf8"), archive: existsSync(companion) ? readFileSync(companion, "utf8") : "",
    // The tokens bind the directory; everything else must match.
    stderr: preview.stderr.replaceAll(dir, "").replace(/[0-9a-f]{16}-[\w-]+/gu, "TOKEN"), stages, parsed,
  };
}
const together = ({ stages }: Outcome) => stages.reduce((sum, stage) => sum + Number(/^close-together:(\d+)$/u.exec(stage)?.[1] ?? 0), 0);

/** Both paths give the same files, codes and text; returns how many ids went in one edit with others. */
async function same(text: string, args: string[], archive?: string): Promise<number> {
  const given = archive === undefined ? {} : { archive };
  const one = await close(text, args, { ...given, batch: false });
  const many = await close(text, args, given);
  expect(together(one)).toBe(0);
  const files = ({ code, applied, ledger, archive: companion, stderr }: Outcome) => ({ code, applied, ledger, companion, stderr });
  expect(files(many)).toEqual(files(one));
  return together(many);
}

const issues = (from: number, count: number) => Array.from({ length: count }, (_, at) => String(from + at));
/** `count` open issues, with a body of several labels and two criteria each. */
function synthetic(count: number, { lang = "zh" as Lang, tail = undefined as string[] | undefined, body = undefined as ((id: string) => string[]) | undefined } = {}): string {
  const words = VOCABULARIES[lang], lines = starterLines(lang), ids = issues(1, count);
  const rowAt = lines.indexOf(sectionHeading(words, "index")) + 4;
  lines.splice(rowAt, 0, ...ids.map((id) => `| ${id} | ${words.statusDefaults.open} | P2 | t${id} |`));
  const appendix = lines.indexOf(sectionHeading(words, "appendix"));
  const bodies = ids.flatMap((id) => [`### Issue ${id}: t${id}`, "", ...(body?.(id) ?? [`text ${id}`, "", `**${words.criteria}**:`, "", `- a${id}`, `- b${id}`]), ""]);
  return [...lines.slice(0, appendix), ...bodies, ...(tail ?? [lines[appendix]!, "", "### log", "", "kept"])].join("\n") + "\n";
}
const inBody = (id: string, added: string, text = canonical) =>
  text.replace(new RegExp(`(### Issue ${id}: [^]*?)(\\n\\n(?=##))`, "u"), (_, body: string, gap: string) => `${body}\n${added}${gap}`);

describe.skipIf(!archiveWrites)("closing several ids in one edit", () => {
  test("published files match real independent single-ID closes, including reverse input and notes", async () => {
    const source = synthetic(6);
    const singleFiles = async (text: string, archive: string | undefined, ids: string[], flags: string[]) => {
      const dir = join(root, `${++seq}`);
      mkdirSync(dir);
      const file = join(dir, "x.md"), sidecar = join(dir, "x.archive.md");
      writeFileSync(file, text);
      if (archive !== undefined) writeFileSync(sidecar, archive);
      for (const id of ids) {
        const single = await run(["close", file, id, ...flags]);
        expect(single.code, single.stderr).toBe(0);
      }
      return { ledger: readFileSync(file, "utf8"), archive: readFileSync(sidecar, "utf8") };
    };
    const seed = await singleFiles(source, undefined, ["6"], []);
    const flags = ["--status", "已修", "--note", "已复核"];
    const reusable = await singleFiles(seed.ledger, seed.archive, ["3"], flags);
    for (const { text, archive, ids, flags: closeFlags } of [
      { text: source, archive: undefined, ids: ["2", "3"], flags: [] },
      { text: seed.ledger, archive: reusable.archive, ids: ["3", "2"], flags },
    ]) {
      const batch = await close(text, [...ids, ...closeFlags], { archive });
      const single = await singleFiles(text, archive, ids, closeFlags);
      expect(batch.applied).toBe(0);
      expect(single.archive).toContain("kind=body");
      expect(single.archive).toContain("kind=criteria");
      expect(single.archive).toContain("kind=record");
      expect(batch.ledger).toBe(single.ledger);
      expect(batch.archive).toBe(single.archive);
      if (archive !== undefined) expect(batch.archive.startsWith(archive)).toBe(true);
    }
  });

  test("ordinary ids all go together, in both languages", async () => {
    for (const lang of ["zh", "en"] as const) expect(await same(synthetic(6, { lang }), ["5", "2", "4", "1"])).toBe(4);
    expect(await same(canonical, ["2", "3"])).toBe(2);
  });

  test("the options every id takes", async () => {
    for (const flags of [["--no-criteria"], ["--drop-body"], ["--status", VOCABULARIES.zh.statusDefaults.fixed, "--note", "复核过 #94"]]) {
      expect(await same(synthetic(5), ["1", "2", "3", ...flags])).toBe(3);
    }
    expect(await same(synthetic(4), ["1", "2", "3", "--keep-body"])).toBe(0);
  });

  test("an id that cannot be closed alone goes one by one; the others still go together", async () => {
    const body = (id: string) => [`text ${id}`, "", ...(id === "4" ? ["<!-- open", ""] : []), "**验收判据**:", "", `- a${id}`, `- b${id}`, ...(id === "4" ? ["", "-->"] : [])];
    const outcome = await close(synthetic(8, { body }), ["1", "2", "3", "4", "5", "6"], { apply: false });
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain("#4");
    expect(together(outcome)).toBe(5);
    expect(await same(synthetic(8, { body }), ["1", "2", "3", "4", "5", "6"])).toBe(5);
  });

  test("after a first close settles the appendix the rest go together", async () => {
    const heading = "## 附录";
    for (const tail of [[], [heading, "", "", "text"], [heading, "text"]]) {
      expect(await same(synthetic(6, { tail }), ["1", "2", "3", "4"])).toBeGreaterThanOrEqual(3);
    }
  });

  test("a file that ends in blank lines loses one per close, so its ids go one by one", async () => {
    expect(await same(synthetic(5, { tail: ["## 附录", "", "text", "", "", ""] }), ["1", "2", "3"])).toBe(0);
    await same(synthetic(5, { tail: ["## 附录", "", "", ""] }), ["1", "2", "3"]);
  });

  test("a fence left open in 附录 refuses as before", async () => {
    const text = synthetic(4, { tail: ["## 附录", "", "```", "abc"] });
    const args = ["1", "2", "--status", "已修", "--note", "n"];
    await same(text, args);
    expect((await close(text, args)).code).toBe(3);
  });

  test("a comment or raw HTML across two bodies is judged in the order given", async () => {
    for (const [open, shut] of [["<!-- 开始", "结束 -->"], ["<pre>", "</pre>"]] as const) {
      const text = inBody("3", shut, inBody("2", open));
      await same(text, ["3", "2"]);
      await same(text, ["2", "3"]);
    }
  });

  test("a comment an open neighbour leaves open is not let out by the edit", async () => {
    // #3 stays; its comment ends in #4, which goes: 附录 would vanish into the comment.
    const text = inBody("4", "\n结束 -->", inBody("3", "\n<!-- 开始"));
    await same(text, ["2", "4"]);
    expect((await close(text, ["2", "4"])).code).toBe(3);
  });

  test("an appendix emptied by the last record leaves no blank line at the end of the file", async () => {
    const note = serializeCloseNote("1", "2026-01-01", 1, ["old"], undefined, VOCABULARIES.zh);
    const text = synthetic(5, { tail: ["## 附录", "", ...note] });
    expect(await same(text, ["1", "2", "3", "4"])).toBe(3);
    expect((await close(text, ["1", "2", "3", "4"])).ledger.endsWith("## 附录\n")).toBe(true);
  });

  test("a body that runs to the end of the file", async () => {
    const at = canonical.indexOf("## 正文"), appendix = canonical.indexOf("## 附录");
    const text = `${canonical.slice(0, at)}${canonical.slice(appendix).trimEnd()}\n\n${canonical.slice(at, appendix).trimEnd()}\n`;
    for (const ids of [["4", "3", "2"], ["2", "3", "4"], ["3", "4", "2"]]) await same(text, ids);
    expect(await same(text, ["2", "3", "4"])).toBe(2);
  });

  test("bodies with no blank line between them keep their exact payload", async () => {
    expect(await same(canonical.replace("宽度。\n\n### Issue 3", "宽度。\n### Issue 3"), ["2", "3"])).toBe(2);
  });

  test("a warning that refuses a close still refuses it", async () => {
    const text = inBody("3", "\n**补充判据**：另一条");
    await same(text, ["2", "3"]);
    expect((await close(text, ["2", "3"])).code).not.toBe(0);
  });

  test("ids reopened with their old frames in the companion", async () => {
    const closed = await close(synthetic(5), ["1", "2", "3"]);
    const dir = join(root, `${++seq}`);
    mkdirSync(dir);
    writeFileSync(join(dir, "x.md"), closed.ledger);
    writeFileSync(join(dir, "x.archive.md"), closed.archive);
    for (const id of ["1", "2"]) expect((await run(["reopen", join(dir, "x.md"), id])).code).toBe(0);
    await same(readFileSync(join(dir, "x.md"), "utf8"), ["1", "2", "4", "5"], readFileSync(join(dir, "x.archive.md"), "utf8"));
  });

  test("an id with a note in 附录 splits the run, and its legacy form is still filed", async () => {
    const note = serializeCloseNote("3", "2026-01-01", 1, ["old"], undefined, VOCABULARIES.zh);
    const text = synthetic(7, { tail: ["## 附录", "", ...note, "", "### log", "", "kept"] });
    expect(await same(text, ["1", "2", "3", "4", "5", "--status", "已修", "--note", "n"])).toBe(4);
  });

  test("the freed-ids note is one line, with the lines of the ledger as it is now", async () => {
    const body = (id: string) => [`见本台账 #${90 + Number(id)}`, "", "**验收判据**:", "", `- a${id}`, `- b${id}`];
    const text = synthetic(4, { body });
    const line = (id: number) => text.split("\n").indexOf(`见本台账 #${id}`) + 1;
    const outcome = await close(text, ["3", "1"], { apply: false });
    expect(outcome.stderr).toContain(`note: no longer reserved after the bodies moved out: #91 was at L${line(91)}, #93 was at L${line(93)}\n`);
    expect(outcome.stderr.match(/no longer reserved/gu)).toHaveLength(1);
    expect((await close(text, ["3", "1", "--drop-body"], { apply: false })).stderr).not.toContain("no longer reserved");
  });

  test("the cost does not multiply by the ledger: twice the ids in twice the ledger", async () => {
    const cost = async (count: number) => {
      const outcome = await close(synthetic(count), issues(1, count - 1), { apply: false });
      expect(outcome.code).toBe(0);
      return outcome;
    };
    const small = await cost(40), large = await cost(80);
    expect(large.parsed / small.parsed).toBeLessThan(3);
    const reads = ({ stages }: Outcome) => stages.filter((stage) => stage.startsWith("archive-")).length;
    const companion = (await close(synthetic(3), ["1", "2"])).archive;
    const withCompanion = async (count: number) => reads(await close(synthetic(count), issues(3, count - 3), { archive: companion, apply: false }));
    expect(await withCompanion(24)).toBe(await withCompanion(8));
  });

  test("random ledgers", async () => {
    let batched = 0, ids = 0;
    const [from, to] = (process.env.ISSUEMD_CLOSE_SEEDS ?? "1-240").split("-").map(Number) as [number, number];
    for (let seed = from; seed <= to; seed++) {
      const made = randomLedger(seed);
      if (!made) continue;
      try { batched += await same(made.text, made.args); } catch (error) { throw new Error(`seed ${seed} ${made.args.join(" ")}: ${(error as Error).message}`); }
      ids += made.count;
    }
    // Comparing one-by-one with itself would prove nothing.
    expect(batched / ids).toBeGreaterThan(0.3);
  }, 600_000);
});

/** Mulberry32: the same ledgers on every run. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomLedger(seed: number): { text: string; args: string[]; count: number } | undefined {
  const next = random(seed * 7919);
  const chance = (p: number) => next() < p;
  const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!;
  // Most ledgers are ordinary; the others have a little of everything odd.
  const odd = chance(0.5) ? 0.08 : 0;
  const ids = issues(21, 3 + Math.floor(next() * 6));
  const cite = () => `#${chance(0.5) ? pick(ids) : 90 + Math.floor(next() * 9)}`;
  const criteria = (id: string) => pick([
    `**验收判据**：c${id}`, `**验收判据**：c${id}`, `**验收判据**：\n\n1. 甲${id}\n2. 乙`, `**验收判据**：\n\n- 甲${id}\n- 乙 ${cite()}`,
    `**验收判据**：${"长".repeat(70)} ${cite()}`, "**验收判据**：1. 甲；2. 乙", `**验收判据**：\n\n1. ${"长".repeat(50)}\n2. a | b`,
  ]);
  const fragment = () => pick([`见 ${cite()}`, "```\ncode\n```", "> 引用\n续", "- a\n\n  b", "    缩进", "[x]: http://e/", "见 [x]", "<!-- 注 -->",
    "| # | 状态 |\n|---|---|\n| 77 | x |", "#### 小节\n\n文字", "<details>\n内容\n</details>", "末尾  "]);
  const broken = () => pick(["<!-- 开", "合 -->", "<pre>", "</pre>", "```", "~~~", "<script>", "</script>", "- ```\n  a", "**补充判据**：另"]);
  const maybe = (p: number, make: () => string) => chance(p) ? [make()] : [];
  const bodies = ids.filter(() => !chance(odd)).map((id) => {
    const parts = [...maybe(0.7, () => `**现象**：x${id}`), ...maybe(0.4, fragment), ...maybe(odd, broken), ...(chance(odd) ? [] : [criteria(id)]), ...maybe(0.3, fragment), ...maybe(odd, broken)];
    return `### Issue ${id}: t${id}\n\n${parts.join(chance(0.8) ? "\n\n" : "\n")}`;
  });
  if (chance(0.05)) bodies.reverse();
  const gap = () => chance(odd) ? pick(["\n", "\n\n\n", " \n\n"]) : "\n\n";
  const note = (id: string) => `${serializeCloseNote(id, "2026-01-01", 1, ["旧"], undefined, VOCABULARIES.zh).join("\n")}\n`;
  const pointer = "<!-- issuemd:archived kind=body key=1 sha256=0123456789abcdef -->\n";
  const appendix = chance(odd * 2) ? pick(["", "## 附录\n\n\n文\n", "## 附录\n\n```\nx\n", "## 附录\n\n文\n\n\n", "## 附录\n文\n", "## 附录\n\n说明\n\n### 记录\n\n\n\n文字\n"])
    : pick(["## 附录\n\n### 记录\n\n文字\n", "## 附录\n", ...(chance(0.2) ? [`## 附录\n\n${pointer}\n### 记录\n\n文字\n`] : []), "## 附录\n<!-- issuemd:appendix:auto -->\n", "## 附录\n\n- a\n\n  b\n", "## 附录\n\n### 记录\n\n见 #95\n", `## 附录\n\n${note(pick(ids))}`]);
  const head = canonical.slice(0, canonical.indexOf("## 索引"));
  const closed = `## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n${chance(0.8) ? "| 1 | 已修 | P3 | 登录 | x |\n| 7–20 | 撤回 | | 无 | 早 |\n" : ""}`;
  const index = `## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n${ids.map((id) => `| ${id} | ${pick(["未决", "观察", "部分解决"])} | ${pick(["P1", "P2", ""])} | t${id} |`).join("\n")}\n`;
  const body = `## 正文\n\n${chance(0.1) ? "说明文字\n\n" : ""}${bodies.map((text, at) => text + (at === bodies.length - 1 ? "\n" : gap())).join("")}`;
  const sections = chance(0.8) || !appendix ? [index, closed, body, appendix]
    : pick([[index, closed, appendix, body], [index, appendix, closed, body], [index, closed, body, "## 自定\n\n文 #92\n", appendix]]);
  let text = head + sections.filter(Boolean).join("\n");
  if (chance(odd)) text += "\n";
  if (chance(odd)) text = text.replace(/\n+$/u, "");
  if (chance(0.1)) text = text.replaceAll("\n", "\r\n");
  const wanted = ids.filter(() => chance(0.7)).sort(() => next() - 0.5);
  if (wanted.length < 2) return undefined;
  const flags = pick([[], [], [], ["--no-criteria"], ["--drop-body"], ["--status", "已修", "--note", "复核过 #94"], ["--status", "延后"], ...(chance(0.1) ? [["--status", "并入"]] : [])]);
  return { text, args: [...wanted, ...flags], count: wanted.length };
}
