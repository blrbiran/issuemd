/**
 * Round 27: one unavailable external file is one fact, reported once.
 * A missing or unreadable companion is one W278.
 */
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { checkLedger } from "../../src/ledger-check.js";
import type { Diagnostic } from "../../src/ledger.js";
import { archiveWrites, canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-external-file-"), "x.md");
const check = async (file: string, ...flags: string[]) => {
  const result = await run(["check", file, "--json", ...flags]);
  return { code: result.code, data: JSON.parse(result.stdout) };
};
const of = (data: { diagnostics: { warnings: (Diagnostic & { advisory?: boolean })[] } }, code: string) => data.diagnostics.warnings.filter((entry) => entry.code === code);

const archived = async () => {
  const file = fixture(canonical);
  for (const id of ["2", "3"]) {
    expect((await run(["close", file, id, "--status", "已修", "--criteria", "ok", "--note", `note ${id}`])).code).toBe(0);
  }
  return { file, archive: join(dirname(file), "x.archive.md") };
};

test.skipIf(!archiveWrites)("an absent companion is one W294 in JSON and text, in check and find", async () => {
  const { file, archive } = await archived();
  rmSync(archive);
  const { code, data } = await check(file);
  expect(code).toBe(0);
  const missing = of(data, "W294");
  expect(missing).toHaveLength(1);
  expect(missing[0]).toMatchObject({ file: "x.archive.md", ids: ["2", "3"] });
  expect(missing[0]!.message).toStartWith("2 archive pointer(s)/marker(s) (#2–3) lead into x.archive.md: 'x.archive.md' is not beside the ledger.");
  expect((await check(file, "--strict")).code).toBe(0);
  const text = await run(["check", file]);
  expect(text.stdout).toContain("warning W294 x1\n");
  const found = JSON.parse((await run(["find", file, "note", "--json"])).stdout);
  expect(found.diagnostics.warnings).toMatchObject([{ code: "W294", file: "x.archive.md", ids: ["2", "3"] }]);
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

test.skipIf(!archiveWrites)("text never cuts the missing companion off behind other W278 entries", async () => {
  const strays = ["kind=body key=2", "kind=body key=3", "kind=body key=4", "kind=section key=s-0123456789ab"].map((frame) => `<!-- issuemd:archived ${frame} sha256=0123456789abcdef -->\n`).join("");
  const file = fixture(`${canonical.trimEnd()}\n\n${strays}`);
  expect((await run(["check", file])).stdout).toContain("lead into x.archive.md: 'x.archive.md' is not beside the ledger.");
});
