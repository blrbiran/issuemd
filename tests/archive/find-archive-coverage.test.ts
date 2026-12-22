import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir } from "../kit.js";

const root = tempDir("issuemd-find-coverage-");
const setup = async (mode: string) => {
  const dir = join(root, mode);
  mkdirSync(dir);
  const file = join(dir, "ledger.md");
  writeFileSync(file, canonical);
  if (mode !== "plain") expect((await run(["close", file, "2", "--status", "已修", "--criteria-from-body", "--note", "search coverage needle"])).code).toBe(0);
  return { file, archive: join(dir, "ledger.archive.md") };
};

const search = async (file: string, pattern: string, ...flags: string[]) => {
  const result = await run(["find", file, pattern, "--json", ...flags]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
};
const codes = (view: { diagnostics: { warnings: { code: string }[] } }) => view.diagnostics.warnings.map(({ code }) => code);

test("an ordinary ledger needs no companion", async () => {
  const { file } = await setup("plain");
  expect((await search(file, "needle")).scope).toMatchObject({ complete: true, archiveFrames: 0, archiveFileSkipped: false });
});

test.skipIf(!archiveWrites)("a missing claimed archive is incomplete even when searching exports", async () => {
  const { file } = await setup("missing");
  // Copy only the ledger, to a directory where there never was an archive.
  const dir = join(root, "missing-copy");
  mkdirSync(dir);
  const copy = join(dir, "ledger.md");
  writeFileSync(copy, readFileSync(file));
  for (const flags of [[], ["--include-expunged"]]) {
    const view = await search(copy, "search coverage needle", ...flags);
    expect(view.matches).toEqual([]);
    expect(view.scope).toMatchObject({ complete: false, archiveFrames: 0, archiveFileSkipped: true });
    expect(codes(view)).toContain("W278");
  }
  const text = await run(["find", copy, "search coverage needle"]);
  expect(text.stdout).toContain("skipped 1");
  expect(text.stderr).toMatch(/W278.*missing/);
  const piped = Bun.spawn([process.execPath, "run", "bin/issuemd.ts", "find", "-", "search coverage needle", "--json"], {
    stdin: Bun.file(copy), stdout: "pipe", stderr: "pipe",
  });
  const stdinView = JSON.parse(await new Response(piped.stdout).text());
  expect(await piped.exited).toBe(0);
  expect(stdinView.scope).toMatchObject({ complete: false, archiveFileSkipped: true });
  expect(stdinView.diagnostics.warnings.some(({ code, message }: { code: string; message: string }) => code === "W278" && message.includes("stdin"))).toBe(true);
});

for (const mode of ["missing member", "corrupt member", "missing record", "torn tail"] as const) {
  test.skipIf(!archiveWrites)(`${mode} reports partial archive coverage without dropping valid hits`, async () => {
    const { file, archive } = await setup(mode);
    const text = readFileSync(archive, "utf8");
    const headings = [...text.matchAll(/^### [^\n]+\n<!-- issuemd:archive:v1 kind=/gm)].map((match) => match.index!);
    expect(headings).toHaveLength(3);
    writeFileSync(archive,
      mode === "missing member" ? text.slice(0, headings[1]) + text.slice(headings[2]) :
      mode === "corrupt member" ? text.replace("search coverage needle", "edited without its frame") :
      mode === "missing record" ? text.slice(0, headings[2]) : text + "\n### unfinished frame\n");
    const pattern = "侧栏固定";
    const view = await search(file, pattern);
    expect(view.matches.some(({ where }: { where: string }) => where === "archive-file")).toBe(true);
    expect(view.scope).toMatchObject({ complete: false, archiveFrames: mode === "torn tail" ? 3 : 2, archiveFileSkipped: false });
    expect(codes(view)).toContain(mode === "torn tail" ? "W277" : "W278");
    if (mode === "corrupt member") expect(codes(view)).toContain("W277");
    const printed = await run(["find", file, pattern]);
    expect(printed.stdout).toContain("archive-file");
    expect(printed.stderr).toMatch(/search incomplete/i);
  });
}

test.skipIf(!archiveWrites)("an unusable companion keeps its manifest W277 diagnostics beside pointer gaps", async () => {
  const { file, archive } = await setup("foreign");
  const text = readFileSync(archive, "utf8");
  writeFileSync(archive, text.replace("ledger=ledger.md", "ledger=other.md") + "\n### unfinished frame\n");
  const check = JSON.parse((await run(["check", file, "--json"])).stdout);
  const selected = (warnings: { code: string; line?: number; message: string }[]) =>
    warnings.filter(({ code }) => code === "W277" || code === "W278").map(({ code, line, message }) => ({ code, line, message }));
  const expected = selected(check.diagnostics.warnings);
  expect(expected.filter(({ code }: { code: string }) => code === "W277").length).toBeGreaterThanOrEqual(2);
  const view = await search(file, "search coverage needle");
  expect(view.scope).toMatchObject({ complete: false, archiveFileSkipped: true });
  expect(selected(view.diagnostics.warnings)).toEqual(expected);
});

test.skipIf(!archiveWrites)("merge advice does not report a gap when both records were searched", async () => {
  const { file } = await setup("mixed");
  writeFileSync(file, readFileSync(file, "utf8") + "\n### 关闭复核记录 #2（2026-12-18）\n<!-- issuemd:close-note:v1 key=2.1 lines=1 -->\n~~~\nsearch coverage needle\n~~~\n<!-- issuemd:close-note:end -->\n");
  const check = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(codes(check)).toContain("W278");
  const view = await search(file, "search coverage needle");
  expect(view.matches.map(({ where }: { where: string }) => where)).toEqual(["close-note", "archive-file"]);
  expect(view.scope.complete).toBe(true);
});
