import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-archive-volume-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
function fixture(content: string): string {
  const p = join(dir, `${++n}.md`);
  writeFileSync(p, content);
  return p;
}
async function codes(file: string): Promise<string[]> {
  return JSON.parse((await run(["check", file, "--json"])).stdout).warnings.map((w: { code: string }) => w.code);
}
async function archive(ledger: string, id: string, lines: number): Promise<void> {
  const filler = Array.from({ length: lines }, (_, i) => `证据行 ${i}`).join("\n");
  const body = fixture(`**现象**：big\n\n${filler}\n\n**验收判据**：works\n`);
  expect((await run(["body", ledger, id, "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, id, "--keep-body"])).code).toBe(0);
}

test("W272 fires when an archive holds >= 500 lines", async () => {
  const f = fixture(canonical);
  await archive(f, "2", 520);
  expect(await codes(f)).toContain("W272");
});

test("W272 stays off for a small archive in a big enough file (both arms below threshold)", async () => {
  const f = fixture(canonical);
  // 499-line archive; pad the open body so total lines > 2495 keeps the 20% arm quiet
  await archive(f, "2", 400);
  const filler = Array.from({ length: 3000 }, (_, i) => `正文行 ${i}`).join("\n");
  const big = fixture(`**现象**：big open body\n\n${filler}\n\n**验收判据**：works\n`);
  expect((await run(["body", f, "4", "--body-file", big])).code).toBe(0);
  expect(await codes(f)).not.toContain("W272");
});

test("W272 does not fire on a ledger with no archives", async () => {
  const f = fixture(canonical);
  expect(await codes(f)).not.toContain("W272");
});

test("W272 is advisory: check --strict still exits 0", async () => {
  const f = fixture(canonical);
  await archive(f, "2", 520);
  const strict = await run(["check", f, "--strict"]);
  expect(strict.code).toBe(0);
});