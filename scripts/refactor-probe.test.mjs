import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const probe = join(root, "scripts/refactor-probe.mjs");
const fixtures = mkdtempSync(join(tmpdir(), "refactor-probe-test-"));
after(() => rmSync(fixtures, { recursive: true }));

// Standalone mock executables: no repository internals are imported.
function mockBuild(label, { stdout = "", stderr = "", code = 0 }) {
  const dir = join(fixtures, label);
  mkdirSync(join(dir, "bin"), { recursive: true });
  const body = [
    `process.stdout.write(${JSON.stringify(stdout)});`,
    `process.stderr.write(${JSON.stringify(stderr)});`,
    `process.exitCode = ${code};`,
    "",
  ].join("\n");
  writeFileSync(join(dir, "bin/issuemd.js"), body);
  return dir;
}

function runProbe(args, extraEnv = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ISSUEMD_PROBE_")));
  Object.assign(env, { ISSUEMD_PROBE_SCRATCH: fixtures }, extraEnv);
  return spawnSync(process.execPath, [probe, ...args], { cwd: root, env, encoding: "utf8", timeout: 120_000 });
}

function lines(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

test("e2e measures both streams from one real CLI process per build", () => {
  const stdout = "正文".repeat(40_000);
  const stderr = "诊断".repeat(20_000);
  const base = mockBuild("base", { stdout, stderr });
  const cand = mockBuild("cand", { stdout: "candidate stdout" });
  const result = runProbe([base, cand, "e2e"], { ISSUEMD_PROBE_CASE: "5k-check", ISSUEMD_PROBE_ROUNDS: "1" });
  const output = lines(result);
  assert.deepEqual(output.slice(0, -1).map(({ name }) => name), ["5k-check"]);
  const [arm] = output;
  assert.equal(arm.baseline.length, 1);
  assert.equal(arm.candidate.length, 1);
  for (const [measurement, stdoutBytes, stderrBytes] of [
    [arm.baseline[0], Buffer.byteLength(stdout), Buffer.byteLength(stderr)],
    [arm.candidate[0], Buffer.byteLength("candidate stdout"), 0],
  ]) {
    assert.equal(measurement.status, 0);
    assert.equal(measurement.stdoutBytes, stdoutBytes);
    assert.equal(measurement.stderrBytes, stderrBytes);
    assert.equal(typeof measurement.firstStdoutMs, "number");
    assert.ok(measurement.firstStdoutMs >= 0, String(measurement.firstStdoutMs));
    assert.ok(measurement.firstStdoutMs <= measurement.wallMs, `${measurement.firstStdoutMs} <= ${measurement.wallMs}`);
    assert.ok(measurement.wallMs > 0);
    // CPU/RSS come from the separate in-process bench probe, not the parent.
    assert.equal("cpuMs" in measurement, false);
    assert.equal("maxRssKiB" in measurement, false);
  }
  const summary = output.at(-1);
  assert.ok(typeof summary.scratch === "string" && summary.scratch.length > 0);
  assert.equal(summary.node, process.version);
  assert.equal(summary.platform, process.platform);
});

test("declarations detects a changed transitive file behind an identical package entry", () => {
  const builds = [mockBuild("decl-base", {}), mockBuild("decl-candidate", {})];
  for (const [i, dir] of builds.entries()) {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/index.d.ts"), 'export { type View } from "./view.js";\n');
    writeFileSync(join(dir, "src/view.d.ts"), 'export type View = import("./facts.js").Facts;\n');
    writeFileSync(join(dir, "src/facts.d.ts"), `export type Facts = ${i === 0 ? "string" : "number"};\n`);
  }
  assert.deepEqual(lines(runProbe([builds[0], builds[0], "declarations"])), [{ declarations: 3 }]);
  const changed = runProbe([...builds, "declarations"]);
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /declaration changed: src\/facts\.d\.ts/);
});

test("existing script rejects an unknown mode", () => {
  const base = mockBuild("base-mode", { stdout: "x" });
  const cand = mockBuild("cand-mode", { stdout: "x" });
  const result = runProbe([base, cand, "e2e-typo"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /parity\|bench/);
});

test("e2e refuses a failed spawned CLI", () => {
  const base = mockBuild("base-fail", { stdout: "x" });
  const cand = mockBuild("cand-fail", { stdout: "x", stderr: "boom", code: 3 });
  const result = runProbe([base, cand, "e2e"], { ISSUEMD_PROBE_CASE: "5k-check", ISSUEMD_PROBE_ROUNDS: "1" });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /5k-check candidate round 1: exited 3/);
  assert.match(result.stderr, /"stderrBytes":4/);
});

test("e2e refuses an empty stdout stream", () => {
  const base = mockBuild("base-empty", { stdout: "x" });
  const cand = mockBuild("cand-empty", { stdout: "", stderr: "quiet" });
  const result = runProbe([base, cand, "e2e"], { ISSUEMD_PROBE_CASE: "5k-check", ISSUEMD_PROBE_ROUNDS: "1" });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /5k-check candidate round 1: empty stdout/);
  assert.match(result.stderr, /"firstStdoutMs":null,"stdoutBytes":0,"stderrBytes":5,"status":0/);
});

test("e2e rejects unknown cases and invalid round counts", () => {
  for (const [key, value] of [["ISSUEMD_PROBE_CASE", "missing"], ["ISSUEMD_PROBE_ROUNDS", "0"], ["ISSUEMD_PROBE_ROUNDS", "1.5"]]) {
    const result = runProbe(["unused-base", "unused-candidate", "e2e"], { [key]: value });
    assert.equal(result.status, 2);
    assert.match(result.stderr, new RegExp(key));
    assert.equal(result.stdout, "");
  }
});