// Exports development builds wrote before round 31: the ledger still says where the rows went, and nothing more.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-old-exports-"), "ledger.md");
const read = (path: string) => readFileSync(path, "utf8");
const json = async (...args: string[]) => JSON.parse((await run([...args, "--json"])).stdout);
const w287 = (report: any) => report.diagnostics.warnings.filter(({ code }: any) => code === "W287");
const sha = (digit: string) => digit.repeat(64);
const EXPUNGED = "<!-- issuemd:expunged: 40-42,44a -->";
const V1 = [EXPUNGED, '<!-- issuemd:expunged-to: 40-41,44a path="cold 1.md" -->', '<!-- issuemd:expunged-to: 42 path="b.md" -->'];
const V2 = [EXPUNGED, "<!-- issuemd:expunged-proof-required:v2 41-42,44a -->",
  `<!-- issuemd:expunged-to:v2 owner="ledger.md" path="cold 1.md" count=1 proofs="41:${sha("1")}" -->`,
  `<!-- issuemd:expunged-to:v2 owner="ledger.md" path="cold 1.md" count=1 proofs="44a:${sha("2")}" -->`,
  `<!-- issuemd:expunged-to:v2 owner="ledger.md" path="b.md" count=1 proofs="42:${sha("3")}" -->`,
  '<!-- issuemd:expunged-to: 40 path="cold 1.md" -->'];
const ledger = (records: readonly string[], text = canonical) => fixture(`<!-- issuemd:high-water: 44 -->\n${records.join("\n")}\n${text}`);

test.each([["v1", V1], ["v2", V2]] as const)("%s records: every refusal names the file, and a missing file is one advisory W287", async (_form, records) => {
  const file = ledger(records);
  const shown = await run(["show", file, "44a", "--json"]);
  expect(shown.code).toBe(1);
  expect(JSON.parse(shown.stdout)).toMatchObject({ ok: false, error: "issuemd show: #44a was expunged (moved to cold 1.md)", expungedTo: "cold 1.md" });
  expect((await run(["reopen", file, "42"])).stderr).toContain("#42 was expunged (moved to b.md) and cannot be reopened");
  expect((await run(["new", file, "--title", "x", "--id", "40"])).stderr).toContain("was expunged (moved to cold 1.md); expunged ids are never reused");
  const report = await json("check", file, "--strict");
  expect(report).toMatchObject({ ok: true, expunged: [{ path: "cold 1.md", exists: false }, { path: "b.md", exists: false }] });
  expect(w287(report).map(({ file, ids }: any) => [file, ids])).toEqual([["cold 1.md", ["40", "41", "44a"]], ["b.md", ["42"]]]);
  expect(report.diagnostics.errors).toEqual([]);
  for (const name of ["cold 1.md", "b.md"]) writeFileSync(join(dirname(file), name), "anything\n");
  expect(w287(await json("check", file))).toEqual([]);
  // A missing or odd file never holds up a write.
  expect((await run(["priority", file, "2", "P0"])).code).toBe(0);
});

test("find says which old export files it did not search", async () => {
  const file = ledger(V2);
  expect((await json("find", file, "登录")).scope).toMatchObject({ expungedTargetsNotSearched: 2, complete: false });
  expect((await run(["find", file, "登录"])).stderr).toContain("2 old export file(s) not searched: cold 1.md, b.md");
});

test("a record that cannot be read is W287 at its line, and the refusal says so", async () => {
  const file = ledger([EXPUNGED, '<!-- issuemd:expunged-to: 40-x path="b.md" -->']);
  expect(w287(await json("check", file))).toEqual([expect.objectContaining({ line: 3, message: expect.stringContaining("cannot be read") })]);
  expect((await run(["show", file, "40"])).stderr).toContain("(destination not recorded; L3 cannot be read)");
});

test.skipIf(!archiveWrites)("compact --closed-records rewrites v2 records as one line per file, once", async () => {
  const file = ledger(V2);
  const before = read(file);
  const preview = await json("compact", file, "--closed-records", "--dry-run");
  expect(preview.exportRecords).toBe("compacted");
  const applied = await run(["compact", file, "--closed-records", "--if-plan", preview.plan]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(applied.stderr).toContain("expunged-to:v2 records rewritten as one line per export file");
  expect(read(file)).toBe(before.replace(`${V2.slice(1).join("\n")}\n`,
    '<!-- issuemd:expunged-to: 40-41,44a path="cold 1.md" -->\n<!-- issuemd:expunged-to: 42 path="b.md" -->\n'));
  expect((await run(["show", file, "44a"])).stderr).toContain("moved to cold 1.md");
  expect((await run(["compact", file, "--closed-records", "--dry-run"])).stdout).toBe("(no changes)\n");
  expect(existsSync(join(dirname(file), "cold 1.md"))).toBe(false);
});

test.skipIf(!archiveWrites)("a chosen id or an unreadable record leaves the v2 records alone", async () => {
  const one = ledger(V2);
  const plan = await json("compact", one, "--closed-records", "--ids", "1", "--dry-run");
  expect(plan.exportRecords).toBeUndefined();
  const bad = ledger([...V2, '<!-- issuemd:expunged-to: 43-x path="c.md" -->']);
  expect((await json("compact", bad, "--closed-records", "--dry-run")).exportRecords).toBeUndefined();
});

test.skipIf(!archiveWrites)("an id with an old record that came back and moves again is read from the archive file", async () => {
  const text = canonical.replace("\n## 正文\n", "| 40 | 已修 | P2 | 又回来的一条 | 已验收 |\n\n## 正文\n");
  const file = ledger(V1, text);
  const preview = await json("expunge", file, "40", "--dry-run");
  expect((await run(["expunge", file, "40", "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  const shown = await json("show", file, "40");
  expect(shown).toMatchObject({ table: "expunged", archiveFile: "ledger.archive.md" });
});
