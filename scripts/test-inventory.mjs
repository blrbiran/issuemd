#!/usr/bin/env node
/**
 * Test inventory gate: a refactor of the tests may move or reshape them, but
 * it may not silently lose a test or weaken one.
 *
 *   node scripts/test-inventory.mjs capture OUT.json [PATH…]   # runs bun test with the JUnit reporter
 *   node scripts/test-inventory.mjs compare BASE.json CAND.json [--tolerate REGEX]
 *
 * `capture` records every test as `file > describe… > name` with its assertion
 * count (`expect()` calls that ran). `compare` passes when every baseline test
 * is still present with at least as many assertions, except tests retired in
 * `scripts/retirements.json` (`old`, written `stem > name`), whose `new`
 * replacement must be present instead. New tests are listed, not failed.
 *
 * `--tolerate REGEX` lets a matching test's assertion count drop: benchmark
 * tests add assertions only when they re-sample a slow measurement, so their
 * count depends on machine load. The test must still be present.
 *
 * Exit 0 pass, 1 fail (each loss printed), 2 usage error.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const [mode, ...rest] = process.argv.slice(2);
const decode = (text) => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag, name) => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? decode(match[1]) : undefined;
};

function parse(xml) {
  const tests = {};
  const stack = [];
  for (const match of xml.matchAll(/<(\/?)(testsuite|testcase)\b([^>]*?)(\/?)>/g)) {
    const [, closing, kind, body, selfClosing] = match;
    if (kind === "testsuite") {
      if (closing) stack.pop();
      else stack.push({ name: attr(body, "name"), file: attr(body, "file") });
      continue;
    }
    if (closing) continue;
    const file = attr(body, "file") ?? stack.find((s) => s.file)?.file ?? "?";
    const describes = stack.filter((s) => !s.file).map((s) => s.name);
    const key = [file, ...describes, attr(body, "name")].join(" > ");
    const assertions = Number(attr(body, "assertions") ?? 0);
    // test.each rows can share a rendered name; keep the weakest so a lost row still counts.
    tests[key] = key in tests ? { assertions: Math.min(tests[key].assertions, assertions), count: tests[key].count + 1 } : { assertions, count: 1 };
    void selfClosing;
  }
  return tests;
}

if (mode === "capture" && rest.length >= 1) {
  const [out, ...paths] = rest;
  const xml = join(mkdtempSync(join(tmpdir(), "issuemd-inventory-")), "junit.xml");
  const res = spawnSync("bun", ["test", ...(paths.length ? paths : ["src", "tests"]), "--reporter=junit", `--reporter-outfile=${xml}`], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, TZ: "UTC" } });
  const tests = parse(readFileSync(xml, "utf8"));
  writeFileSync(out, JSON.stringify(tests, null, 1) + "\n");
  process.stdout.write(`${JSON.stringify({ tests: Object.keys(tests).length, cases: Object.values(tests).reduce((n, t) => n + t.count, 0), bunExit: res.status })}\n`);
  process.exit(res.status === 0 ? 0 : 1);
} else if (mode === "compare" && (rest.length === 2 || (rest.length === 4 && rest[2] === "--tolerate"))) {
  const [base, cand] = rest.slice(0, 2).map((path) => JSON.parse(readFileSync(path, "utf8")));
  const tolerate = rest[3] ? new RegExp(rest[3]) : undefined;
  const retirements = JSON.parse(readFileSync(new URL("./retirements.json", import.meta.url), "utf8"));
  const stemKey = (key) => {
    const [file, ...names] = key.split(" > ");
    return [basename(file).replace(/\.test\.[cm]?[tj]s$/, ""), ...names].join(" > ");
  };
  const retired = new Map(retirements.filter((r) => r.oracle !== "golden").map((r) => [r.old, r.new]));
  // Round 72: a test retired to the golden corpus is covered when every case
  // it recorded is still in the corpus with recorded outputs. Its `old` is
  // the rendered name, where a test.each pattern (`%s`) matches any row.
  const corpusFile = new URL("../golden/corpus.json.gz", import.meta.url);
  const recorded = new Set();
  if (existsSync(corpusFile)) {
    for (const item of JSON.parse(gunzipSync(readFileSync(corpusFile)).toString("utf8")).cases) if (item.expected) recorded.add(item.id);
  }
  // Bun's JUnit sometimes leaves describe names out of the key, and a `%s`
  // row may hold a newline (written `&#10;`): match with and without the
  // describe chain, and let a placeholder span lines.
  const namePattern = (text) => new RegExp("^" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%[sdjoip#]/g, "[\\s\\S]*")
    .replace(/\\\$\\\{[^}]*\\\}/g, "[\\s\\S]*").replace(/\\\$[a-zA-Z_]\w*/g, "[\\s\\S]*") + "$");
  const golden = retirements.filter((r) => r.oracle === "golden").map((r) => {
    const parts = r.old.split(" > ");
    return { ...r, patterns: [namePattern(r.old), namePattern([parts[0], parts[parts.length - 1]].join(" > "))] };
  });
  const candStems = new Set(Object.keys(cand).map(stemKey));
  const candFiles = new Set(Object.keys(cand));
  const losses = [];
  for (const [key, { assertions, count }] of Object.entries(base)) {
    const now = cand[key];
    if (now && now.count >= count && (now.assertions >= assertions || tolerate?.test(key))) continue;
    const rendered = stemKey(key).replace(/&#10;/g, "\n").replace(/ > \s+/g, " > ");
    const goldenRetirement = now ? undefined : golden.find((r) => r.patterns.some((pattern) => pattern.test(rendered)));
    if (goldenRetirement) {
      const missing = goldenRetirement.cases.filter((id) => !recorded.has(id));
      if (missing.length === 0) continue;
      losses.push(`${key}: retired to the golden corpus, but ${missing.length} of its cases are missing or unrecorded`);
      continue;
    }
    const replacement = retired.get(stemKey(key));
    if (!now && replacement !== undefined) {
      const [file, ...names] = replacement.split(" > ");
      const wanted = [file, ...names].join(" > ");
      // `new` is written `path > name` where the name may keep its test.each pattern (`%s`).
      const pattern = new RegExp("^" + wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%[sdjoip#]/g, ".*") + "$");
      if ([...candFiles].some((k) => pattern.test(k)) || [...candStems].some((k) => pattern.test(k))) continue;
      losses.push(`${key}: retired, but its replacement '${replacement}' is missing`);
      continue;
    }
    losses.push(now ? `${key}: weaker (${count}×${assertions} → ${now.count}×${now.assertions} assertions)` : `${key}: missing`);
  }
  const added = Object.keys(cand).filter((key) => !(key in base));
  for (const loss of losses) process.stdout.write(`LOSS ${loss}\n`);
  process.stdout.write(`${JSON.stringify({ base: Object.keys(base).length, cand: Object.keys(cand).length, added: added.length, losses: losses.length })}\n`);
  process.exit(losses.length ? 1 : 0);
} else {
  process.stderr.write("usage: test-inventory.mjs capture OUT.json [PATH…] | compare BASE.json CAND.json [--tolerate REGEX]\n");
  process.exit(2);
}
