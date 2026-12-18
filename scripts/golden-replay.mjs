/**
 * One replay of a golden case (round 72; split out of
 * scripts/golden-worker.mjs in round 73 so tests can replay with the source
 * build). `createReplay({ run, ledgerIdentityDigest, buildDir })` binds a
 * build's in-process `run()`; the returned `replay(item, blobs, extraEnv,
 * views)` lays the case's files out in a fresh temporary directory, runs it,
 * and reports exit code, stdout, stderr, `meta` and the files left behind,
 * normalized and hashed exactly as tests/golden/harvest.ts observes them.
 *
 * Round 73 (spec §4.4, §13 I1): a case with `tokenFrom` applies a token its
 * test's own preview printed. The replay first runs that preview (the
 * producer) in the same sandbox, takes the token it prints (it must be the
 * only one of the original's shape), puts back the captured bytes and deletes
 * every other file the producer left (an archive, an index, a report), and
 * runs the case with the new token. A producer that throws or prints no
 * unique token makes the result `producer-failed`, which equals no
 * expectation: verify reports it, never skips it. A case whose `tokenMode` is
 * "unbound" replays as before round 73 (identity digests rewritten only).
 *
 * Round 73 Task 5 (spec §4.3, §13 I5): a captured file listed in
 * `templated` holds `$CASE` where its text named a case directory; it is laid
 * out with this sandbox's directory instead. A case with `cwd` (a relative
 * argv) runs in that directory of the sandbox, the producer too.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { applyToken, extractToken, maskedFiles, maskRandom, normalizeIdentityTokens } from "./golden-normalize.mjs";

export const PINNED_DATE = "2026-12-08";
const CASE_ENV = ["ISSUEMD_TEST_DATE", "ISSUEMD_TEST_HOOKS", "ISSUEMD_ARCHIVE_INDEX", "ISSUEMD_METADATA", "ISSUEMD_TEST_PLATFORM"];
export const replayEnvironment = (env, extraEnv) => ({ ISSUEMD_TEST_DATE: PINNED_DATE, ISSUEMD_TEST_HOOKS: "1", ...env, ...extraEnv });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function walk(dir, base = dir, out = {}) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, base, out);
    else out[relative(base, path)] = readFileSync(path);
  }
  return out;
}

export function createReplay({ run, ledgerIdentityDigest, buildDir, home = process.cwd() }) {
  /** Run `argv` in the case directory; a throw is a result too. */
  const call = async (argv, cwd) => {
    // A relative case's cwd may be a directory no captured file is in.
    mkdirSync(cwd, { recursive: true });
    process.chdir(cwd);
    try {
      const out = await run(argv);
      return { code: out.code, stdout: out.stdout, stderr: out.stderr, meta: out.meta === undefined ? null : JSON.stringify(out.meta) };
    } catch (error) {
      return { code: "throw", stdout: "", stderr: String(error?.stack ?? error).split("\n")[0], meta: null };
    } finally {
      process.chdir(home);
    }
  };

  /**
   * `views.legacy`: also report the outputs as round 72 normalized them (apply
   * tokens whole), so `record` can tell a re-normalized expectation from a
   * changed one. A volatile case also reports them with random names masked.
   */
  return async function replay(item, blobs, extraEnv = {}, views = {}) {
    const caseRoot = mkdtempSync(join(tmpdir(), "issuemd-golden-"));
    const savedEnv = Object.fromEntries(CASE_ENV.map((key) => [key, process.env[key]]));
    try {
      // Round 73 Task 5: a templated file gets this sandbox's paths back.
      const templated = new Set(item.templated ?? []);
      const lay = () => {
        for (const [rel, key] of Object.entries(item.files)) {
          const bytes = Buffer.from(blobs[key], "base64");
          writeFileSync(join(caseRoot, rel), templated.has(rel) ? Buffer.from(bytes.toString("utf8").replaceAll("$CASE", caseRoot), "utf8") : bytes, { mode: 0o644 });
        }
      };
      for (let index = 0; index < item.dirs; index++) mkdirSync(join(caseRoot, `d${index}`));
      lay();
      const real = realpathSync(caseRoot);
      const digests = Object.entries(item.identities).map(([rel, original]) => [original, ledgerIdentityDigest(join(caseRoot, rel))]);
      const fill = (token) => {
        let value = token;
        for (const [original, current] of digests) value = value.replaceAll(original, current);
        // A generated directory prefix is not a captured identity placeholder.
        return value.replaceAll("$CASE", caseRoot);
      };
      const argv = item.argv.map(fill);
      // Round 73 (spec §13 I5): a relative argv runs where its test ran it.
      const cwd = item.cwd ? fill(item.cwd) : caseRoot;
      for (const key of CASE_ENV) delete process.env[key];
      // Round 73 I4: a case records ISSUEMD_TEST_HOOKS when its test set it;
      // otherwise (and for every round-72 case) the hooks are on, so the pinned
      // date holds.
      Object.assign(process.env, replayEnvironment(item.env, extraEnv));
      let result;
      // Controller ruling on Task 4: a case `record` found faithful only the
      // round-72 way (`tokenMode: "unbound"`) replays without its producer.
      if (item.tokenFrom && item.tokenMode !== "unbound") {
        const printed = await call(item.tokenFrom.producer.argv.map(fill), cwd);
        const at = applyToken(item.argv);
        const token = at && at.flag === item.tokenFrom.flag && printed.code !== "throw"
          ? extractToken([printed.stdout, printed.stderr, printed.meta ?? ""], at.flag, at.value)
          : undefined;
        // The captured bytes back, everything else the producer left gone.
        for (const name of readdirSync(caseRoot)) {
          if (/^d\d+$/.test(name) && Number(name.slice(1)) < item.dirs) {
            for (const inner of readdirSync(join(caseRoot, name))) {
              if (!(`${name}/${inner}` in item.files)) rmSync(join(caseRoot, name, inner), { recursive: true, force: true });
            }
          } else rmSync(join(caseRoot, name), { recursive: true, force: true });
        }
        lay();
        if (token) argv[at.index] = at.prefix + token;
        else result = { code: "producer-failed", stdout: "", stderr: `producer exit ${printed.code}; no unique ${item.tokenFrom.flag} token`, meta: null };
      }
      result ??= await call(argv, cwd);
      const plain = (text) => {
        let out = text.replaceAll(real, "$CASE").replaceAll(caseRoot, "$CASE").replaceAll(buildDir, "$BUILD");
        // `new`'s missing-ledger hint names the package asset beside the
        // build. Harvest already substitutes the source package root.
        if (item.argv[0] === "new") out = out.replaceAll(join(buildDir, "..", "TEMPLATE.md"), "$BUILD/TEMPLATE.md");
        digests.forEach(([, current], index) => { out = out.replaceAll(current, `<ID:${index}>`); });
        return out;
      };
      // Round 73 (spec §13 B2): the segments of apply tokens that hash the
      // ledger's identity, as tests/golden/harvest.ts does.
      const normalize = (text) => normalizeIdentityTokens(plain(text), item.argv);
      const written = walk(caseRoot);
      // Outputs travel as hashes plus a short excerpt for failure reports.
      const digest = (text) => text === null ? null : sha(Buffer.from(text, "utf8"));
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
      const { text, ...outputs } = view(normalize);
      const extra = {};
      if (item.volatile) {
        const { text: _, ...masked } = view((value) => maskRandom(normalize(value)));
        masked.files = maskedFiles(masked.files);
        if (JSON.stringify(masked) !== JSON.stringify(outputs)) extra.masked = masked;
      }
      if (views.legacy) {
        const { text: _, ...legacy } = view(plain);
        extra.legacy = legacy;
      }
      // `golden.mjs audit`: the whole normalized text, to diff two builds.
      if (views.full) {
        const files = {};
        for (const [rel, bytes] of Object.entries(written)) {
          const text = bytes.toString("utf8");
          files[rel] = rel.endsWith(".idx") ? "index" : Buffer.from(text, "utf8").equals(bytes) ? normalize(text) : `<binary sha256 ${sha(bytes)}>`;
        }
        extra.full = { code: result.code, stdout: text.stdout, stderr: text.stderr, meta: text.meta, files };
      }
      return {
        ...outputs, ...extra,
        excerpt: { stdout: text.stdout.slice(0, 400), stderr: text.stderr.slice(0, 400), meta: text.meta?.slice(0, 200) ?? null },
      };
    } finally {
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(caseRoot, { recursive: true, force: true });
    }
  };
}
