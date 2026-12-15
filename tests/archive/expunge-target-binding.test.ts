import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { lockPath } from "../../src/lock.js";
import { expungeOperationDestination, resolveExpungeDestination } from "../../src/expunge-destination.js";
import { operationDigest } from "../../src/preview-operation.js";
import { canonical, tempDir } from "../kit.js";

// Round 74 Task 9c (owner decision 2026-12-09): `expunge --to TARGET`'s
// preview token binds the target as the preview saw it — absent, or this file
// (its identity and its bytes). A target deleted, replaced, edited or created
// between the preview and the apply refuses the apply as a stale preview
// (exit 4, E132), with nothing written. The frozen build re-created a deleted
// target (src/write/executor.test.ts keeps that as an intentional difference).

const root = tempDir("issuemd-round74-expunge-target-");
let sequence = 0;
function ledger(): { file: string; target: string } {
  const dir = join(root, String(++sequence));
  mkdirSync(dir);
  const file = join(dir, "issues.md");
  writeFileSync(file, canonical);
  return { file, target: join(dir, "closed.md") };
}
const expungeArgs = (file: string, target: string, ...ids: string[]) => ["expunge", file, ...ids, "--to", target];
const tokenOf = (stderr: string) => /add --if-unchanged (\S+)\)/.exec(stderr)?.[1];
async function preview(file: string, target: string, id: string): Promise<string> {
  const dry = await run([...expungeArgs(file, target, id), "--dry-run"]);
  expect(dry.code).toBe(0);
  const token = tokenOf(dry.stderr);
  expect(token).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  return token!;
}
async function applied(file: string, target: string, id: string) {
  const token = await preview(file, target, id);
  const result = await run([...expungeArgs(file, target, id), "--if-unchanged", token]);
  expect(result.code).toBe(0);
}
const fileOrNull = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : null;

/** Apply `token` after `between` changed the target; the apply must refuse with exit 4 and write nothing. */
async function refusedAfter(file: string, target: string, token: string) {
  const before = { ledger: readFileSync(file, "utf8"), target: fileOrNull(target) };
  const result = await run([...expungeArgs(file, target, "5"), "--if-unchanged", token]);
  expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 4, stdout: "" });
  expect(result.stderr).toContain("E132 operation or target changed since the preview; re-run --dry-run");
  expect(result.meta?.retry?.reason).toBe("plan-changed");
  expect({ ledger: readFileSync(file, "utf8"), target: fileOrNull(target), lock: existsSync(lockPath(file)) }).toEqual({ ...before, lock: false });
  const json = await run([...expungeArgs(file, target, "5"), "--if-unchanged", token, "--json"]);
  expect(json.code).toBe(4);
  expect(JSON.parse(json.stdout)).toMatchObject({ ok: false, code: 4, reason: "plan-changed" });
}

test("a target deleted after the preview refuses the apply (exit 4), and nothing is re-created", async () => {
  const { file, target } = ledger();
  await applied(file, target, "1");
  const token = await preview(file, target, "5");
  rmSync(target);
  await refusedAfter(file, target, token);
  expect(existsSync(target)).toBe(false);
});

test("a target created after a preview that found none refuses the apply (exit 4)", async () => {
  const { file, target } = ledger();
  const token = await preview(file, target, "5");
  writeFileSync(target, "# notes\n");
  await refusedAfter(file, target, token);
});

test("a target created after the preview with the very bytes the apply would write still refuses", async () => {
  const { file, target } = ledger();
  const other = ledger();
  await applied(other.file, other.target, "5");
  const token = await preview(file, target, "5");
  writeFileSync(target, readFileSync(other.target));
  await refusedAfter(file, target, token);
});

test("a target replaced by a new file with the same bytes refuses the apply (identity)", async () => {
  const { file, target } = ledger();
  await applied(file, target, "1");
  const token = await preview(file, target, "5");
  const bytes = readFileSync(target);
  const swap = join(dirname(target), "swap.md");
  writeFileSync(swap, bytes);
  renameSync(swap, target);
  await refusedAfter(file, target, token);
});

test("a target edited in place after the preview refuses the apply (content)", async () => {
  const { file, target } = ledger();
  await applied(file, target, "1");
  const token = await preview(file, target, "5");
  writeFileSync(target, readFileSync(target, "utf8") + "\nmore notes\n", { flag: "r+" });
  await refusedAfter(file, target, token);
});

test("an unchanged target applies as before: created when absent, appended when present", async () => {
  const { file, target } = ledger();
  await applied(file, target, "1");
  expect(fileOrNull(target)).toContain("| 1 |");
  await applied(file, target, "5");
  expect(fileOrNull(target)).toContain("| 5 |");
  expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:expunged: 1,5 -->");
});

test("a target edited while the preview plans is named as such, not as a different destination", async () => {
  const { file, target } = ledger();
  await applied(file, target, "1");
  let fired = false;
  __setTestHook((stage) => {
    if (stage !== "parse-ledger" || fired) return;
    fired = true;
    writeFileSync(target, `${readFileSync(target, "utf8")}edited mid-run\n`);
  });
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let result;
  try {
    result = await run([...expungeArgs(file, target, "5"), "--dry-run"]);
  } finally {
    __setTestHook(undefined);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
  expect(fired).toBe(true);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("expunge: --to target changed while planning; re-run --dry-run\n");
  expect(result.stderr).not.toContain("different destination");
});

test("a pre-suffix numeric token cannot rewrite a newly recognized mixed destination", async () => {
  const { file, target } = ledger();
  const text = canonical.replace("## 怎么用", '<!-- issuemd:expunged-to: 1,5b path="closed.md" -->\n\n## 怎么用');
  writeFileSync(file, text);
  const token = await preview(file, target, "5");
  const destination = resolveExpungeDestination(target);
  if ("refusal" in destination) throw new Error(destination.refusal);
  const to = expungeOperationDestination(destination.path, destination.dirStat, "absent");
  const legacy = token.slice(0, -16) + operationDigest("expunge", ["5"], { to });
  await refusedAfter(file, target, legacy);
  expect((await run([...expungeArgs(file, target, "5"), "--if-unchanged", token])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain('<!-- issuemd:expunged-to: 1,5b path="closed.md" -->');
  expect(readFileSync(file, "utf8")).toMatch(/<!-- issuemd:expunged-to:v2 owner="issues\.md" path="closed\.md" count=1 proofs="5:[a-f0-9]{64}" -->/u);
});
