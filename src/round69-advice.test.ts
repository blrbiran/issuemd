import { expect, test } from "bun:test";
import { chmodSync, linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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
  let checks = 0, candidates = 0;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "check-parsed-ledger") checks++;
    if (stage === "plan-evidence-candidate") candidates++;
  });
  try {
    __resetTestParseCounts();
    const result = await run(["check", path]);
    return { result, checks, candidates, parses: __testParseCounts().parseLedger };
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

// Review of the round-69 implementation: the probe order is pinned for each
// refusal that depends on the pointer set, not only for pointer-independent
// ones (hard link, foreign archive).
const stampLine = (seq: number, date: string) => `**复测记录（${date}）** <!-- issuemd:seq ${seq} 2026-12-05 -->`;
/** #2: a small first round, the large movable round, a recent one; #3: two small rounds. */
const pointed = canonical
  .replace("\n### Issue 3:", `${stampLine(1, "2026-10-01")}\n一轮。\n\n${stampLine(2, "2026-11-01")}\n${oldRound}\n\n${stampLine(3, "2026-11-02")}\nRecent record.\n\n### Issue 3:`)
  .replace("\n### Issue 4:", `${stampLine(1, "2026-10-01")}\n三号一轮。\n\n${stampLine(2, "2026-11-02")}\n三号二轮。\n\n### Issue 4:`);

/** Move older rounds of `id` out (preview, then apply), leaving pointers behind. */
async function moveOut(path: string, id: string, keep: string) {
  const args = ["body", path, id, "--to-archive", "--keep-latest", keep];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  expect(preview.ok).toBe(true);
  expect(JSON.parse((await run([...args, "--if-unchanged", preview.ifUnchanged, "--json"])).stdout).ok).toBe(true);
}

async function pointedLedger(name: string, ids: string[]) {
  const path = join(dir, `${name}.md`);
  writeFileSync(path, pointed);
  if (ids.includes("2")) await moveOut(path, "2", "2");
  if (ids.includes("3")) await moveOut(path, "3", "1");
  return { path, archive: join(dir, `${name}.archive.md`) };
}

test("with a pointer of the same id, the advice still moves when the archive holds it", async () => {
  if (process.platform === "win32") return;
  const { path } = await pointedLedger("same-id", ["2"]);
  const { result, checks } = await checked(path);
  expect(result.stdout).toContain("move older rounds out with: issuemd body");
  expect(checks).toBe(2);
});

test("an archive missing under a same-id pointer is refused by the second probe", async () => {
  if (process.platform === "win32") return;
  const { path, archive } = await pointedLedger("same-id-missing", ["2"]);
  unlinkSync(archive);
  const { result } = await checked(path);
  expect(result.stdout).toContain("save the original evidence, then review a trimmed copy");
  expect(result.stdout).not.toContain("move older rounds out");
});

test("a frame another id points to is missing: the first probe refuses before any candidate", async () => {
  if (process.platform === "win32") return;
  const { path, archive } = await pointedLedger("other-id-dangling", ["3"]);
  // The archive keeps its header but loses #3's frame: #3's pointer dangles (W278).
  writeFileSync(archive, readFileSync(archive, "utf8").split("\n").slice(0, 2).join("\n") + "\n");
  const { result, checks, candidates, parses } = await checked(path);
  expect(result.stdout).toContain("save the original evidence, then review a trimmed copy");
  // No candidate is planned at all: the first probe refuses before it.
  expect({ checks, parses, candidates }).toEqual({ checks: 1, parses: 1, candidates: 0 });
});

test("an unreadable archive gives the trimmed advice", async () => {
  if (process.platform === "win32" || process.getuid?.() === 0) return; // root reads mode 000
  const { path, archive } = await pointedLedger("unreadable", ["3"]);
  chmodSync(archive, 0);
  try {
    const { result, checks } = await checked(path);
    expect(result.stdout).toContain("save the original evidence, then review a trimmed copy");
    expect(checks).toBe(1);
  } finally {
    chmodSync(archive, 0o644);
  }
});
