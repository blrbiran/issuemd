import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { findOutputChunks, type FindOutput } from "../../src/find-output.js";
import { built } from "../built.js";
import { tempDir } from "../kit.js";

const cwd = tempDir("issuemd-find-output-");
const ledger = join(cwd, "ledger.md");
writeFileSync(ledger, readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url)));
const line = `😀 needle \"\\ needle ${"x".repeat(1000)}`;
const frameCount = 128;
const lines = 6;
const archive = [...ARCHIVE_HEADER("ledger.md"), ""];
for (let index = 0; index < frameCount; index++) archive.push(...serializeArchiveFrame({
  kind: "body", key: String(1000 + index), date: "2026-12-04",
  payload: index === 0 ? [...Array(lines - 1).fill(line), line + "😀".repeat(9000)] : Array(lines).fill(line),
}), "");
writeFileSync(join(cwd, "ledger.archive.md"), archive.join("\n"));
const hook = join(cwd, "observe-output.cjs");
writeFileSync(hook, `let max = 0, writes = 0, wholeManifestLookups = 0;
const write = process.stdout.write;
process.stdout.write = function(chunk, ...args) {
  max = Math.max(max, Buffer.byteLength(chunk));
  writes++;
  return write.call(this, chunk, ...args);
};
const find = Array.prototype.find;
Array.prototype.find = function(...args) {
  if (this.length === ${frameCount} && this[0] && typeof this[0].payloadStart === "number") wholeManifestLookups++;
  return find.apply(this, args);
};
process.on("exit", () => process.stderr.write(JSON.stringify({max, writes, wholeManifestLookups}) + "\\n"));
`);
const bin = built("bin/issuemd.js");
const query = ["find", ledger, "needle"];

test.each(["--json", "--positions"])("find %s preserves output bytes while batching writes", async (option) => {
  const args = [...query, option];
  const result = spawnSync(process.execPath, ["--require", hook, bin, ...args], { cwd, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  expect(result.status).toBe(0);
  const expected = await run(args);
  expect(result.stdout).toBe(expected.stdout);
  if (option === "--json") {
    const report = JSON.parse(result.stdout);
    expect(report.matches).toHaveLength(frameCount * lines);
    expect(report.matches[0]).toMatchObject({ id: "1000", columns: [3, 13], text: line });
    expect(report.matches.at(-1).id).toBe("1127");
  } else {
    expect(result.stdout.split("\n")).toHaveLength(frameCount * lines + 1);
    expect(result.stdout).toContain("\tC3,13\t#1000\t");
  }
  const { writes, max, wholeManifestLookups } = JSON.parse(result.stderr);
  expect(writes).toBeGreaterThan(1);
  expect(max).toBeLessThanOrEqual(64 * 1024);
  expect(wholeManifestLookups).toBe(0);
});

test("a JSON result that could overflow the legacy string limit is not partially streamed", async () => {
  const report = JSON.parse((await run([...query, "--json"])).stdout) as FindOutput;
  const first = report.matches[0]!;
  report.matches = [{ ...first, text: "short" }];
  expect(findOutputChunks(report, true, false, 4096)).toBeDefined();
  report.matches.push({ ...first, text: "\u0001".repeat(900) });
  expect(findOutputChunks(report, true, false, 4096)).toBeUndefined();
});

test("find completes with byte-identical JSON even when the consumer reads slowly", async () => {
  const args = [...query, "--json"];
  const child = spawn(process.execPath, [bin, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  const chunks: Buffer[] = [];
  for await (const chunk of child.stdout) {
    chunks.push(chunk);
    await delay(2);
  }
  expect(await completion).toBe(0);
  expect(stderr).toBe("");
  expect(Buffer.concat(chunks)).toEqual(Buffer.from((await run(args)).stdout));
});

test("find sends structure diagnostics while stdout is waiting on the consumer", () => {
  const work = join(cwd, "diagnostics");
  mkdirSync(work);
  const path = join(work, "ledger.md");
  writeFileSync(path, readFileSync(ledger, "utf8").replace("## 状态口径", "## 状态解释"));
  writeFileSync(join(work, "ledger.archive.md"), archive.join("\n"));
  const hold = join(work, "hold-write.cjs");
  writeFileSync(hold, `let note = false, release;
const write = process.stdout.write, writeNote = process.stderr.write;
process.stdout.write = function(chunk, callback) {
  if (typeof callback !== "function") return write.apply(this, arguments);
  return write.call(this, chunk, error => {
    if (note) callback(error);
    else release = () => callback(error);
  });
};
process.stderr.write = function(...args) {
  note = true;
  const result = writeNote.apply(this, args);
  release?.();
  return result;
};\n`);
  const consumer = join(work, "consumer.cjs");
  // Hold the first write completion if the host pipe happens to buffer the
  // fixture. The consumer still withholds stdout reads until the actual note.
  writeFileSync(consumer, `const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["--require", ${JSON.stringify(hold)}, ${JSON.stringify(bin)}, "find", ${JSON.stringify(path)}, "needle", "--json"],
  { stdio: ["ignore", "pipe", "pipe"] });
const chunks = [];
child.stdout.on("data", chunk => chunks.push(chunk));
child.stdout.pause();
let stderr = "", timedOut = false;
const deadline = setTimeout(() => { timedOut = true; child.kill(); }, 4000);
child.stderr.on("data", chunk => {
  stderr += chunk.toString();
  if (stderr.includes("this view may not reflect the ledger\\n")) child.stdout.resume();
});
child.on("close", code => {
  clearTimeout(deadline);
  process.stdout.write(JSON.stringify({ code, stderr, timedOut, output: Buffer.concat(chunks).toString() }));
});\n`);
  const driver = spawnSync(process.execPath, [consumer], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  expect(driver.status).toBe(0);
  const result = JSON.parse(driver.stdout);
  expect(result.timedOut).toBe(false);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("first: E112");
  expect(JSON.parse(result.output).matches).toHaveLength(frameCount * lines);
}, 6_000);

test("find finishes without error when the pipe closes during backpressure", async () => {
  // The installed bin runs on Node; Bun's socket write can instead throw ENOTCONN.
  const child = spawn("node", [bin, ...query, "--json"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const completion = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  const errors: Buffer[] = [];
  child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
  let sawOutput = false;
  child.stdout.once("data", () => { sawOutput = true; child.stdout.destroy(); });
  const exit = await completion;
  const stderr = Buffer.concat(errors).toString();
  expect(exit, stderr).toEqual({ code: 0, signal: null });
  expect(sawOutput).toBe(true);
  expect(stderr).toBe("");
});

/** A preload that fails every stdout write with `code` (callback and 'error' event, as a socket does). */
const failingWrites = (code: string) => {
  const hook = join(cwd, `stdout-${code}.cjs`);
  writeFileSync(hook, `process.stdout.write = function(chunk, encoding, callback) {
  const done = typeof encoding === "function" ? encoding : callback;
  const error = Object.assign(new Error("write ${code}"), { code: "${code}", syscall: "write" });
  process.nextTick(() => { done?.(error); process.stdout.emit("error", error); });
  return false;
};\n`);
  return hook;
};
const writeCases = [["find (batched writes)", [...query, "--json"]], ["show (one write)", ["show", ledger, "1"]]] as const;

// Only a reader that is gone ends output quietly: any other write error still fails the command.
test.each(writeCases.flatMap(([label, args]) => ["EIO", "ENOSPC"].map((code) => [label, code, args] as const)))(
  "%s still fails on a %s write error", (_label, code, args) => {
    const result = spawnSync("node", ["--require", failingWrites(code), bin, ...args], { cwd, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`write ${code}`);
  });

test.each(writeCases)(
  "%s exits cleanly when the socket stdout reports ENOTCONN (reader gone)", (_label, args) => {
    // On macOS a child's piped stdout is a socket: once the reader closes it,
    // a write can fail with ENOTCONN instead of EPIPE (the round-74 flake of
    // the backpressure test above). The hook makes every write fail that way.
    const result = spawnSync("node", ["--require", failingWrites("ENOTCONN"), bin, ...args], { cwd, encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });
