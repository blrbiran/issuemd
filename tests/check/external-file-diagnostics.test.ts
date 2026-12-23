/**
 * Round 27: one unavailable external file is one fact, reported once.
 * E134 is only for a damaged export record inside the ledger; export content
 * that cannot be proved is W291, a missing or unreadable companion is one W278.
 */
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { checkLedger } from "../../src/ledger-check.js";
import type { Diagnostic } from "../../src/ledger.js";
import { archiveWrites, canonical, tempDir, writerInDirs } from "../kit.js";
import { applyReviewed } from "../reviewed-write.js";

const fixture = writerInDirs(tempDir("issuemd-external-file-"), "x.md");
const rows = (ids: string[]) => ids.map((id) => `| ${id} | 已修 | P2 | closed ${id} | done ${id} |`).join("\n");
const withClosed = (ids: string[]) => canonical.replace("\n## 正文\n", `${rows(ids)}\n\n## 正文\n`);
const check = async (file: string, ...flags: string[]) => {
  const result = await run(["check", file, "--json", ...flags]);
  return { code: result.code, data: JSON.parse(result.stdout) };
};
const of = (data: { diagnostics: { warnings: (Diagnostic & { advisory?: boolean })[] } }, code: string) => data.diagnostics.warnings.filter((entry) => entry.code === code);

const exportedLedger = async (ids = ["21", "22", "23", "30a"]) => {
  const file = fixture(withClosed(ids));
  const target = join(dirname(file), "cold.md");
  expect((await applyReviewed(["expunge", file, ...ids, "--to", target])).code).toBe(0);
  expect((await check(file, "--strict")).code).toBe(0);
  return { file, target };
};

test("a missing export is one W291 with every id: plain check passes, strict fails", async () => {
  const { file, target } = await exportedLedger();
  rmSync(target);
  const { code, data } = await check(file);
  expect(code).toBe(0);
  expect(data.diagnostics.errors).toEqual([]);
  expect(of(data, "W291")).toEqual([{
    code: "W291", line: expect.any(Number), file: "cold.md", ids: ["21", "22", "23", "30a"], advisory: false,
    message: "expunged rows #21–23,30a were moved to 'cold.md', which is missing; restore it (for example from git)",
  }]);
  expect(data.expunged[0].proofs.map(({ state }: { state: string }) => state)).toEqual(["missing", "missing", "missing", "missing"]);
  const strict = await check(file, "--strict");
  expect(strict.code).toBe(3);
  expect(strict.data.strict).toEqual({ ok: false, failures: [{ code: "W291", line: expect.any(Number), file: "cold.md", ids: ["21", "22", "23", "30a"] }] });
  const text = await run(["check", file]);
  expect(text.stdout).toContain("warning W291 x1\n");
  expect(text.stdout.match(/cold\.md/gu)).toHaveLength(1);
});

test("different reasons in one export stay separate, and verified ids are not named", async () => {
  const { file, target } = await exportedLedger();
  const text = readFileSync(target, "utf8");
  writeFileSync(target, text.replace("closed 21", "edited 21").replace("closed 22", "edited 22").replace(/^\| 23 .*\n/mu, ""));
  const { code, data } = await check(file);
  expect(code).toBe(0);
  expect(of(data, "W291").map(({ ids }) => ids)).toEqual([["21", "22"], ["23"]]);
  expect(of(data, "W291")[0]!.message).toContain("digest does not match");
  expect(of(data, "W291")[1]!.message).toContain("recorded row is missing");
});

test("a renamed ledger is told to relocate while the export is there, and to restore it when it is not", async () => {
  const { file, target } = await exportedLedger();
  const renamed = join(dirname(file), "renamed.md");
  renameSync(file, renamed);
  const there = of((await check(renamed)).data, "W291");
  expect(there).toHaveLength(1);
  expect(there[0]!.message).toContain("recorded for ledger 'x.md'");
  expect(there[0]!.message).toContain("--relocate --to NEW.md --dry-run");
  // The advice is only given when it works: the content was verified under its recorded owner.
  const moved = await run(["expunge", renamed, "21", "22", "23", "30a", "--relocate", "--to", join(dirname(file), "new.md"), "--dry-run"]);
  expect(moved.code, moved.stderr).toBe(0);
  const whole = readFileSync(target, "utf8");
  writeFileSync(target, whole.replace("closed 21", "edited 21"));
  const damaged = of((await check(renamed)).data, "W291");
  expect(damaged.map(({ ids }) => ids)).toEqual([["21"], ["22", "23", "30a"]]);
  expect(damaged[0]!.message).toContain("digest does not match; restore the matching copy");
  rmSync(target);
  const gone = of((await check(renamed)).data, "W291");
  expect(gone).toHaveLength(1);
  expect(gone[0]!.message).toContain("which is missing; restore it");
});

test("a damaged export record in the ledger stays E134 and still blocks writes", async () => {
  const { file } = await exportedLedger();
  writeFileSync(file, readFileSync(file, "utf8").replace(/^<!-- issuemd:expunged-to:v2 .*\n/mu, ""));
  const { code, data } = await check(file);
  expect(code).toBe(3);
  expect(data.diagnostics.errors.every((entry: Diagnostic) => entry.code === "E134")).toBe(true);
  const write = await run(["priority", file, "2", "P0"]);
  expect(write.code).toBe(3);
  expect(write.stderr).toContain("E134");
});

test("an unavailable export never blocks or decorates a write", async () => {
  const { file, target } = await exportedLedger();
  rmSync(target);
  const write = await run(["priority", file, "2", "P0", "--json"]);
  expect(write.code).toBe(0);
  expect(JSON.parse(write.stdout).warnings).toEqual([]);
});

const archived = async () => {
  const file = fixture(canonical);
  for (const id of ["2", "3"]) {
    expect((await run(["close", file, id, "--status", "已修", "--criteria", "ok", "--note", `note ${id}`])).code).toBe(0);
  }
  return { file, archive: join(dirname(file), "x.archive.md") };
};

test.skipIf(!archiveWrites)("a missing companion is one W278 in JSON and text, in check and find", async () => {
  const { file, archive } = await archived();
  rmSync(archive);
  const { code, data } = await check(file);
  expect(code).toBe(0);
  const missing = of(data, "W278");
  expect(missing).toHaveLength(1);
  expect(missing[0]).toMatchObject({ file: "x.archive.md", ids: ["2", "3"] });
  expect(missing[0]!.message).toStartWith("2 archive pointer(s)/marker(s) (#2–3) lead into x.archive.md, which is missing; restore it");
  expect((await check(file, "--strict")).code).toBe(3);
  const text = await run(["check", file]);
  expect(text.stdout).toContain("warning W278 x1\n");
  const found = JSON.parse((await run(["find", file, "note", "--json"])).stdout);
  expect(found.diagnostics.warnings).toMatchObject([{ code: "W278", file: "x.archive.md", ids: ["2", "3"] }]);
  expect(found.scope).toMatchObject({ archiveFileSkipped: true, complete: false });
});

test.skipIf(!archiveWrites)("a companion that cannot be read as a whole is one W278 naming the reason", async () => {
  const { file, archive } = await archived();
  rmSync(archive);
  mkdirSync(archive);
  const missing = of((await check(file)).data, "W278");
  expect(missing).toHaveLength(1);
  expect(missing[0]).toMatchObject({ file: "x.archive.md", ids: ["2", "3"] });
});

test.skipIf(!archiveWrites)("a reason that starts with the file name does not repeat it", async () => {
  const { file, archive } = await archived();
  writeFileSync(archive, "not an archive\n");
  expect(of((await check(file)).data, "W278")[0]!.message)
    .toStartWith("2 archive pointer(s)/marker(s) (#2–3) lead into x.archive.md, which cannot be read: archive file header is missing");
});

test.skipIf(!archiveWrites)("a frame lost from a readable companion is still reported per issue", async () => {
  const { file, archive } = await archived();
  writeFileSync(archive, readFileSync(archive, "utf8").replaceAll("note 2", "nota 2").replaceAll("note 3", "nota 3"));
  const { data } = await check(file);
  expect(of(data, "W278").map(({ id }) => id)).toEqual(["2", "3"]);
});

test("a section marker has no issue id: it is counted, never listed", () => {
  const text = canonical.trimEnd() + "\n\n<!-- issuemd:archived kind=section key=s-0123456789ab sha256=0123456789abcdef -->\n";
  const report = checkLedger(text, "x.md", { archive: { name: "x.archive.md", missing: true } });
  const missing = report.warnings.filter(({ file }) => file === "x.archive.md");
  expect(missing).toHaveLength(1);
  expect(missing[0]!.message).toStartWith("1 archive pointer(s)/marker(s)");
  expect(missing[0]!.ids).toBeUndefined();
});

test("legacy ids in a shared export are grouped under their own record and stay advisory", async () => {
  const { file, target } = await exportedLedger(["21", "22"]);
  writeFileSync(file, readFileSync(file, "utf8")
    .replace(/^<!-- issuemd:expunged: .* -->$/mu, "<!-- issuemd:expunged: 21-24 -->\n<!-- issuemd:expunged-to: 23-24 path=\"cold.md\" -->"));
  rmSync(target);
  const { code, data } = await check(file);
  expect(code).toBe(0);
  expect(of(data, "W291").map(({ ids }) => ids)).toEqual([["21", "22"]]);
  expect(of(data, "W287").map(({ ids }) => ids)).toEqual([["23", "24"]]);
  const lines = readFileSync(file, "utf8").split("\n");
  expect(lines[of(data, "W287")[0]!.line - 1]).toContain("expunged-to: 23-24");
});

test("retirement slots join the missing companion's one diagnostic, on file and on stdin", async () => {
  const slot = `### 已退休小节 <!-- issuemd:section-retired:v1 key=s-95b408eabb3c sha256=${"0".repeat(64)} -->`;
  const text = canonical.trimEnd() + `\n\n${slot}\n`;
  const pointer = "<!-- issuemd:archived kind=body key=20 sha256=0123456789abcdef -->\n";
  const report = checkLedger(text.replace("\n### 已退休", `\n${pointer}\n### 已退休`), "x.md", { archive: { name: "x.archive.md", missing: true } });
  const w278 = report.warnings.filter(({ code }) => code === "W278");
  expect(w278).toHaveLength(1);
  expect(w278[0]!.message).toStartWith("2 archive pointer(s)/marker(s) (#20) lead into x.archive.md");
  // Adoption proves retired sections too; `sync --archive-lost` refuses them, so only that is not offered.
  expect(w278[0]!.message).toContain("restore it (for example from git)");
  if (archiveWrites) expect(w278[0]!.message).toContain("--adopt SOURCE --dry-run");
  expect(w278[0]!.message).not.toContain("--archive-lost");
  const stdin = checkLedger(text, "-");
  const unnamed = stdin.warnings.filter(({ code }) => code === "W278");
  expect(unnamed).toHaveLength(1);
  expect(unnamed[0]!.message).toBe("1 archive pointer(s)/marker(s) lead into the companion archive, which cannot be located from stdin");
  expect(unnamed[0]!.file).toBeUndefined();
});

const v1Records = (ranges: string[], path = "cold.md") => {
  const all = ranges.join(",");
  return `<!-- issuemd:expunged: ${all} -->\n${ranges.map((ids) => `<!-- issuemd:expunged-to: ${ids} path="${path}" -->\n`).join("")}${canonical}`;
};

test("legacy records that share one missing export are one W287", async () => {
  const file = fixture(v1Records(["31-32", "34-35", "37-38", "40-41", "43-44"]));
  const { code, data } = await check(file, "--strict");
  expect(code).toBe(0);
  expect(of(data, "W287")).toMatchObject([{ file: "cold.md", ids: ["31", "32", "34", "35", "37", "38", "40", "41", "43", "44"] }]);
  expect(data.expunged).toHaveLength(5);
});

test("a renamed ledger keeps the legacy owner advice for v1 ids in a shared export", async () => {
  const { file, target } = await exportedLedger(["21", "22"]);
  writeFileSync(file, readFileSync(file, "utf8")
    .replace(/^<!-- issuemd:expunged: .* -->$/mu, "<!-- issuemd:expunged: 21-23 -->\n<!-- issuemd:expunged-to: 23 path=\"cold.md\" -->"));
  const whole = readFileSync(target, "utf8");
  const row = whole.split("\n").find((line) => line.startsWith("| 22 |"))!;
  writeFileSync(target, whole.replace(row, `${row}\n${row.replaceAll("22", "23")}`));
  const renamed = join(dirname(file), "renamed.md");
  renameSync(file, renamed);
  const { data } = await check(renamed);
  expect(of(data, "W291").map(({ ids }) => ids)).toEqual([["21", "22"]]);
  const legacy = of(data, "W287");
  expect(legacy.map(({ ids }) => ids)).toEqual([["23"]]);
  expect(legacy[0]!.message).toContain("names ledger 'x.md', not 'renamed.md'; use the export for 'renamed.md', or check whether this ledger was copied or renamed");
});

test("records that name different owners for one export are never told to relocate", async () => {
  const { file } = await exportedLedger(["21", "22"]);
  const text = readFileSync(file, "utf8");
  const [record, proof] = text.match(/^<!-- issuemd:expunged-to:v2 .*proofs="21:[0-9a-f]+,(22:[0-9a-f]+)" -->$/mu)!;
  const first = record!.replace("count=2", "count=1").replace(`,${proof}`, "");
  const second = first.replace(/proofs=".*"/u, `proofs="${proof}"`).replace('owner="x.md"', 'owner="z.md"');
  writeFileSync(file, text.replace(record!, `${first}\n${second}`));
  const { data } = await check(file);
  expect(data.diagnostics.errors).toEqual([]);
  expect(of(data, "W291").map(({ ids }) => ids)).toEqual([["22"]]);
  expect(of(data, "W291")[0]!.message).not.toContain("--relocate");
});

test("stdin names the export and the issues it could not check", async () => {
  const { file } = await exportedLedger(["21", "22"]);
  const unchecked = checkLedger(readFileSync(file, "utf8"), "-").warnings.filter(({ code }) => code === "W291");
  expect(unchecked).toMatchObject([{ file: "cold.md", ids: ["21", "22"], message: expect.stringContaining("which was not checked: stdin has no ledger directory") }]);
});

test.skipIf(!archiveWrites)("text never cuts the missing companion off behind other W278 entries", async () => {
  const strays = ["kind=body key=2", "kind=body key=3", "kind=body key=4", "kind=section key=s-0123456789ab"].map((frame) => `<!-- issuemd:archived ${frame} sha256=0123456789abcdef -->\n`).join("");
  const file = fixture(`${canonical.trimEnd()}\n\n${strays}`);
  expect((await run(["check", file])).stdout).toContain("lead into x.archive.md, which is missing; restore it");
});
