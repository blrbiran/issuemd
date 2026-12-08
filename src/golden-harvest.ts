/**
 * @internal Round 72 golden corpus: record the inputs of each in-process CLI
 * call while the test suite runs (`ISSUEMD_GOLDEN_HARVEST=DIR`), so
 * scripts/golden.mjs can replay it against a frozen build and a candidate.
 * Loaded only when that variable is set; reads files and appends one JSON
 * line per call to DIR/<pid>.jsonl. It never changes the call and never
 * throws: a call it cannot record faithfully is skipped, with the reason.
 */
import { appendFileSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ledgerIdentityDigest } from "./body-manifest.js";

const MAX_FILE = 2 * 1024 * 1024;
const KEPT_ENV = ["ISSUEMD_TEST_DATE", "ISSUEMD_ARCHIVE_INDEX", "ISSUEMD_METADATA", "ISSUEMD_TEST_PLATFORM"];
const UNREPLAYABLE_ENV = ["ISSUEMD_TEST_FAULT", "ISSUEMD_TEST_HOLD", "ISSUEMD_TEST_LOCK_AGE_MS", "ISSUEMD_TMP", "ISSUEMD_TEST_TRACE_IMPORTS"];

type Skip = { skip: string };

/** The `file:line` of every test-file frame, innermost first. */
function testFrames(stack: string | undefined): string[] {
  const frames: string[] = [];
  for (const match of (stack ?? "").matchAll(/([^\s()]+\.test\.ts):(\d+):\d+/g)) frames.push(`${match[1]}:${match[2]}`);
  return frames;
}

function captureDir(dir: string, named: Set<string>, files: Record<string, string>, dropped: string[]): Skip | undefined {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = lstatSync(path);
    // An index sidecar carries dev/ino/mtime: the replay runs without it (an
    // index never changes output), and the case says so, so its test is not
    // retired on it.
    if (name.endsWith(".idx")) {
      dropped.push(name);
      continue;
    }
    // Writer locks (`.<name>.issuemd-lock`, `.reclaim`) and any other hidden
    // file the call did not name are state the replay would not have.
    if (name.startsWith(".") && !named.has(path)) return { skip: "hidden-file" };
    if (!named.has(path) && !name.endsWith(".archive.md")) continue;
    if (info.isSymbolicLink()) return { skip: "symlink" };
    if (!info.isFile()) continue;
    if ((info.mode & 0o777) !== 0o644 && (info.mode & 0o777) !== 0o755) return { skip: "mode" };
    if (info.size > MAX_FILE) return { skip: "large" };
    files[path] = readFileSync(path).toString("base64");
  }
  return undefined;
}

function record(argv: string[], stack: string | undefined): object {
  for (const key of UNREPLAYABLE_ENV) if (process.env[key] != null && process.env[key] !== "") return { skip: `env:${key}` };
  if (argv.includes("-")) return { skip: "stdin" };
  const cwd = process.cwd();
  const named = new Set<string>();
  const dirs = new Set<string>();
  const identities: Record<string, string> = {};
  for (const token of argv) {
    if (token.startsWith("-") && !token.includes("/")) continue;
    const value = token.includes("=") && token.startsWith("--") ? token.slice(token.indexOf("=") + 1) : token;
    const path = resolve(cwd, value);
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink()) return { skip: "symlink" };
      if (info.isDirectory()) {
        dirs.add(path);
        continue;
      }
      named.add(path);
      dirs.add(dirname(path));
      identities[path] = ledgerIdentityDigest(path);
    } catch {
      // A path that does not exist yet (a --to target, a new ledger) still
      // needs its directory.
      if (value.includes("/") || /\.md$/.test(value)) {
        try {
          if (statSync(dirname(path)).isDirectory()) dirs.add(dirname(path));
        } catch {
          return { skip: "missing-parent" };
        }
      }
    }
  }
  const files: Record<string, string> = {};
  const dropped: string[] = [];
  for (const dir of dirs) {
    const skipped = captureDir(dir, named, files, dropped);
    if (skipped) return skipped;
  }
  const env: Record<string, string> = {};
  for (const key of KEPT_ENV) if (process.env[key] != null) env[key] = process.env[key]!;
  return { argv, cwd, dirs: [...dirs], files, identities, env, frames: testFrames(stack), ...(dropped.length ? { idxDropped: true } : {}) };
}

/** Append the call's record; any failure is recorded as a skip. */
export function harvest(argv: readonly string[], stack: string | undefined): void {
  const dir = process.env.ISSUEMD_GOLDEN_HARVEST;
  if (!dir) return;
  let entry: object;
  try {
    entry = record([...argv], stack);
  } catch (error) {
    entry = { skip: `error:${(error as Error).message.slice(0, 80)}` };
  }
  if ("skip" in entry) entry = { ...entry, argv, frames: testFrames(stack) };
  try {
    appendFileSync(join(dir, `${process.pid}.jsonl`), JSON.stringify(entry) + "\n");
  } catch {
    // The harvest is best effort; the test run must not notice it.
  }
}
