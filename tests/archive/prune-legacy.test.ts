import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, printedToken } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("issuemd-prune-legacy-");
let n = 0;
function fixture(content: string): string {
  const p = join(dir, `${++n}.md`);
  writeFileSync(p, content);
  return p;
}
async function closeKeepBody(ledger: string, id: string, text: string): Promise<void> {
  expect((await run(["body", ledger, id, "--body-file", fixture(text)])).code).toBe(0);
  expect((await run(["close", ledger, id, "--criteria-from-body", "--keep-body"])).code).toBe(0);
}
// Convert the v3 archive for `id` (written by close --keep-body) into a legacy
// block: drop the version/count/start markers and the end marker, keep payload.
function toLegacy(ledger: string, id: string): string {
  const source = readFileSync(ledger, "utf8");
  const archive = source.match(new RegExp(`^### #${id} .*（已关闭，正文保留）[\\s\\S]*?^<!-- issuemd:kept-body:end -->$`, "m"))![0];
  const lines = archive.split("\n");
  const count = Number(/lines:(\d+)/.exec(lines[3])![1]);
  return fixture(source.replace(archive, [lines[0], ...lines.slice(4, 4 + count)].join("\n")));
}
async function confirmPrune(ledger: string, id: string) {
  const preview = await run(["prune", ledger, id, "--dry-run"]);
  const snapshot = preview.code === 0 ? printedToken(preview.stderr) : undefined;
  return { preview, applied: snapshot ? await run(["prune", ledger, id, "--confirm", "--if-unchanged", snapshot]) : preview };
}

test("prune deletes a safe legacy archive and leaves other payloads intact", async () => {
  const base = fixture(canonical);
  await closeKeepBody(base, "2", "**现象**：legacy evidence\n\n**验收判据**：works\n");
  await closeKeepBody(base, "3", "**现象**：v3 evidence\n\n**验收判据**：ok\n");
  const ledger = toLegacy(base, "2");
  const before = readFileSync(ledger, "utf8");
  expect(before).toContain("legacy evidence");
  expect(before).toContain("v3 evidence");

  const { applied } = await confirmPrune(ledger, "2");
  expect(applied.code).toBe(0);
  const after = readFileSync(ledger, "utf8");
  expect(after).not.toContain("legacy evidence");
  expect(after).toContain("v3 evidence");
  expect((await run(["check", ledger])).code).toBe(0);
});

test.skipIf(!archiveWrites)("prune --to-archive preserves the reopened body of a provable legacy archive", async () => {
  const base = fixture(canonical);
  await closeKeepBody(base, "2", "**现象**：legacy evidence\n\n**验收判据**：works\n");
  const ledger = toLegacy(base, "2");
  const source = readFileSync(ledger, "utf8");
  const direct = fixture(source);
  const args = ["prune", ledger, "2", "--to-archive"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(ledger, "utf8")).toBe(source);
  const moved = await run([...args, "--confirm", "--if-unchanged", printedToken(preview.stderr)]);
  expect(moved.code, moved.stderr).toBe(0);
  expect(readFileSync(ledger, "utf8")).not.toContain("legacy evidence");
  expect((await run(["check", ledger, "--strict"])).code).toBe(0);
  expect((await run(["reopen", ledger, "2"])).code).toBe(0);
  expect((await run(["reopen", direct, "2"])).code).toBe(0);
  const movedBody = (await run(["show", ledger, "2", "--body-only"])).stdout;
  expect(movedBody).toContain("legacy evidence");
  expect(movedBody).toBe((await run(["show", direct, "2", "--body-only"])).stdout);
});

