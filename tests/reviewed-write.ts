import { expect } from "bun:test";
import { run } from "../src/cli.js";
import type { CliResult } from "../src/cli-result.js";

/** Simulate a caller reviewing and then applying the exact same command. */
export async function applyReviewed(args: string[]): Promise<CliResult> {
  const preview = await run([...args.filter((arg) => arg !== "--json"), "--dry-run", "--json"]);
  expect(preview.code, preview.stderr || preview.stdout).toBe(0);
  const { ifUnchanged } = JSON.parse(preview.stdout) as { ifUnchanged: string };
  expect(ifUnchanged).toMatch(/^[a-f0-9]{16}-[a-f0-9]{48}/);
  return run([...args, "--if-unchanged", ifUnchanged]);
}
