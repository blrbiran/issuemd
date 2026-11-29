import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-round30-small-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(content = template): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, `${content}\n`);
  return path;
}

// W250 used to claim prune only accepted verified v2/v3 archives, which
// contradicted the safe-legacy gate shipped in round 29 (dogfood #158).
test("W250 and close --keep-body point at prune without the v2/v3-only claim", async () => {
  const path = ledger();
  const body = join(dir, "body.txt");
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n\n1. A\n");
  expect((await run(["new", path, "--title", "w250", "--body-file", body])).code).toBe(0);
  const closed = await run(["close", path, "1", "--status", "已修", "--criteria", "ok", "--keep-body"]);
  expect(closed.code).toBe(0);
  expect(closed.stderr).not.toContain("verified v2/v3");
  const checked = (await run(["check", path])).stdout;
  expect(checked).toContain("W250");
  expect(checked).not.toContain("verified v2/v3");
});

test("--strict help lists every advisory code", async () => {
  const help = (await run(["--help"])).stdout;
  for (const code of ["W201", "W202", "W250", "W264", "W271", "W272"]) expect(help).toContain(code);
});

test("W203 names a hand edit outside the controlled block and sync --guide inside it", async () => {
  const outside = ledger(template.replace("## 怎么用\n", "## 怎么用\n\n约定：见 `## 复核记录` 一节。\n"));
  const out = (await run(["check", outside])).stdout;
  expect(out).toContain("W203");
  expect(out).toContain("outside the controlled guide block");
  expect(out).toContain("by hand");
  expect(out).not.toContain("run 'issuemd sync");

  const inside = ledger(template.replace("| 校验 | `issuemd check FILE` |", "| 复核 | 见 `## 复核记录` |"));
  const within = (await run(["check", inside])).stdout;
  expect(within).toContain("W203");
  expect(within).toContain("inside the controlled guide block");
  expect(within).toContain("--guide");
  expect(within).not.toContain("by hand");
});
