import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/work-count.mjs");
// Same build `npm test` compiles into; ISSUEMD_BUILD_DIR overrides it.
const build = join(root, process.env.ISSUEMD_BUILD_DIR ?? ".dist-test");
const template = readFileSync(join(root, "fixtures/canonical-clean.md"), "utf8");

function count(dir, args) {
  const result = spawnSync(process.execPath, [script, build, dir, "--", ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || `exit ${result.status}`);
  return JSON.parse(result.stdout);
}

function work() {
  const dir = mkdtempSync(join(tmpdir(), "work-count-test-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "ledger.md"), template);
  return dir;
}

test("one check opens the ledger once and reads it once", () => {
  const ledger = count(work(), ["check", "ledger.md", "--json"]).files["ledger.md"];
  if (ledger.opens !== 1) throw new Error(`expected one open, got ${ledger.opens}`);
  if (ledger.readBytes !== Buffer.byteLength(template)) throw new Error(`expected ${Buffer.byteLength(template)} bytes, got ${ledger.readBytes}`);
});

test("a readFileSync is counted once, not again as the readSync underneath", () => {
  // loadFile uses readFileSync; if the counter also charged the underlying
  // read, this file (read exactly once) would report two calls.
  const ledger = count(work(), ["show", "ledger.md", "2", "--json"]).files["ledger.md"];
  if (ledger.readCalls !== 1) throw new Error(`expected one read call, got ${ledger.readCalls}`);
  if (ledger.readBytes !== Buffer.byteLength(template)) throw new Error(`expected one file's bytes, got ${ledger.readBytes}`);
});

test("the counter ignores the build's own module loads", () => {
  for (const name of Object.keys(count(work(), ["check", "ledger.md", "--json"]).files)) {
    if (!name.endsWith(".md") && !name.endsWith(".tmp")) throw new Error(`module load counted as work: ${name}`);
  }
});

test("a failing command still reports its counter and its failure", () => {
  const report = count(work(), ["show", "ledger.md", "999", "--json"]);
  if (report.code === 0) throw new Error("expected a non-zero exit for a missing issue");
  if (report.stderrBytes === 0) throw new Error("expected failure text on stderr");
});