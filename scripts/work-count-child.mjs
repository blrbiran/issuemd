// One command in a fresh process. Count successful synchronous Node file
// operations during run(), not module loads, disk traffic or OS syscalls.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [build, work, ...args] = process.argv.slice(2);
process.chdir(work);
const physicalWork = process.cwd();
const fds = new Map();
const files = new Map();
let running = false;
let insideWholeFile = false;

function keyOf(path) {
  if (typeof path === "number") return fds.get(path);
  if (path instanceof URL && path.protocol === "file:") path = fileURLToPath(path);
  if (typeof path !== "string") return;
  const absolute = resolve(physicalWork, path);
  for (const root of [physicalWork, work]) {
    const key = relative(root, absolute);
    if (key && key !== ".." && !key.startsWith(`..${sep}`) && !isAbsolute(key)) return key.split(sep).join("/");
  }
}
function count(key) {
  if (key === undefined) return;
  let item = files.get(key);
  if (!item) files.set(key, item = { opens: 0, readCalls: 0, readBytes: 0, writeCalls: 0, writeBytes: 0 });
  return item;
}

const { openSync, closeSync, readSync, writeSync, readFileSync, writeFileSync } = fs;
fs.openSync = (path, ...rest) => {
  const fd = openSync(path, ...rest);
  if (running && !insideWholeFile) {
    const key = keyOf(path);
    const item = count(key);
    if (item) {
      fds.set(fd, key);
      item.opens++;
    }
  }
  return fd;
};
fs.closeSync = (fd) => {
  try { return closeSync(fd); }
  finally { fds.delete(fd); }
};
for (const [method, direction, original] of [["readSync", "read", readSync], ["writeSync", "write", writeSync]]) {
  fs[method] = (fd, ...rest) => {
    const bytes = original(fd, ...rest);
    const item = running && !insideWholeFile && count(fds.get(fd));
    if (item) {
      item[`${direction}Calls`]++;
      item[`${direction}Bytes`] += bytes;
    }
    return bytes;
  };
}
function wholeFile(original, direction, length) {
  return (path, ...rest) => {
    if (!running || insideWholeFile) return original(path, ...rest);
    insideWholeFile = true;
    try {
      const result = original(path, ...rest);
      const item = count(keyOf(path));
      if (item) {
        if (typeof path !== "number") item.opens++;
        item[`${direction}Calls`]++;
        item[`${direction}Bytes`] += length(result, rest);
      }
      return result;
    } finally { insideWholeFile = false; }
  };
}
const byteLength = (data, options) => typeof data === "string"
  ? Buffer.byteLength(data, (typeof options === "string" ? options : options?.encoding) ?? "utf8")
  : data.byteLength;
fs.readFileSync = wholeFile(readFileSync, "read", (result, [options]) => byteLength(result, options));
fs.writeFileSync = wholeFile(writeFileSync, "write", (_, [data, options]) => byteLength(data, options));
syncBuiltinESMExports();

const { __setTestHook } = await import(pathToFileURL(join(build, "src/io.js")));
const { run } = await import(pathToFileURL(join(build, "src/cli.js")));
const stages = new Map();
__setTestHook((stage) => { if (running) stages.set(stage, (stages.get(stage) ?? 0) + 1); });
running = true;
const result = await run(args);
running = false;
console.log(JSON.stringify({
  code: result.code,
  stages: Object.fromEntries(stages),
  files: Object.fromEntries(files),
  stdoutBytes: Buffer.byteLength(result.stdout),
  stderrBytes: Buffer.byteLength(result.stderr),
  ...(result.code === 0 ? {} : { stderr: result.stderr.slice(0, 400) }),
}));
