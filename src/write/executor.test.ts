import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../cli.js";
import { ledgerIdentityDigest } from "../body-manifest.js";
import { __setTestHook } from "../io.js";
import type { CliResult } from "../cli-result.js";
import type { RunContext } from "../cli-preview.js";
import { executeWrite } from "./executor.js";
import { tempDir } from "../../tests/kit.js";

// Round 73 Task 7 (spec §6, §13 I8): status, priority and rename run through
// the write executor. Every result must equal the frozen round-73 base build's
// byte for byte (code, stdout, stderr, meta, resulting file).

const BASE = new URL("../../.superpowers/sdd/round73-base/build/src/cli.js", import.meta.url);
const hasBase = existsSync(BASE);
const root = tempDir("issuemd-write-executor-");
let seq = 0;

type Run = (argv: string[]) => Promise<CliResult>;
let baseRun: Run | undefined;
const loadBase = async (): Promise<Run> => baseRun ??= ((await import(BASE.href)) as { run: Run }).run;

const FIXTURES = ["canonical-clean.md", "crlf-bom.md"];
const fixture = (name: string) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));

function fresh(name: string) {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, fixture(name));
  return { dir, path };
}

/** Replace what differs between two temp copies: the directory and the ledger identity digest. */
function normalize(value: unknown, dir: string, path: string): unknown {
  const digest = ledgerIdentityDigest(path);
  return JSON.parse(JSON.stringify(value ?? null).split(dir).join("$DIR").split(digest).join("<ID>"));
}

const tokenOf = (stderr: string) => /add --if-unchanged (\S+)\)/.exec(stderr)?.[1];

/** Run the same session (preview, preview --json, token apply, plain apply --json) against both builds. */
async function sameAsBase(fixtureName: string, argv: (path: string) => string[]) {
  const base = await loadBase();
  const session = async (runner: Run) => {
    const a = fresh(fixtureName);
    const b = fresh(fixtureName);
    const out: unknown[] = [];
    const dry = await runner([...argv(a.path), "--dry-run"]);
    out.push(normalize(dry, a.dir, a.path));
    out.push(normalize(await runner([...argv(a.path), "--dry-run", "--json"]), a.dir, a.path));
    const token = tokenOf(dry.stderr);
    if (token) {
      out.push(normalize(await runner([...argv(a.path), "--if-unchanged", token]), a.dir, a.path));
      out.push(readFileSync(a.path, "utf8"));
    }
    out.push(normalize(await runner([...argv(b.path), "--json"]), b.dir, b.path));
    out.push(readFileSync(b.path, "utf8"));
    out.push(normalize(await runner([...argv(b.path)]), b.dir, b.path));
    return out;
  };
  const expected = await session(base);
  const actual = await session(run);
  expect(actual).toEqual(expected);
}

const CASES: [string, (path: string) => string[]][] = [
  ["status single", (path) => ["status", path, "2", "观察"]],
  ["status batch with one already at the value", (path) => ["status", path, "2", "4", "观察"]],
  ["status batch with a refused id", (path) => ["status", path, "2", "1", "观察"]],
  ["status batch with a missing id", (path) => ["status", path, "2", "99", "观察"]],
  ["status closed-category refusal", (path) => ["status", path, "2", "已修"]],
  ["status same value", (path) => ["status", path, "2", "未决"]],
  ["priority single", (path) => ["priority", path, "3", "P1"]],
  ["priority batch clearing", (path) => ["priority", path, "2", "4", ""]],
  ["priority batch with one already at the value", (path) => ["priority", path, "2", "3", "P2"]],
  ["rename", (path) => ["rename", path, "2", "侧栏宽度可调"]],
  ["rename with a pipe", (path) => ["rename", path, "2", "侧栏 | 宽度"]],
  ["rename to the same title", (path) => ["rename", path, "3", "导出 CSV 丢空行"]],
  ["rename onto an open twin", (path) => ["rename", path, "2", "导出 CSV 丢空行"]],
  ["rename a closed row", (path) => ["rename", path, "1", "登录页不再闪烁"]],
  ["rename a missing id", (path) => ["rename", path, "99", "无"]],
];

for (const name of FIXTURES) {
  for (const [label, argv] of CASES) {
    test.skipIf(!hasBase)(`${label} (${name}) matches the round-73 base build`, async () => {
      await sameAsBase(name, argv);
    });
  }
}

test("a ledger changed between read and write is refused with the no-frame wording", async () => {
  const { path } = fresh("canonical-clean.md");
  let changed = false;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "parse-ledger" && !changed) {
      changed = true;
      writeFileSync(path, readFileSync(path, "utf8") + "\n");
    }
  });
  try {
    const result = await run(["status", path, "2", "观察"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`issuemd: E130 '${path}' changed after it was read; re-read and retry\n`);
    expect(result.meta?.retry?.reason).toBe("ledger-changed");
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
  expect(readFileSync(path, "utf8")).toBe(fixture("canonical-clean.md").toString("utf8") + "\n");
});

test("the executor returns a planner's early result and refusal untouched, and calls finish on the commit", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const done = { code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: true, snapshot: "x", warnings: [] } };
  expect(executeWrite(context, path, true, { guard: { kind: "none" } }, () => ({ done }), undefined)).toBe(done);
  const refusal = { code: 2, stdout: "", stderr: "no\n" };
  expect(executeWrite(context, path, true, { guard: { kind: "none" } }, () => refusal, undefined)).toBe(refusal);
  const seen: string[] = [];
  const result = executeWrite(context, path, true, { guard: { kind: "none" } }, (snap) => {
    seen.push(snap.file);
    return {
      change: { edits: [] },
      gate: { receipt: "nothing" },
      finish: (committed) => ({ ...committed, stderr: committed.stderr + "finished\n" }),
    };
  }, undefined);
  expect(seen).toEqual([path]);
  expect(result.stdout).toBe("(no changes)\n");
  expect(result.stderr.endsWith("finished\n")).toBe(true);
  expect(readFileSync(path)).toEqual(fixture("canonical-clean.md"));
});
