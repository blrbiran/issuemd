// Child half of scripts/work-count.mjs: patches fs, runs one command, prints
// JSON work counters. Not a test; imported only that script.
//
// Counters are per file name for the files a command can own: the ledger,
// its archive and the temp twins it publishes. Node's own module loads pass
// URLs and are ignored. A readFileSync is counted once (as the readFile it
// is), not again as the underlying readSync it performs.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [buildArg, workArg, ...args] = process.argv.slice(2);
const build = resolve(buildArg);
const work = resolve(workArg);

// Count only the work directory's own files. Node's loader passes URLs
// ("file:///…/ledger.js"); those must never be mistaken for work files.
const counted = (path) => typeof path === "string" && !path.startsWith("file:") &&
  (path.startsWith(work) || (!path.includes("/") && /\.(md|tmp)$/.test(path)));
const fdPath = new Map();
const files = {};
const entry = (path) => {
  if (!counted(path)) return undefined;
  return (files[basename(path)] ??= { opens: 0, readCalls: 0, readBytes: 0, writeCalls: 0, writeBytes: 0 });
};
const original = {
  open: fs.openSync, close: fs.closeSync, read: fs.readSync, readFile: fs.readFileSync,
  write: fs.writeSync, writeFile: fs.writeFileSync,
};
fs.openSync = function (path, ...rest) {
  const fd = original.open.call(fs, path, ...rest);
  if (typeof path === "string") fdPath.set(fd, path);
  const at = entry(path);
  if (at) at.opens++;
  return fd;
};
fs.closeSync = function (fd) {
  fdPath.delete(fd);
  return original.close.call(fs, fd);
};
// readFileSync is itself a read in the ledger's terms; the readSync calls it
// makes underneath must not be counted a second time.
let insideFile = 0;
fs.readSync = function (fd, ...rest) {
  const count = original.read.call(fs, fd, ...rest);
  if (insideFile > 0) return count;
  const at = entry(fdPath.get(fd));
  if (at) {
    at.readCalls++;
    at.readBytes += count;
  }
  return count;
};
fs.readFileSync = function (path, ...rest) {
  let result;
  insideFile++;
  try {
    result = original.readFile.call(fs, path, ...rest);
  } finally {
    insideFile--;
  }
  const at = entry(typeof path === "number" ? fdPath.get(path) : path);
  if (at) {
    at.readCalls++;
    at.readBytes += Buffer.isBuffer(result) ? result.length : Buffer.byteLength(String(result));
  }
  return result;
};
fs.writeSync = function (fd, ...rest) {
  const count = original.write.call(fs, fd, ...rest);
  const at = entry(fdPath.get(fd));
  if (at) {
    at.writeCalls++;
    at.writeBytes += count;
  }
  return count;
};
fs.writeFileSync = function (path, data, ...rest) {
  original.writeFile.call(fs, path, data, ...rest);
  const at = entry(typeof path === "number" ? fdPath.get(path) : path);
  if (at) {
    at.writeCalls++;
    at.writeBytes += Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data));
  }
};
syncBuiltinESMExports();

const io = await import(pathToFileURL(`${build}/src/io.js`));
const stages = {};
io.__setTestHook((stage) => { stages[stage] = (stages[stage] ?? 0) + 1; });
const cli = await import(pathToFileURL(`${build}/src/cli.js`));
process.chdir(work);
const result = await cli.run(args);
console.log(JSON.stringify({
  command: args.join(" "),
  code: result.code,
  stages,
  files,
  stdoutBytes: Buffer.byteLength(result.stdout),
  stderrBytes: Buffer.byteLength(result.stderr),
  stderr: result.code === 0 ? undefined : result.stderr.slice(0, 400),
}));