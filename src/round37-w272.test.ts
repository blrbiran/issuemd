import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 #193/#115: W272 names the blocks that make the volume (id, lines,
// bytes; top 5 plus a count of the rest) and the move-out command, and the
// check summary counts it under `artifacts`.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round37-w272-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
const fixture = (content: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, content);
  return path;
};
async function archive(ledger: string, id: string, lines: number) {
  const filler = Array.from({ length: lines }, (_, i) => `证据行 ${i}`).join("\n");
  const body = fixture(`**现象**：big\n\n${filler}\n\n**验收判据**：works\n`);
  expect((await run(["body", ledger, id, "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, id, "--keep-body"])).code).toBe(0);
}

test("W272 lists the largest archived blocks with lines and bytes, and names --to-archive", async () => {
  const f = fixture(canonical);
  for (let i = 0; i < 4; i++) expect((await run(["new", f, "--title", `extra ${i}`])).code).toBe(0);
  const sizes: Record<string, number> = { "2": 300, "3": 50, "4": 120, "21": 10, "22": 200, "23": 30 };
  for (const [id, lines] of Object.entries(sizes)) await archive(f, id, lines);
  const report = JSON.parse((await run(["check", f, "--json"])).stdout);
  const w272 = report.warnings.find((warning: { code: string }) => warning.code === "W272");
  expect(w272).toBeDefined();
  const message: string = w272.message;
  expect(message).toMatch(/#2 \(\d+ lines, \d+ bytes\), #22 \(\d+ lines, \d+ bytes\), #4 /);
  expect(message).toContain("and 1 more");
  expect(message).not.toContain("#21 (");
  expect(message).toContain("issuemd prune FILE ID --to-archive");
  const text = (await run(["check", f])).stdout;
  expect(text).toMatch(/artifacts [1-9]/);
  expect(text).not.toMatch(/other \d/);
});
