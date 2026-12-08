import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-review-fixes-");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

// 1. new --id self-reference must not index the pre-write ledger with a candidate line.
// Round 35 (#171): a body citing its own new id is accepted with --id, as it
// already was with default allocation; the long-body crash must stay fixed.

// 2. JSON receipts keep metadata on the keep-body and dry-run paths.
test("close --keep-body --json keeps dryRun, snapshot, report and plan", async () => {
  const path = fixture();
  const json = JSON.parse((await run(["close", path, "3", "--status", "已修", "--note", "review", "--keep-body", "--dry-run", "--json"])).stdout);
  expect(json.dryRun).toBe(true);
  expect(json.snapshot).toBe(JSON.parse((await run(["show", path, "3", "--json"])).stdout).snapshot);
  expect(json.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  expect(json.report).toContain("kept 6 body line(s)");
  expect(json.diff).toContain("+");
});

// 3. Pre-dispatch usage failures still carry the envelope.
test("a stray option and a bad snapshot on a write still emit JSON", async () => {
  const path = fixture();
  const stray = await run(["close", path, "2", "--json", "--title", "x", "--drop-body"]);
  expect(stray.code).toBe(2);
  expect(JSON.parse(stray.stdout)).toMatchObject({ ok: false, command: "close" });
  const bad = await run(["close", path, "2", "--json", "--if-unchanged", "zzz", "--drop-body"]);
  expect(bad.code).toBe(2);
  expect(JSON.parse(bad.stdout).ok).toBe(false);
});

// 4. Closed-note append ownership.

// 5. Two empty canonical blocks: refuse rather than guess the destination.

// 6. find must not claim complete coverage it did not have.

// 7. Archived preambles.

// Minor: wording for --no-criteria.
