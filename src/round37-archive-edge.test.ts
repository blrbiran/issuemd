import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 A1 review: edge cases of reading a body from `<stem>.archive.md`.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-edge-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const closed = async (text = canonical, id = "2") => {
  const ledger = fresh(text);
  const result = await run(["close", ledger.path, id, "--criteria-from-body"]);
  expect(result.code).toBe(0);
  expect(readFileSync(ledger.path, "utf8")).toContain(`<!-- issuemd:archived kind=body key=${id} `);
  return ledger;
};
const PHENOMENON = "**现象**：侧栏固定 240px，无法拖拽。";

/** Turn the closed `| 2 |` row into `| 2, 30 |`: a multi-id row whose pointer names #2. */
const siblingRow = (path: string) =>
  writeFileSync(path, readFileSync(path, "utf8").replace("| 2 | 已修 | P1 |", "| 2, 30 | 已修 | P1 |"));

test("list --with-body: one problem note per pointer, also with --expand and multi-id rows", async () => {
  const { path, archive, dir } = await closed();
  siblingRow(path);
  writeFileSync(join(dir, "elsewhere.md"), readFileSync(archive));
  rmSync(archive);
  for (const extra of [[], ["--expand"]]) {
    const result = await run(["list", path, "--closed", "--json", "--with-body", ...extra]);
    expect(result.stderr.match(/#2's body was backed up/g)?.length).toBe(1);
  }
});

test("stdin ledger: the warning asks for a real path, never 'issuemd check -'", async () => {
  const { path } = await closed();
  const child = Bun.spawn(["bun", "run", "bin/issuemd.ts", "show", "-", "2"], { stdin: Bun.file(path), stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(code).toBe(0);
  expect(stderr).not.toContain("check '-'");
  expect(stderr).toContain("pass the ledger's path instead of '-'");
  expect(stdout).not.toContain("备份在 归档文件");
  expect(stdout).toContain("从 stdin 读取");
});
