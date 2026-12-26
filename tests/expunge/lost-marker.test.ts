import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writerInDirs } from "../kit.js";

// Round 35 (#500, #501, #525): where a moved row is has one answer, whatever
// happened to the marker that names it. Reads say what they can; writes stop
// at a marker that cannot be trusted.

const fixture = writerInDirs(tempDir("issuemd-lost-marker-"), "L.md", canonical);
const read = (path: string) => readFileSync(path, "utf8");
const edit = (file: string, change: (text: string) => string) => {
  const before = read(file), after = change(before);
  expect(after).not.toBe(before);
  writeFileSync(file, after);
};
const ok = async (...args: string[]) => { const result = await run(args); expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0); return result; };
const apply = async (...args: string[]) => {
  const preview = await ok(...args, "--dry-run");
  await ok(...args, "--if-unchanged", /^next: .*--if-unchanged (\S+)$/mu.exec(preview.stderr)![1]!);
};
const json = async (...args: string[]) => { const result = await run([...args, "--json"]); return { code: result.code, stderr: result.stderr, ...JSON.parse(result.stdout) }; };
const codes = async (file: string) => { const { diagnostics } = await json("check", file); return [...diagnostics.errors, ...diagnostics.warnings].map(({ code }: { code: string }) => code).filter((code) => ["E133", "W278", "W287"].includes(code)); };
const LINE = (name: string) => new RegExp(`^<!-- issuemd:${name}: .*\\n`, "mu");
const newId = (file: string, id: string) => json("new", file, "--id", id, "--title", "x", "--criteria", "c", "--dry-run");

async function moved() {
  const file = fixture();
  await ok("close", file, "2", "--status", "已修", "--criteria-from-body");
  const whole = await json("show", file, "2");
  await apply("expunge", file, "2");
  return { file, whole };
}

test.skipIf(!archiveWrites)("the archived-rows marker is lost: every per-id command still finds the row, and the next move writes it back", async () => {
  const { file, whole } = await moved();
  edit(file, (text) => text.replace(LINE("archived-rows"), ""));
  const shown = await json("show", file, "2");
  expect(shown).toMatchObject({ code: 0, status: "已修", archiveFile: "L.archive.md" });
  expect(shown.body.content).toBe(whole.body.content);
  expect(await json("reopen", file, "2", "--dry-run")).toMatchObject({ code: 0, ok: true });
  expect((await newId(file, "2")).error).toContain("its row is in the archive file");
  expect(await codes(file)).toEqual(["W278"]);
  expect((await run(["close", file, "2", "--note", "n"])).stderr).toContain("#2 is retired; 'issuemd show ");
  await apply("expunge", file, "5");
  expect(read(file)).toMatch(/archived-rows: 2=[0-9a-f]{16},5=/u);
  expect(await codes(file)).toEqual([]);
});

test.skipIf(!archiveWrites)("reopening another row writes the marker back too", async () => {
  const { file } = await moved();
  await apply("expunge", file, "5");
  edit(file, (text) => text.replace(LINE("archived-rows"), ""));
  await apply("reopen", file, "5");
  expect(read(file)).toMatch(/archived-rows: 2=[0-9a-f]{16} -->/u);
  expect(await codes(file)).toEqual([]);
});

test.skipIf(!archiveWrites)("several different rows for one id: none is picked", async () => {
  const { file } = await moved();
  await apply("reopen", file, "2");
  await ok("close", file, "2", "--status", "撤回", "--criteria", "不做");
  await apply("expunge", file, "2");
  // The current row stands first in the file: it reuses the first frame.
  await apply("reopen", file, "2");
  const marker = LINE("archived-rows");
  await ok("close", file, "2", "--status", "撤回", "--criteria", "再次不做");
  await apply("expunge", file, "2");
  edit(file, (text) => text.replace(marker, ""));
  const shown = await json("show", file, "2");
  expect(shown.code).toBe(3);
  expect(shown.error).toMatch(/3 different rows for it \([0-9a-f]{16} at L\d+, /u);
  const refused = await json("reopen", file, "2", "--dry-run");
  expect(refused.code).toBe(3);
  expect(refused.error).toContain("W278");
  expect((await newId(file, "2")).code).toBe(2);
  expect(await codes(file)).toEqual(["W278"]);
  await apply("expunge", file, "5");
  expect(read(file)).toMatch(/archived-rows: 5=/u);
});

test.skipIf(!archiveWrites).each([
  ["archived-rows cannot be read", (text: string) => text.replace(LINE("archived-rows"), "<!-- issuemd:archived-rows: bad -->\n")],
  ["expunged cannot be read", (text: string) => text.replace(LINE("expunged"), "<!-- issuemd:expunged: bad -->\n")],
  ["expunged is lost", (text: string) => text.replace(LINE("expunged"), "")],
])("%s: one E133, show reads the row, writes refuse", async (_name, damage) => {
  const { file } = await moved();
  edit(file, damage);
  const before = read(file);
  expect(await codes(file)).toEqual(["E133"]);
  const shown = await run(["show", file, "2"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("侧栏宽度不可调");
  expect(shown.stderr).toContain("issuemd check");
  for (const result of [await json("reopen", file, "2", "--dry-run"), await newId(file, "2"), await newId(file, "19")]) {
    expect(result.code).toBe(3);
    expect(result.error).toContain("E133");
  }
  expect((await json("find", file, "侧栏")).scope.complete).toBe(false);
  expect(read(file)).toBe(before);
});

test.skipIf(!archiveWrites)("a row in the archive file outranks an old export route, before and after it comes back (#500)", async () => {
  const file = fixture();
  await ok("close", file, "2", "--status", "已修", "--criteria-from-body");
  edit(file, (text) => `<!-- issuemd:high-water: 21 -->\n<!-- issuemd:expunged: 21 -->\n<!-- issuemd:expunged-to: 2,21 path="old.md" -->\n${text}`);
  await apply("expunge", file, "2");
  const refused = await newId(file, "2");
  expect(refused.error).toContain("its row is in the archive file");
  expect(refused).not.toHaveProperty("expungedTo");
  expect((await newId(file, "21")).expungedTo).toBe("old.md");
  const exported = async () => (await json("check", file)).expunged.map(({ ids }: { ids: unknown }) => ids);
  const before = JSON.stringify(await exported());
  expect(before).toContain("21");
  expect(before).not.toMatch(/\b2\b/u);
  await apply("reopen", file, "2");
  expect(JSON.stringify(await exported())).toBe(before);
});

test.skipIf(!archiveWrites)("lists and counts go by the marker and read no archive file for a lost one", async () => {
  const { file } = await moved();
  edit(file, (text) => text.replace(LINE("archived-rows"), ""));
  const archive = join(dirname(file), "L.archive.md");
  const views = async () => JSON.stringify([await run(["list", file]), await run(["counts", file]), await run(["list", file, "--closed"])]);
  const before = await views();
  writeFileSync(archive, "not an archive file\n");
  expect(await views()).toBe(before);
});

// ---- findings of the implementation review ---------------------------------------

test.skipIf(!archiveWrites)("a damaged archive file proves nothing about a lost marker: the older row is not taken for the current one", async () => {
  const { file } = await moved();
  await apply("reopen", file, "2");
  await ok("close", file, "2", "--status", "撤回", "--criteria", "改为撤回");
  await apply("expunge", file, "2");
  const archive = join(dirname(file), "L.archive.md");
  edit(archive, (text) => { const at = text.lastIndexOf("改为撤回"); return `${text.slice(0, at)}改成撤回${text.slice(at + 4)}`; });
  edit(file, (text) => text.replace(LINE("archived-rows"), ""));
  for (const args of [["show", file, "2"], ["reopen", file, "2", "--dry-run"]]) {
    const refused = await json(...args);
    expect(refused.code).toBe(3);
    expect(refused.error).toContain("L.archive.md is damaged at L");
  }
  const { diagnostics } = await json("check", file);
  const lost = diagnostics.warnings.find(({ code, id }: { code: string; id?: string }) => code === "W278" && String(id) === "2");
  expect(lost.message).toContain("2=SHA16");
  const next = await run(["expunge", file, "5", "--dry-run"]);
  expect(next.stdout).not.toMatch(/^\+.*archived-rows: .*\b2=/mu);
});

test.skipIf(!archiveWrites)("the only frame is damaged: the refusal says the archive file could not be read whole", async () => {
  const { file } = await moved();
  const archive = join(dirname(file), "L.archive.md");
  edit(archive, (text) => { const at = text.lastIndexOf("侧栏宽度不可调"); return `${text.slice(0, at)}侧栏宽度不可改${text.slice(at + 7)}`; });
  edit(file, (text) => text.replace(LINE("archived-rows"), ""));
  expect((await run(["show", file, "2"])).stderr).toMatch(/destination not recorded; L\.archive\.md is damaged at L\d+/u);
});

test.each([["one id lost", "<!-- issuemd:expunged: 22 -->\n"], ["the whole marker lost", ""]])("an old route outlives the expunged marker that lost its id (%s)", async (_name, expunged) => {
  const sha = (digit: string) => digit.repeat(64);
  const file = fixture(`<!-- issuemd:high-water: 30 -->\n${expunged}<!-- issuemd:expunged-to:v2 owner="L.md" path="old.md" count=2 proofs="21:${sha("1")},22:${sha("2")}" -->\n${canonical}`);
  expect((await json("check", file)).expunged).toEqual([{ ids: [21, 22], path: "old.md", exists: false }]);
  if (!archiveWrites) return; // compact needs them
  const preview = await run(["compact", file, "--closed-records", "--dry-run"]);
  expect(preview.stdout).toContain('+<!-- issuemd:expunged-to: 21-22 path="old.md" -->');
});
