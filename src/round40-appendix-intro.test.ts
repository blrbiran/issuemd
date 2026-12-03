import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 fix wave (whole-branch review, W284): a managed block written at
// the top of 附录 goes after the appendix's intro prose, so the intro is not
// displaced below the block and reported as stray text on the next check.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-intro-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const INTRO = "本附录收录复核记录。\n第二行说明。\n";
/** Put the intro prose directly under `## 附录` (before whatever already follows it). */
const withIntro = (text: string) => {
  expect(text).toContain("\n## 附录\n\n");
  return text.replace("\n## 附录\n\n", `\n## 附录\n\n${INTRO}\n`);
};

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const gateOf = (stderr: string) => /--if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{32})?)/.exec(stderr)![1]!;
const w284 = async (path: string) => {
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  return json.warnings.filter(({ code }: { code: string }) => code === "W284") as { message: string; line: number }[];
};

/** Run the same writes on the canonical fixture and on the one with an intro; return both results. */
async function both(steps: ((path: string) => Promise<void>)[]) {
  const plain = fresh(canonical);
  const intro = fresh(withIntro(canonical));
  for (const step of steps) {
    await step(plain);
    await step(intro);
  }
  return { plain: read(plain), intro: read(intro), introPath: intro };
}
const cli = (...args: string[]) => async (path: string) => {
  const result = await run(args.map((arg) => arg === "FILE" ? path : arg));
  expect(result.code).toBe(0);
};
const gated = (...args: string[]) => async (path: string) => {
  const preview = await run([...args.map((arg) => arg === "FILE" ? path : arg), "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run([...args.map((arg) => arg === "FILE" ? path : arg), "--if-unchanged", gateOf(preview.stderr)]);
  expect(applied.code).toBe(0);
};

async function expectIntroKept(result: Awaited<ReturnType<typeof both>>) {
  // Exact bytes: the intro sits directly under the heading, every other byte
  // is what the same write produces on a ledger without an intro.
  expect(result.intro).toBe(withIntro(result.plain));
  expect(await w284(result.introPath)).toEqual([]);
  expect((await run(["check", result.introPath, "--strict"])).code).toBe(0);
}

test("default close (body pointer + criteria items record) keeps the intro above both", async () => {
  const result = await both([cli("close", "FILE", "2")]);
  expect(result.intro).toContain(`## 附录\n\n${INTRO}\n<!-- issuemd:archived kind=body key=2 sha256=`);
  await expectIntroKept(result);
});

test("close --note on a closed id keeps the intro above the new frame", async () => {
  const result = await both([cli("close", "FILE", "1", "--note", "复核：12/12")]);
  expect(result.intro).toContain(`## 附录\n\n${INTRO}\n### 关闭复核记录 #1（`);
  await expectIntroKept(result);
});

test("close --status --note on an open id keeps the intro above the record and the note", async () => {
  await expectIntroKept(await both([cli("close", "FILE", "4", "--status", "已修", "--note", "复核通过")]));
});

test("close --criteria-to-archive keeps the intro above the criteria pointer", async () => {
  await expectIntroKept(await both([cli("close", "FILE", "2"), gated("close", "FILE", "2", "--criteria-to-archive")]));
});

test("close --keep-body, then prune --to-archive: the pointer still goes under the intro", async () => {
  await expectIntroKept(await both([
    cli("close", "FILE", "3", "--keep-body"),
    async (path) => {
      const preview = await run(["prune", path, "3", "--to-archive", "--dry-run"]);
      expect(preview.code).toBe(0);
      expect((await run(["prune", path, "3", "--to-archive", "--confirm", "--if-unchanged", gateOf(preview.stderr)])).code).toBe(0);
    },
  ]));
});

test("sync --criteria-items records go under the intro", async () => {
  const flattened = (text: string) => text.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |", "| 5 | 决定不改 | | 支持 IE11 | - 甲；- 乙 |");
  const plain = fresh(flattened(canonical));
  const intro = fresh(withIntro(flattened(canonical)));
  for (const path of [plain, intro]) {
    const preview = await run(["sync", path, "--criteria-items"]);
    expect(preview.code).toBe(0);
    expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", gateOf(preview.stderr)])).code).toBe(0);
  }
  expect(read(intro)).toContain(`## 附录\n\n${INTRO}\n### 关闭判据记录 #5`);
  await expectIntroKept({ plain: read(plain), intro: read(intro), introPath: intro });
});

test("intro text already displaced below a managed block stays W284, with the intro hint", async () => {
  const path = fresh(canonical);
  expect((await run(["close", path, "1", "--note", "复核：12/12"])).code).toBe(0);
  // What an older issuemd left behind: the frame went above the intro.
  writeFileSync(path, read(path).replace("<!-- issuemd:close-note:end -->\n", `<!-- issuemd:close-note:end -->\n\n${INTRO}`));
  const found = await w284(path);
  expect(found).toHaveLength(1);
  expect(found[0]!.message).toEndWith(
    `add a ### heading above them, then issuemd section FILE "### TITLE" --drop or --to-archive; ` +
    "or, if it introduces the appendix, move it directly under ## 附录");
});
