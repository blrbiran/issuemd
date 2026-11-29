import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-prune-legacy-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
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
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(preview.stderr)?.[1];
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

test("prune refuses a legacy payload that embeds another kept-body marker", async () => {
  const base = fixture(canonical);
  await closeKeepBody(base, "2", "**现象**：legacy\n<!-- issuemd:kept-body:start -->\n\nmore\n\n**验收判据**：x\n");
  const ledger = toLegacy(base, "2");
  const before = readFileSync(ledger, "utf8");
  const preview = await run(["prune", ledger, "2", "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr).toContain("kept-body");
  expect(readFileSync(ledger, "utf8")).toBe(before);
});

test("prune refuses a legacy boundary that swallows a hidden successor heading", async () => {
  const base = fixture(canonical);
  await closeKeepBody(base, "2", "**现象**：target evidence\n\n**验收判据**：works\n");
  await closeKeepBody(base, "3", "**现象**：hidden evidence\n\n**验收判据**：ok\n");
  // Open an unclosed fence at the start of #2's legacy payload: #3's H3+envelope
  // become hidden, #2's framingEnd runs to the appendix end, and the markerless
  // hidden successor is not a hiddenArchives entry — only the heading scan catches it.
  const legacy = readFileSync(toLegacy(base, "2"), "utf8");
  const ledger = fixture(legacy.replace(
    /(### #2 [^\n]*\n)\n/,
    "$1\n```\n",
  ));
  const preview = await run(["prune", ledger, "2", "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr.toLowerCase()).toContain("hidden");
});

test("a legacy archive with its own visible end marker is not refused by it", async () => {
  const base = fixture(canonical);
  await closeKeepBody(base, "2", "**现象**：has end marker\n\n**验收判据**：works\n");
  // Drop version/count/start markers (→ markerless prefix) but keep the end
  // marker. range.end = endMarker-1, so the payload scan never sees it.
  const source = readFileSync(base, "utf8");
  const ledger = fixture(source.replace(
    /<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:start -->\n<!-- issuemd:kept-body:lines:\d+ -->\n/,
    "",
  ));
  const preview = await run(["prune", ledger, "2", "--dry-run"]);
  expect(preview.code).toBe(0);
});