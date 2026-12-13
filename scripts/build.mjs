#!/usr/bin/env node
/**
 * Build into a staging directory, then swap it in for `dist/`.
 *
 * `dist/bin/issuemd.js` is the `bin` that `npm link` (and a global install)
 * points at, and other agents on the same machine may be running it while
 * someone runs `npm test`. The old build was `rm -rf dist && tsc`, which
 * (a) left a window with no CLI at all, (b) left no CLI if tsc failed, and
 * (c) dropped the executable bit, because tsc creates files 0644.
 *
 * Here tsc writes to `.dist-staging/`; with `noEmitOnError` a type error
 * leaves the current `dist/` untouched. On success the bin is made
 * executable and the two directories are swapped with renames, so `dist/`
 * is missing only between two rename(2) calls.
 *
 * `--from DIR` (round 74, golden-mutation-check's per-mutant build) bundles
 * an existing tsc output tree instead of running tsc: DIR is copied to the
 * staging directory and everything after tsc is the same.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// `--out .dist-test` is what `npm test` uses: tests never rebuild the dist/
// that a linked or global `issuemd` is running (dogfood #21).
const flag = process.argv.indexOf("--out");
const out = flag >= 0 ? process.argv[flag + 1] : "dist";
// The target is replaced wholesale, so only build-output names are allowed:
// `--out src` used to rename the sources away and delete them.
if (!/^\.?dist(?:-[a-z0-9]+)*$/.test(out ?? "")) {
  console.error(`build: --out expects 'dist' or a '.dist-…' name such as .dist-test, got '${out ?? ""}'`);
  process.exit(2);
}
const fromFlag = process.argv.indexOf("--from");
const from = fromFlag >= 0 ? process.argv[fromFlag + 1] : undefined;
if (fromFlag >= 0 && !(from && existsSync(join(root, from)))) {
  console.error(`build: --from expects an existing tsc output directory, got '${from ?? ""}'`);
  process.exit(2);
}
const name = out.replace(/^\./, "");
const staging = join(root, `.${name}-staging`);
const dist = join(root, out);
const retired = join(root, `.${name}-retired-${process.pid}`);

const witness = "build-info.json";

function checkoutState() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  env.GIT_OPTIONAL_LOCKS = "0";
  function git(...args) {
    const result = spawnSync("git", args, { cwd: root, env, encoding: "utf8", timeout: 5000, windowsHide: true });
    return result.status === 0 ? result.stdout.trimEnd() : undefined;
  }
  const top = git("rev-parse", "--show-toplevel");
  try {
    if (!top || realpathSync(top) !== realpathSync(root)) return undefined;
  } catch { return undefined; }
  const commit = git("rev-parse", "--verify", "HEAD^{commit}");
  if (!commit || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commit)) return undefined;
  const status = git("status", "--porcelain=v1", "--untracked-files=normal");
  return status === undefined ? undefined : { commit, status };
}

const before = from ? undefined : checkoutState();
rmSync(staging, { recursive: true, force: true });
if (from) {
  const path = join(root, from);
  cpSync(path, staging, { recursive: true, filter: (source) => source !== join(path, witness) });
}
else {
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  const result = spawnSync(process.execPath, [tsc, "--outDir", staging], { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    rmSync(staging, { recursive: true, force: true });
    console.error(`build: tsc failed; the existing ${out}/ was left untouched`);
    process.exit(result.status ?? 1);
  }
}

// Round 72: the bin is one ESM bundle with lazily loaded chunks per command
// family, replacing tsc's bin/issuemd.js in place. Resolving and linking ~50
// modules cost ~30 ms on every command; the bundle loads a handful of files.
// dist/src/** (the package API and its declarations) stays tsc output. The
// chunks sit in dist/chunks/, so `../../package.json` from a chunk is the
// package root, as it is from dist/src/.
const { build: bundle } = await import("esbuild");
try {
  await bundle({
    entryPoints: { "bin/issuemd": join(staging, "bin", "issuemd.js") },
    outdir: staging,
    allowOverwrite: true,
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node20",
    chunkNames: "chunks/[name]-[hash]",
    logLevel: "warning",
  });
} catch (error) {
  rmSync(staging, { recursive: true, force: true });
  console.error(`build: bundling failed (${error.message}); the existing ${out}/ was left untouched`);
  process.exit(1);
}
const after = before && checkoutState();
const provenance = before && after && before.commit === after.commit && before.status === after.status
  ? { commit: before.commit, dirty: before.status !== "" }
  : null;
writeFileSync(join(staging, witness), `${JSON.stringify(provenance)}\n`, { flag: "wx" });
chmodSync(join(staging, "bin", "issuemd.js"), 0o755);
if (existsSync(dist)) renameSync(dist, retired);
renameSync(staging, dist);
rmSync(retired, { recursive: true, force: true });
