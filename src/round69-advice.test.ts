import { expect, test } from "bun:test";
import { linkSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { __resetTestParseCounts, __setTestHook, __testParseCounts } from "./io.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 69 (S69-1): W201 advice asks the archive first. When archive writes
// are blocked the advice is the trimmed copy, and reaching that answer no
// longer costs a candidate parse or a whole-candidate check.
const dir = tempDir("issuemd-r69-advice-");
const oldRound = Array.from({ length: 1600 }, (_, i) => `old item ${i} ${"x".repeat(92)}`).join("\n");
const ledger = canonical.replace("\n### Issue 3:",
  `**复测记录（2026-11-01）** <!-- issuemd:seq 1 2026-12-05 -->\n${oldRound}\n\n` +
  "**复测记录（2026-11-02）** <!-- issuemd:seq 2 2026-12-05 -->\nRecent record.\n\n### Issue 3:");

async function checked(path: string) {
  let checks = 0;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "check-parsed-ledger") checks++; });
  try {
    __resetTestParseCounts();
    const result = await run(["check", path]);
    return { result, checks, parses: __testParseCounts().parseLedger };
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
}

test("a movable body gets the move advice after one candidate check", async () => {
  if (process.platform === "win32") return; // Archive writes are unsupported there.
  const path = join(dir, "open.md");
  writeFileSync(path, ledger);
  const { result, checks } = await checked(path);
  expect(result.stdout).toContain("move older rounds out with: issuemd body");
  expect(checks).toBe(2);
});

test("a blocked archive gives the trimmed advice without building a candidate check", async () => {
  if (process.platform === "win32") return;
  const path = join(dir, "blocked.md");
  writeFileSync(path, ledger);
  // A second hard link blocks archive writes (one lock would not cover both names).
  linkSync(path, join(dir, "blocked-alias.md"));
  const { result, checks, parses } = await checked(path);
  expect(result.stdout).toContain("save the original evidence, then review a trimmed copy");
  expect(result.stdout).not.toContain("move older rounds out");
  expect({ checks, parses }).toEqual({ checks: 1, parses: 1 });
  expect(readFileSync(path, "utf8")).toBe(ledger);
});
