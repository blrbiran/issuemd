import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/work-count.mjs");
const build = resolve(root, process.env.ISSUEMD_BUILD_DIR ?? ".dist-test");
const template = readFileSync(join(root, "fixtures/canonical-clean.md"));

function count(dir, args, { input, from = build } = {}) {
  const report = spawnSync(process.execPath, [script, from, dir, "--", ...args], { encoding: "utf8", input, timeout: 15_000 });
  assert.ifError(report.error);
  assert.equal(report.status, 0, report.stderr);
  return JSON.parse(report.stdout);
}

function work(t) {
  const dir = mkdtempSync(join(tmpdir(), "issuemd-work-count-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "ledger.md"), template, { flag: "wx" });
  return dir;
}

test("check counts each file once and keys subdirectory files by relative path", (t) => {
  const dir = work(t);
  const child = join(dir, "nested");
  mkdirSync(child);
  writeFileSync(join(child, "ledger.md"), template, { flag: "wx" });
  // A valid empty archive has no payload for check to reread.
  writeFileSync(join(child, "ledger.archive.md"), "# ledger.md 归档\n<!-- issuemd:archive-file:v1 ledger=ledger.md -->\n", { flag: "wx" });
  const report = count(dir, ["check", "nested/ledger.md", "--json"]);
  assert.equal(report.code, 0);
  assert.deepEqual(Object.keys(report.files).sort(), ["nested/ledger.archive.md", "nested/ledger.md"]);
  assert.deepEqual(report.files["nested/ledger.md"], { opens: 1, readCalls: 1, readBytes: statSync(join(child, "ledger.md")).size, writeCalls: 0, writeBytes: 0 });
  const archive = report.files["nested/ledger.archive.md"];
  assert.equal(archive.opens, 1);
  assert.equal(archive.readBytes, statSync(join(child, "ledger.archive.md")).size);
});

test("check receives original stdin without misattributing it to a fixture", (t) => {
  const report = count(work(t), ["check", "-", "--json"], { input: template });
  assert.equal(report.code, 0);
  assert.ok(report.stdoutBytes > 0);
  assert.deepEqual(report.files, {});
});

test("a valid report can describe a nonzero CLI result", (t) => {
  const report = count(work(t), ["show", "ledger.md", "999", "--json"]);
  assert.equal(report.code, 1);
  assert.ok(report.stderrBytes > 0);
});

test("delegating fd writes and native path writes are each counted once", (t) => {
  const dir = work(t);
  const from = join(dir, "build");
  mkdirSync(join(from, "src"), { recursive: true });
  writeFileSync(join(from, "package.json"), '{"type":"module"}', { flag: "wx" });
  writeFileSync(join(from, "src/io.js"), "export function __setTestHook() {}", { flag: "wx" });
  writeFileSync(join(from, "src/cli.js"), `
    import { openSync, writeFileSync, closeSync } from 'node:fs';
    export function run() {
      const fd = openSync('fd.tmp', 'wx');
      try { writeFileSync(fd, Buffer.from('abc')); } finally { closeSync(fd); }
      writeFileSync('path.tmp', '你好', { flag: 'wx' });
      return { code: 0, stdout: '', stderr: '' };
    }
  `, { flag: "wx" });
  const report = count(dirname(from), ["mock"], { from });
  assert.deepEqual(report.files, {
    "fd.tmp": { opens: 1, readCalls: 0, readBytes: 0, writeCalls: 1, writeBytes: 3 },
    "path.tmp": { opens: 1, readCalls: 0, readBytes: 0, writeCalls: 1, writeBytes: 6 },
  });
});
