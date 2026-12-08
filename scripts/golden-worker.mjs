#!/usr/bin/env node
/**
 * Replay worker for scripts/golden.mjs (round 72): loads BUILD's in-process
 * `run()` once and replays the cases it is sent, one JSON line in, one JSON
 * line out. In-process replay sees what the tests saw: exit code, stdout,
 * stderr and `meta` (which the bin never prints), plus the files left behind.
 *
 *   node scripts/golden-worker.mjs BUILD      (stdin: {item, blobs} lines)
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { maskFileKeys, maskRandom, normalizeIdentityTokens } from "./golden-normalize.mjs";

const build = process.argv[2];
const PINNED_DATE = "2026-12-08";
const CASE_ENV = ["ISSUEMD_TEST_DATE", "ISSUEMD_TEST_HOOKS", "ISSUEMD_ARCHIVE_INDEX", "ISSUEMD_METADATA", "ISSUEMD_TEST_PLATFORM"];
const { run } = await import(pathToFileURL(join(build, "src/cli.js")).href);
const { ledgerIdentityDigest } = await import(pathToFileURL(join(build, "src/body-manifest.js")).href);
const home = process.cwd();
// `--version` names the build directory; any two builds differ there.
const buildDir = realpathSync(build);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function walk(dir, base = dir, out = {}) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, base, out);
    else out[relative(base, path)] = readFileSync(path);
  }
  return out;
}

/**
 * `views.legacy`: also report the outputs as round 72 normalized them (apply
 * tokens whole), so `record` can tell a re-normalized expectation from a
 * changed one. A volatile case also reports them with random names masked.
 */
async function replay(item, blobs, extraEnv = {}, views = {}) {
  const caseRoot = mkdtempSync(join(tmpdir(), "issuemd-golden-"));
  try {
    for (let index = 0; index < item.dirs; index++) mkdirSync(join(caseRoot, `d${index}`));
    for (const [rel, key] of Object.entries(item.files)) writeFileSync(join(caseRoot, rel), Buffer.from(blobs[key], "base64"), { mode: 0o644 });
    const real = realpathSync(caseRoot);
    const digests = Object.entries(item.identities).map(([rel, original]) => [original, ledgerIdentityDigest(join(caseRoot, rel))]);
    const argv = item.argv.map((token) => {
      let value = token.replaceAll("$CASE", caseRoot);
      for (const [original, current] of digests) value = value.replaceAll(original, current);
      return value;
    });
    for (const key of CASE_ENV) delete process.env[key];
    // Round 73 I4: a case records ISSUEMD_TEST_HOOKS when its test set it;
    // otherwise (and for every round-72 case) the hooks are on, so the pinned
    // date holds.
    Object.assign(process.env, { ISSUEMD_TEST_DATE: PINNED_DATE, ISSUEMD_TEST_HOOKS: "1" }, item.env, extraEnv);
    process.chdir(caseRoot);
    let result;
    try {
      const out = await run(argv);
      result = { code: out.code, stdout: out.stdout, stderr: out.stderr, meta: out.meta === undefined ? null : JSON.stringify(out.meta) };
    } catch (error) {
      result = { code: "throw", stdout: "", stderr: String(error?.stack ?? error).split("\n")[0], meta: null };
    } finally {
      process.chdir(home);
    }
    const plain = (text) => {
      let out = text.replaceAll(real, "$CASE").replaceAll(caseRoot, "$CASE").replaceAll(buildDir, "$BUILD");
      digests.forEach(([, current], index) => { out = out.replaceAll(current, `<ID:${index}>`); });
      return out;
    };
    // Round 73 (spec §13 B2): the segments of apply tokens that hash the
    // ledger's identity, as tests/golden/harvest.ts does.
    const normalize = (text) => normalizeIdentityTokens(plain(text), item.argv);
    const written = walk(caseRoot);
    const view = (normalize) => {
      const files = {};
      for (const [rel, bytes] of Object.entries(written)) {
        // An archive index is a cache that records dev/ino/mtime: only whether
        // the call left one is part of the contract.
        if (rel.endsWith(".idx")) {
          files[rel] = "index";
          continue;
        }
        const text = bytes.toString("utf8");
        files[rel] = Buffer.from(text, "utf8").equals(bytes) ? sha(Buffer.from(normalize(text), "utf8")) : sha(bytes);
      }
      const stdout = normalize(result.stdout);
      const stderr = normalize(result.stderr);
      const meta = result.meta === null ? null : normalize(result.meta);
      return { code: result.code, stdout: digest(stdout), stderr: digest(stderr), meta: digest(meta), files, text: { stdout, stderr, meta } };
    };
    // Outputs travel as hashes plus a short excerpt for failure reports.
    const digest = (text) => text === null ? null : sha(Buffer.from(text, "utf8"));
    const { text, ...outputs } = view(normalize);
    const extra = {};
    if (item.volatile) {
      const { text: _, ...masked } = view((value) => maskRandom(normalize(value)));
      masked.files = maskFileKeys(masked.files);
      if (JSON.stringify(masked) !== JSON.stringify(outputs)) extra.masked = masked;
    }
    if (views.legacy) {
      const { text: _, ...legacy } = view(plain);
      extra.legacy = legacy;
    }
    return {
      ...outputs, ...extra,
      excerpt: { stdout: text.stdout.slice(0, 400), stderr: text.stderr.slice(0, 400), meta: text.meta?.slice(0, 200) ?? null },
    };
  } finally {
    rmSync(caseRoot, { recursive: true, force: true });
  }
}

// One JSON document per "\n" (JSON.stringify escapes every "\n" inside a
// string; readline would also split on "\r" and U+2028, which it does not).
const line = (value) => JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + "\n";
let buffer = "";
for await (const chunk of process.stdin.setEncoding("utf8")) {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const text = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!text) continue;
    const { item, blobs, extraEnv, views } = JSON.parse(text);
    process.stdout.write(line({ id: item.id, result: await replay(item, blobs, extraEnv, views) }));
  }
}
