import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run, runForBin } from "../../src/cli.js";
import type { CliResult } from "../../src/cli-result.js";
import { __setTestHook } from "../../src/io.js";
import { round42Fixtures } from "../ledger-fixtures.js";

const { fixture } = round42Fixtures("run-context");

test.each([run, runForBin])("%p keeps the outer preview's operation token during a nested read", async (invoke) => {
  const outerPath = fixture();
  const nestedPath = fixture();
  const bytes = readFileSync(outerPath);
  const args = ["limits", outerPath, "--body-bytes", "40960", "--dry-run"];
  const reference = await invoke(args);
  expect(reference.code).toBe(0);
  expect(reference.stdout).toContain("body-bytes=40960");
  const tokenOf = (stderr: string) => /\(apply this reviewed operation: add --if-unchanged (\S+)\)/.exec(stderr)?.[1];
  expect(tokenOf(reference.stderr)).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);

  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let entered = false;
  let nested: Promise<CliResult> | undefined;
  __setTestHook((stage) => {
    if (stage !== "parse-ledger" || entered) return;
    entered = true;
    // The nested command runs in the same synchronous stack before returning its promise.
    nested = run(["check", nestedPath, "--json"]);
  });
  try {
    const actual = await invoke(args);
    expect((await nested)?.code).toBe(0);
    expect(actual.code).toBe(0);
    expect(actual.stdout).toBe(reference.stdout);
    expect(readFileSync(outerPath)).toEqual(bytes);
    expect(tokenOf(actual.stderr)).toBe(tokenOf(reference.stderr));
    expect(actual.stderr).toBe(reference.stderr);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});
