// Round 74 (spec §4.1, §10 I1–I3, I7, M1): the package's public API is a
// small façade over the CLI's `--json` contract.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run as cliRun } from "./cli.js";
import { query, run, VERSION } from "./index.js";
import { makeFixture, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-api-");
const fixtureText = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const clean = makeFixture(dir, "clean.md", fixtureText("canonical-clean.md"));
const failing = makeFixture(dir, "cafe.md", fixtureText("cafe-shaped.md"));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

test("--version prints the package.json version, and VERSION is the same string", async () => {
  const result = await run(["--version"]);
  expect(result.code).toBe(0);
  expect(result.stdout.startsWith(`${pkg.version} (build: `)).toBe(true);
  expect(VERSION).toBe(pkg.version);
});

test("run returns exactly code, stdout and stderr", async () => {
  const result = await run(["list", clean]);
  expect(Object.keys(result).sort()).toEqual(["code", "stderr", "stdout"]);
  expect(result).toEqual({ code: 0, stdout: (await cliRun(["list", clean])).stdout, stderr: "" });
});

test("stdout ends with a newline exactly as the bin prints it", async () => {
  // `show --label` returns the cell without a newline; the bin adds one.
  const label = ["show", clean, "3", "--label", "现象"];
  const raw = await cliRun(label);
  expect(raw.stdout.endsWith("\n")).toBe(false);
  expect((await run(label)).stdout).toBe(raw.stdout + "\n");
  // A raw body (`--body-only`) is printed as it is; empty stdout stays empty.
  const body = ["show", clean, "3", "--body-only"];
  expect((await run(body)).stdout).toBe((await cliRun(body)).stdout);
  expect((await run(["status", clean, "2", "已修", "--dry-run"])).stdout).toBe("");
});

test("query list parses the --json document", async () => {
  const result = await query("list", clean);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.code).toBe(0);
  expect(result.data.table).toBe("open");
  expect(result.data.issues.map((issue) => issue.id)).toEqual(["2", "3", "4"]);
  const closed = await query("list", clean, { closed: true });
  expect(closed.ok && closed.data.table).toBe("closed");
  const filtered = await query("list", clean, { status: ["未决", "观察"] });
  expect(filtered.ok && filtered.data.issues.map((issue) => issue.id)).toEqual(["2", "4"]);
});

test("query check on a ledger with errors exits 3 but is a complete report", async () => {
  const result = await query("check", failing);
  expect(result.code).toBe(3);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.data.ok).toBe(false);
  expect(result.data.errors.length).toBeGreaterThan(0);
});

test("an empty list exits 1 and is still a document", async () => {
  const result = await query("list", clean, { status: "撤回" });
  // 撤回 is a closed status: the closed table by itself (round 40 #263).
  expect(result.ok).toBe(true);
  const none = await query("list", clean, { closed: true, priority: "P1" });
  expect(none.code).toBe(1);
  expect(none.ok && none.data.issues).toEqual([]);
});

test("query show on a missing id fails with the envelope and stderr", async () => {
  const result = await query("show", clean, { id: "999" });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.code).toBe(1);
  expect(result.stderr).toBe("issuemd show: no such issue: 999\n");
  expect(result.error).toMatchObject({ ok: false, command: "show", id: "999", error: "issuemd show: no such issue: 999" });
});

test("query show, counts and find", async () => {
  const shown = await query("show", clean, { id: "3" });
  expect(shown.ok && shown.data.summary).toBe("导出 CSV 丢空行");
  // `show` and `find` need their operand; the type says so.
  // @ts-expect-error -- no id
  expect((await query("show", clean)).ok).toBe(false);
  const counts = await query("counts", clean);
  expect(counts.ok && counts.data.counts.open).toBe(3);
  const found = await query("find", clean, { pattern: "CSV" });
  expect(found.ok && found.data.matches.map((match) => match.id)).toEqual(["3"]);
});

test("query passes a pattern or a path that starts with a dash as an operand", async () => {
  const dashed = makeFixture(dir, "-dash.md", fixtureText("canonical-clean.md").replace("导出 CSV 丢空行", "导出 -CSV 丢空行"));
  const found = await query("find", dashed, { pattern: "-CSV" });
  expect(found.ok).toBe(true);
  expect(found.ok && found.data.matches.length).toBeGreaterThan(0);
});

test("the façade never reads the host's stdin", async () => {
  const refusal = { code: 2, stdout: "", stderr: "issuemd: the library API does not read stdin; pass a file path instead of '-'\n" };
  expect(await run(["show", "-", "3"])).toEqual(refusal);
  expect(await run(["list", "--", "-"])).toEqual(refusal);
  expect(await run(["body", clean, "3", "--append", "--body-file", "-"])).toEqual(refusal);
  expect(await run(["new", clean, "--title", "t", "--body-file=-"])).toEqual(refusal);
  expect(await run(["close", clean, "3", "--note-file", "-"])).toEqual(refusal);
  expect(await run(["criteria", clean, "3", "--criteria-file", "-"])).toEqual(refusal);
  const queried = await query("list", "-");
  expect(queried).toEqual({ ok: false, code: 2, stderr: refusal.stderr });
  // A `-` that is not an input is passed on: a find pattern.
  expect((await query("find", clean, { pattern: "-" })).code).toBe(0);
});

test("ten concurrent queries each get their own result and leave process.exitCode alone", async () => {
  const before = process.exitCode;
  const calls = [
    () => query("list", clean), () => query("show", clean, { id: "2" }), () => query("show", clean, { id: "3" }),
    () => query("show", clean, { id: "4" }), () => query("counts", clean), () => query("check", clean),
    () => query("check", failing), () => query("find", clean, { pattern: "CSV" }), () => query("list", clean, { closed: true }),
    () => query("show", clean, { id: "999" }),
  ];
  const sequential = [];
  for (const call of calls) sequential.push(await call());
  const concurrent = await Promise.all(calls.map((call) => call()));
  expect(concurrent).toEqual(sequential);
  expect(process.exitCode).toBe(before);
});
