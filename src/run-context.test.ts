/**
 * Round 53 (#286): one `run()` must not corrupt another's per-call state.
 *
 * `run()` is synchronous from parse to result, so a module-level record
 * normally never interleaves with another run. A synchronous re-entrant call
 * (here through the test hook, which fires at a parse stage) still does: the
 * nested run overwrites the outer run's argv, gate, input reads and preview
 * mode. The outer preview then renders the wrong `next` command and the
 * wrong S-I token even though its diff and the ledger are untouched.
 */

import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { __setTestHook } from "./io.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-run-context-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => { delete process.env.ISSUEMD_TEST_HOOKS; __setTestHook(undefined); });

const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
function fixture(): string {
  const path = join(dir, `ledger-${seq++}.md`);
  writeFileSync(path, canonical);
  return path;
}

test("a re-entrant run does not change the outer preview's next command or token", async () => {
  const outerPath = fixture();
  const nestedPath = fixture();
  // Same file, same flags: the only difference is the nested run in the hook.
  __setTestHook(undefined);
  const reference = await run(["limits", outerPath, "--body-bytes", "40960", "--dry-run"]);

  process.env.ISSUEMD_TEST_HOOKS = "1";
  let entered = false;
  __setTestHook((stage) => {
    if (stage !== "parse-ledger" || entered) return;
    entered = true;
    // Synchronous re-entry: `run` executes its whole body before returning
    // the promise. The nested call must leave the outer call's state alone.
    void run(["check", nestedPath, "--json"]);
  });
  const plain = await run(["limits", outerPath, "--body-bytes", "40960", "--dry-run"]);
  expect(entered).toBe(true);

  expect(plain.code).toBe(0);
  const nextOf = (stderr: string) => /^next: (.*)$/m.exec(stderr)?.[1];
  const tokenOf = (stderr: string) => /^snapshot: (\S+) \(apply/m.exec(stderr)?.[1];
  expect(nextOf(plain.stderr)).toBe(nextOf(reference.stderr));
  expect(tokenOf(plain.stderr)).toBe(tokenOf(reference.stderr));
  expect(plain.stderr).toContain(`next: issuemd limits ${outerPath} --body-bytes 40960 --if-unchanged`);
});