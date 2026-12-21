// Round 72: the static parser that maps harvested calls to tests and decides
// what a test's body is (scripts/test-ranges.mjs). A wrong range would
// attribute a call to the wrong test or retire too much code.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
// @ts-ignore: a plain .mjs tooling module without declarations
import { loadCorpus } from "../../scripts/golden-corpus.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { caseId, chooseTokenMode, faithfulTo, harvestId, laterDate, mergeHarvest, normalizeEntry, partialHarvest, settleRecord, staleToken } from "../../scripts/golden-lib.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { extractToken, maskedFiles, maskFileKeys, normalizeIdentityTokens } from "../../scripts/golden-normalize.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { createReplay } from "../../scripts/golden-replay.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { testRanges } from "../../scripts/test-ranges.mjs";
import { ledgerIdentityDigest } from "../../src/body-manifest.js";
import { run } from "../../src/cli.js";
import { __setRecordCallForTest, currentTestHook, harvestNextTest, harvestStart } from "../golden/harvest.js";
import { archiveWrites, canonical, pinnedDate, skipOnWin32, tempDir, WIN32 } from "../kit.js";

const dir = tempDir("issuemd-golden-tools-");

test("test ranges cover test, test.each, skipIf and describe nesting, ignoring brackets in strings", () => {
  const file = join(dir, "sample.test.ts");
  writeFileSync(file, [
    'import { describe, expect, test } from "bun:test";',
    'test("plain ) ( } name", async () => {',
    '  expect(")").toBe(")"); // a ) in a comment',
    "});",
    "",
    "test.each([",
    '  ["a", 1],',
    '  ["b", 2],',
    '])("row %s", (name, n) => {',
    "  expect(`${name}${n}`).toBeTruthy();",
    "});",
    "",
    'describe("group", () => {',
    '  test.skipIf(!archiveWrites)("gated", () => {',
    "    expect(1).toBe(1);",
    "  });",
    "  for (const x of [1]) {",
    '    test(`loop ${x}`, () => {});',
    "  }",
    "});",
    "",
    // Round 75: the name is the last call of the chain, not the first `("`
    // anywhere in the statement; a comment with an unbalanced bracket in the
    // body must not move the chain off its argument list.
    'test("a name with a { brace and ( paren", () => {',
    "  // a lone ( in a comment",
    "  expect(1).toBe(1);",
    "});",
    'test.skipIf(x)("chained name", () => {',
    "  expect(1).toBe(1);",
    "});",
    "test.skipIf(x)(cond ? 'a' : 'b', () => {});",
    "",
  ].join("\n"));
  const ranges = (testRanges(file) as { start: number; end: number; name: string; head: string }[])
    .map(({ start, end, name, head }) => ({ start, end, name, head: head.trim() }));
  expect(ranges).toEqual([
    { start: 2, end: 4, name: "plain ) ( } name", head: "test(" },
    { start: 6, end: 11, name: "row %s", head: "test.each(" },
    { start: 14, end: 16, name: "gated", head: "test.skipIf(" },
    { start: 18, end: 18, name: "loop ${x}", head: "test(" },
    { start: 22, end: 25, name: "a name with a { brace and ( paren", head: "test(" },
    { start: 26, end: 28, name: "chained name", head: "test.skipIf(" },
    // A conditional name is not a literal: unknown, never a string from the body.
    { start: 29, end: 29, name: "", head: "test.skipIf(" },
  ]);
});

// Round 73 (spec §13 B1, I4): a harvest replaces the line numbers of the tests
// it saw, keeps the cases of retired tests and prunes everything else.
describe("mergeHarvest", () => {
  const inputs = (name: string) => ({ argv: ["check", `$CASE/d0/${name}.md`], dirs: 1, files: { [`d0/${name}.md`]: `blob-${name}` }, identities: {}, env: {} });
  const observed = { code: 0, stdout: "out", stderr: "err", meta: null, files: {} };
  const recorded = (name: string, sources: string[], sites: string[]) => ({
    id: caseId(inputs(name)), ...inputs(name), sources, sites, observed, expected: observed, faithful: true,
  });
  const previous = {
    version: 1,
    blobs: { "blob-live": "bGl2ZQ==", "blob-retired": "cmV0aXJlZA==", "blob-stale": "c3RhbGU=" },
    cases: [
      recorded("live", ["src/a.test.ts:10", "src/a.test.ts:20"], ["src/a.test.ts:12", "src/a.test.ts:22"]),
      recorded("retired", ["src/gone.test.ts:5"], ["src/gone.test.ts:6"]),
      recorded("stale", ["src/a.test.ts:40"], ["src/a.test.ts:41"]),
    ],
  };
  const live = new Set(["src/a.test.ts:10", "src/a.test.ts:20", "src/a.test.ts:30", "src/a.test.ts:40"]);
  const entries = [
    { normalized: inputs("live"), source: "src/a.test.ts:30", site: "src/a.test.ts:33", observed },
    { normalized: inputs("new"), source: "src/a.test.ts:40", site: "src/a.test.ts:44", observed, blobs: { "blob-new": "bmV3" } },
  ];
  const { corpus, stats } = mergeHarvest(previous, entries, new Set([caseId(inputs("retired"))]), live);
  const byName = (name: string) => corpus.cases.find((item: { id: string }) => item.id === caseId(inputs(name)));

  test("a case observed again takes the new line numbers instead of appending them", () => {
    expect(byName("live").sources).toEqual(["src/a.test.ts:30"]);
    expect(byName("live").sites).toEqual(["src/a.test.ts:33"]);
    expect(byName("live").expected).toEqual(observed);
    expect(byName("live").faithful).toBe(true);
  });

  test("an unobserved case a retirement names is kept with its sources unchanged", () => {
    expect(byName("retired")).toEqual(previous.cases[1]);
  });

  // Round 74 (spec §10 M8, controller ruling): a retired test no longer
  // exists, so whatever a live call adds to its case is noise or loss.
  test("a retired case observed again by a live test stays byte-identical", () => {
    const conflicting = { ...observed, stderr: "other" };
    const again = [
      { normalized: inputs("retired"), source: "src/a.test.ts:30", site: "src/a.test.ts:31", observed, blobs: { "blob-retired": "Y2hhbmdlZA==" } },
      { normalized: inputs("retired"), source: "src/a.test.ts:40", site: "src/a.test.ts:41", observed: conflicting },
    ];
    for (const partial of [false, true]) {
      const merged = mergeHarvest(previous, again, new Set([caseId(inputs("retired"))]), live, { partial });
      expect(merged.corpus.cases.find((item: { id: string }) => item.id === caseId(inputs("retired")))).toEqual(previous.cases[1]);
      expect(merged.corpus.blobs["blob-retired"]).toBe(previous.blobs["blob-retired"]);
      expect(merged.stats.reattributed).toBe(0);
    }
  });

  // Round 17: the fields only the test retirement tools read are dropped.
  test("a corpus that still carries retiredLive or sourcesStale loses them on the next harvest", () => {
    const old = { ...previous, retiredLive: { x: { sources: [], sites: [] } }, sourcesStale: true };
    for (const partial of [false, true]) {
      const merged = mergeHarvest(old, entries, new Set([caseId(inputs("retired"))]), live, { partial }).corpus;
      expect("retiredLive" in merged || "sourcesStale" in merged).toBe(false);
    }
  });

  test("an unobserved case no retirement names is pruned, with its blobs", () => {
    expect(byName("stale")).toBeUndefined();
    expect(Object.keys(corpus.blobs).sort()).toEqual(["blob-live", "blob-new", "blob-retired"]);
    expect(stats).toEqual({ kept: 2, pruned: 1, unseen: 0, reattributed: 1 });
  });

  test("a new case enters unrecorded", () => {
    const item = byName("new");
    expect(item.sources).toEqual(["src/a.test.ts:40"]);
    expect(item.observed).toEqual(observed);
    expect(item.expected).toBeUndefined();
    expect(corpus.cases.length).toBe(3);
  });

  test("old locations of deleted tests and files survive a re-attribution", () => {
    const old = { ...previous, cases: [recorded("live", ["src/gone.test.ts:5", "src/a.test.ts:10"], ["src/gone.test.ts:6", "src/a.test.ts:12"])] };
    const merged = mergeHarvest(old, [entries[0]!], new Set(), live).corpus.cases[0];
    expect(merged.sources).toEqual(["src/a.test.ts:30", "src/gone.test.ts:5"]);
    expect(merged.sites).toEqual(["src/a.test.ts:33", "src/gone.test.ts:6"]);
  });

  test("a case found again under its id keeps the inputs its outputs were recorded from", () => {
    const moved = { ...entries[0]!, id: caseId(inputs("live")), normalized: { ...inputs("live"), argv: ["check", "$CASE/d0/other.md"] }, volatile: true };
    const merged = mergeHarvest(previous, [moved], new Set(), live).corpus.cases[0];
    expect(merged.argv).toEqual(inputs("live").argv);
    expect(merged.volatile).toBe(true);
  });

  // Controller review of Task 2 (b): a volatile case is compared too, with
  // its random names masked, instead of not at all.
  describe("a volatile case compares its observations with random names masked", () => {
    const named = (random: string, stdout = `wrote 2-1796750715392-${random}.body`) => ({
      ...observed, stdout: `raw ${random} ${stdout}`, files: { [`d0/2-1796750715392-${random}.body`]: "x" },
      masked: { ...observed, stdout: "wrote 2-<TIME>-<RANDOM>.body", files: { "d0/2-<TIME>-<RANDOM>.body": "x" } },
    });
    const stored = { ...recorded("live", [], []), volatile: true, observed: named("abc123xyz9"), expected: named("abc123xyz9") };
    const base = { ...previous, cases: [stored] };
    const again = (observation: object) => ({ ...entries[0]!, id: stored.id, observed: observation, volatile: true });

    test("another random name in the same scenario is faithful and no conflict", () => {
      const merged = mergeHarvest(base, [again(named("q9w8e7r6t5")), again(named("z1y2x3w4v5"))], new Set(), live).corpus.cases[0];
      expect(merged.observed).toEqual(named("q9w8e7r6t5"));
      expect(merged.observedConflict).toBeUndefined();
      expect(merged.faithful).toBe(true);
    });

    test("a different scenario under the mask is a conflict, and unfaithful", () => {
      const other = { ...named("q9w8e7r6t5"), masked: { ...named("q9w8e7r6t5").masked, stdout: "refused" } };
      const conflict = mergeHarvest(base, [again(named("q9w8e7r6t5")), again(other)], new Set(), live).corpus.cases[0];
      expect(conflict.observedConflict).toBe(true);
      expect(conflict.faithful).toBe(false);
      expect(mergeHarvest(base, [again(other)], new Set(), live).corpus.cases[0].faithful).toBe(false);
    });
  });

  test("a changed observation recomputes faithful", () => {
    const changed = { ...entries[0]!, observed: { ...observed, stdout: "other" } };
    expect(mergeHarvest(previous, [changed], new Set(), live).corpus.cases.find((item: { id: string }) => item.id === caseId(inputs("live"))).faithful).toBe(false);
  });

  // Round 73 final review (Minor 1): `harvest --tests <subset>` saw only some
  // test files, so it must not delete what the other files observed.
  describe("a partial harvest prunes nothing it did not see", () => {
    const other = recorded("other", ["src/b.test.ts:7"], ["src/b.test.ts:8"]);
    const both = { ...previous, cases: [...previous.cases, other, recorded("shared", ["src/a.test.ts:10", "src/b.test.ts:7"], ["src/a.test.ts:12", "src/b.test.ts:8"])] };
    const liveBoth = new Set([...live, "src/b.test.ts:7"]);
    const seen = [...entries, { normalized: inputs("shared"), source: "src/a.test.ts:30", site: "src/a.test.ts:33", observed }];
    const { corpus: partial, stats: partialStats } = mergeHarvest(both, seen, new Set([caseId(inputs("retired"))]), liveBoth, { partial: true });
    const find = (name: string) => partial.cases.find((item: { id: string }) => item.id === caseId(inputs(name)));

    test("unseen cases stay untouched, with their blobs", () => {
      expect(find("stale")).toEqual(previous.cases[2]);
      expect(find("other")).toEqual(other);
      expect(Object.keys(partial.blobs)).toContain("blob-stale");
      expect(partialStats).toEqual({ kept: 3, pruned: 0, unseen: 2, reattributed: 2 });
    });

    test("a seen case keeps the sources of files the run did not observe", () => {
      expect(find("shared").sources).toEqual(["src/a.test.ts:30", "src/b.test.ts:7"]);
      expect(find("shared").sites).toEqual(["src/a.test.ts:33", "src/b.test.ts:8"]);
    });

    test("the same corpus harvested in full prunes them", () => {
      const full = mergeHarvest(both, seen, new Set([caseId(inputs("retired"))]), liveBoth).corpus;
      expect(full.cases.map((item: { id: string }) => item.id)).not.toContain(caseId(inputs("other")));
      expect(full.cases.find((item: { id: string }) => item.id === caseId(inputs("shared"))).sources).toEqual(["src/a.test.ts:30"]);
    });

    test("only the default --tests is a full harvest", () => {
      expect(partialHarvest(undefined)).toBe(false);
      expect(partialHarvest("tests")).toBe(false);
      for (const subset of ["src", "src tests", "src/write", "tests src", "src tests extra"]) expect(partialHarvest(subset), subset).toBe(true);
    });
  });
});

// Controller review of Task 2 (a): `record` never drops or overwrites the
// expectation of a case scripts/retirements.json names.
describe("settleRecord", () => {
  const out = (stdout: string, legacy?: string) => ({ code: 0, stdout, stderr: "", meta: null, files: {}, ...(legacy ? { legacy: { code: 0, stdout: legacy, stderr: "", meta: null, files: {} } } : {}) });
  const item = { expected: out("old") };

  test("a live case is recorded when deterministic and loses its expectation when not", () => {
    expect(settleRecord(item, out("new"), out("new"), false)).toEqual({ expected: out("new") });
    expect(settleRecord(item, out("a"), out("b"), false)).toEqual({ nondeterministic: true });
  });

  test("a retired case keeps its expectation when the replays disagree or differ from it", () => {
    expect(settleRecord(item, out("a"), out("b"), true)).toEqual({ keep: true, alarm: "nondeterministic" });
    expect(settleRecord(item, out("new", "changed"), out("new", "changed"), true)).toEqual({ keep: true, alarm: "differs" });
  });

  test("a retired case is re-recorded when it replays the same, or only its normalization changed", () => {
    expect(settleRecord(item, out("old"), out("old"), true)).toEqual({ expected: out("old") });
    expect(settleRecord(item, out("new", "old"), out("new", "old"), true)).toEqual({ expected: out("new", "old"), renormalized: true });
  });
});

// Controller review of Task 2 (c): two names that mask alike both stay.
test("maskFileKeys keeps colliding masked names apart, independent of the random names", () => {
  const a = maskFileKeys({ "d0/1-abc123xyz9.body": "h2", "d0/1-q9w8e7r6t5.body": "h1", "d0/x.md": "h3" });
  const b = maskFileKeys({ "d0/1-zz99yy88xx.body": "h1", "d0/1-k7k7k7k7k7.body": "h2", "d0/x.md": "h3" });
  expect(a).toEqual({ "d0/1-<RANDOM>.body": "h1", "d0/1-<RANDOM>.body#2": "h2", "d0/x.md": "h3" });
  expect(b).toEqual(a);
});

// Task 3 review Minor 3: masked views compare canonically, in the code-unit
// order every other view sorts its files in.
test("maskedFiles sorts masked names in code-unit order", () => {
  const files = { "d0/a_b.md": "h1", "d0/B.md": "h2", "d0/_x.md": "h3", "d0/1-abc123xyz9.body": "h4", "d0/Z-q9w8e7r6t5.md": "h5" };
  const masked = maskedFiles(files);
  expect(Object.keys(masked)).toEqual(["d0/1-<RANDOM>.body", "d0/B.md", "d0/Z-<RANDOM>.md", "d0/_x.md", "d0/a_b.md"]);
  expect(Object.keys(masked)).toEqual(Object.keys(masked).sort());
  expect(JSON.stringify(maskedFiles(Object.fromEntries(Object.entries(files).reverse())))).toBe(JSON.stringify(masked));
});

test("laterDate replays a pinned date a year later and anything else on another date", () => {
  expect(laterDate({})).toBe("2027-03-15");
  expect(laterDate({ ISSUEMD_TEST_DATE: "2026-12-03" })).toBe("2027-12-03");
  expect(laterDate({ ISSUEMD_TEST_DATE: "2028-02-29" })).toBe("2029-02-28");
  expect(laterDate({ ISSUEMD_TEST_DATE: "soon" })).toBe("2027-03-15");
});

// Spec §13 B1: a retired test's cases are its only oracle.
test("every retired case is still recorded", () => {
  const corpus = loadCorpus();
  const recordedIds = new Set(corpus.cases.filter((item: { expected?: unknown; faithful?: boolean; nondeterministic?: boolean }) => item.expected && item.faithful && !item.nondeterministic).map((item: { id: string }) => item.id));
  const retirements = JSON.parse(readFileSync(join(import.meta.dir, "../../scripts/retirements.json"), "utf8")) as { cases?: string[] }[];
  const missing = retirements.flatMap((entry) => entry.cases ?? []).filter((id) => !recordedIds.has(id));
  expect(missing).toEqual([]);
});

// Round 73: two runs of the same test must find the same case. The temporary
// directories differ, and with them identity digests and apply tokens.
describe("harvestId", () => {
  const run = (tmp: string, identity: string, token: string, origin: string, random = "abc123xyz9") => {
    const dir = `${tmp}/issuemd-x-${tmp.slice(-6)}`;
    const manifest = JSON.stringify({ file: `${dir}/a.md`, elsewhere: `${tmp}/issuemd-y-${tmp.slice(-6)}/b.md` });
    const blobs = { m: Buffer.from(manifest).toString("base64"), b: Buffer.from("body").toString("base64") };
    const entry = { dirs: [dir], tokens: [origin] };
    const normalized = {
      argv: ["close", "$CASE/d0/a.md", "--criteria-manifest", "$CASE/d0/m.json", "--body-file", `$CASE/d0/2-1796750715392-${random}.body`, "--if-plan", token],
      dirs: 1, files: { "d0/m.json": "m", [`d0/2-1796750715392-${random}.body`]: "b" }, identities: { "d0/a.md": identity }, env: {},
    };
    return harvestId(entry, normalized, blobs, [tmp]);
  };
  const v2 = (hash: string) => `v2:2026-12-01:${hash.repeat(64 / hash.length)}`;

  test("temporary paths, identities, token hashes and random names do not move the id", () => {
    const a = run("/tmp/AAAAAA", "1111111111111111", v2("ab"), "issued", "abc123xyz9");
    const b = run("/tmp/BBBBBB", "2222222222222222", v2("cd"), "issued", "q9w8e7r6t5");
    expect(b.id).toBe(a.id);
    expect(a.volatile).toBe(true);
  });

  test("an issued token and a foreign one are different cases, and so are dates and S-I shapes", () => {
    const issued = run("/tmp/AAAAAA", "1111111111111111", v2("ab"), "issued").id;
    expect(run("/tmp/AAAAAA", "1111111111111111", v2("ab"), "foreign").id).not.toBe(issued);
    expect(run("/tmp/AAAAAA", "1111111111111111", v2("ab").replace("2026-12-01", "2026-12-02"), "issued").id).not.toBe(issued);
    const unchanged = (token: string) => run("/tmp/AAAAAA", "1111111111111111", token, "issued").id;
    expect(unchanged("9982ff0f21b60ba4-1111111111111111e3b0c44298fc1c14")).toBe(unchanged("9982ff0f21b60ba4-1111111111111111e3b0c44298fc1c99"));
    expect(unchanged("9982ff0f21b60ba4-1111111111111111")).not.toBe(unchanged("9982ff0f21b60ba4-1111111111111111e3b0c44298fc1c14"));
    // A token for another file (its identity is none of the case's ledgers) is another case.
    expect(unchanged("9982ff0f21b60ba4-2222222222222222e3b0c44298fc1c14")).not.toBe(unchanged("9982ff0f21b60ba4-1111111111111111e3b0c44298fc1c14"));
    expect(unchanged("9982ff0f21b60ba4-2222222222222222e3b0c44298fc1c14")).toBe(unchanged("9982ff0f21b60ba4-3333333333333333e3b0c44298fc1c99"));
  });

  test("a case with nothing to mask keeps its plain caseId", () => {
    const bytes = Buffer.from("# x\n");
    const key = createHash("sha256").update(bytes).digest("hex");
    const normalized = { argv: ["check", "$CASE/d0/x.md"], dirs: 1, files: { "d0/x.md": key }, identities: { "d0/x.md": "1111111111111111" }, env: {} };
    expect(harvestId({ dirs: ["/tmp/AAAAAA/d"] }, normalized, { [key]: bytes.toString("base64") }, ["/tmp/AAAAAA"])).toEqual({ id: caseId(normalized), volatile: false });
  });
});

// Spec §13 B2: apply tokens hash the ledger's identity (its real path and its
// directory's dev/ino), so a preview's outputs differ in every directory. The
// harvester and the replay worker rewrite those segments, and only those.
describe("normalizeIdentityTokens", () => {
  const reviewed = canonical.replace("## 附录\n", "## 复核记录\n\n第一段。\n\n### 2026-11-01\n\n- a\n\n## 附录\n");
  let next = 0;
  /** Run `args(dir, file)` in a fresh directory, as the harvester and worker see it. */
  const preview = async (args: (dir: string, file: string) => string[]) => {
    const dir = join(dir0, `case-${++next}`);
    mkdirSync(dir);
    const file = join(dir, "x.md");
    writeFileSync(file, reviewed);
    writeFileSync(join(dir, "n.txt"), "reviewed note\n");
    const argv = args(dir, file);
    const result = await run(argv);
    expect(result.code, result.stderr).toBe(0);
    const identity = ledgerIdentityDigest(file);
    const plain = (text: string) => text.replaceAll(realpathSync(dir), "$CASE").replaceAll(dir, "$CASE").replaceAll(identity, "<ID:0>");
    const text = plain(`${result.stdout}\n${result.stderr}\n${JSON.stringify(result.meta ?? null)}`);
    return { text, normalized: normalizeIdentityTokens(text, argv.map(plain)) as string };
  };
  const dir0 = join(dir, "identity");
  mkdirSync(dir0);
  const twice = async (args: (dir: string, file: string) => string[]) => [await preview(args), await preview(args)] as const;

  const producers: [string, (dir: string, file: string) => string[], RegExp][] = [
    ["close --note-file", (d, f) => ["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--dry-run"], /v2:\d{4}-\d{2}-\d{2}:<PLAN2>/],
    ["close --json", (_, f) => ["close", f, "2", "--status", "已修", "--note", "x", "--dry-run", "--json"], /v2:\d{4}-\d{2}-\d{2}:<PLAN2>/],
    ["compact", (_, f) => ["compact", f, "--section", "复核记录", "--dry-run"], /v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:<PLAN3>/],
    ["expunge --to", (d, f) => ["expunge", f, "5", "--to", join(d, "rows.md"), "--dry-run", "--json"], /[0-9a-f]{16}-<ID:0>[0-9a-f]{16}<OPDIG>/],
  ];
  for (const [name, args, placeholder] of producers) {
    test.skipIf(!archiveWrites && name !== "expunge --to" || skipOnWin32(WIN32.golden))(`${name}: two directories print the same normalized preview`, async () => {
      const [a, b] = await twice(args);
      expect(a.text).not.toBe(b.text);
      expect(a.normalized).toMatch(placeholder);
      expect(a.normalized).toBe(b.normalized);
    });
  }

  test.skipIf(skipOnWin32(WIN32.golden))("an operation without a path keeps its S-I token whole: it is the same in every directory", async () => {
    const [a, b] = await twice((_, f) => ["status", f, "2", "观察", "--dry-run", "--json"]);
    expect(a.text).toMatch(/"ifUnchanged":"[0-9a-f]{16}-<ID:0>[0-9a-f]{32}"/);
    expect(a.text).toBe(b.text);
    expect(a.normalized).toBe(a.text);
  });

  test("v1 tokens, dates, payloads, S, inputs and longer hashes stay", () => {
    const hash = "ab".repeat(32);
    const text = [
      `plan: v1:${hash}`, `note-sha256: ${hash}`, "snapshot: 9982ff0f21b60ba4", `sha 9982ff0f21b60ba4-${hash}`,
      `v2:2026-12-08:${hash}`, `v3:2026-12-09:eyJ-_x:${hash}`, `S-I 9982ff0f21b60ba4-<ID:0>${"1".repeat(16)}${"2".repeat(16)}`,
    ].join("\n");
    const expunge = ["expunge", "$CASE/d0/x.md", "5", "--to", "$CASE/d0/rows.md"];
    expect((normalizeIdentityTokens(text, expunge) as string).split("\n")).toEqual([
      `plan: v1:${hash}`, `note-sha256: ${hash}`, "snapshot: 9982ff0f21b60ba4", `sha 9982ff0f21b60ba4-${hash}`,
      "v2:2026-12-08:<PLAN2>", "v3:2026-12-09:eyJ-_x:<PLAN3>", `S-I 9982ff0f21b60ba4-<ID:0>${"1".repeat(16)}<OPDIG>`,
    ]);
    // Without a path in the operation, S-I stays; so does a token glued to a longer hash.
    expect((normalizeIdentityTokens(text, ["status", "$CASE/d0/x.md", "2", "观察"]) as string).split("\n")[6]).toBe(`S-I 9982ff0f21b60ba4-<ID:0>${"1".repeat(16)}${"2".repeat(16)}`);
    expect(normalizeIdentityTokens(`v2:2026-12-08:${hash}0`)).toBe(`v2:2026-12-08:${hash}0`);
  });

  for (const [version, geometry] of [["r3", "303"], ["r4", "5-19"]] as const) {
    test(`${version} masks the path-bound digest but preserves the reviewed geometry`, () => {
      const guard = `9982ff0f21b60ba4-${"1".repeat(48)}`;
      const token = `${guard}-${version}-2026-12-15-${"a".repeat(64)}-${geometry}`;
      expect(normalizeIdentityTokens(token, ["body", "x.md", "2", "--append"])).toBe(`${guard}-${version}-2026-12-15-<EFFECT>-${geometry}`);
      expect(extractToken([`(add --if-unchanged ${token})`], "--if-unchanged", token)).toBe(token);
    });
  }

  test("masks the version of `--version` and nothing else (round 74 I7)", () => {
    expect(normalizeIdentityTokens("0.2.0 (build: $BUILD/src)\n", ["--version"])).toBe("<VERSION> (build: $BUILD/src)\n");
    expect(normalizeIdentityTokens("0.1.0 (build: $BUILD/src)\n", ["--json", "--version"])).toBe("<VERSION> (build: $BUILD/src)\n");
    // An option value before the flag: the CLI still prints the version line.
    expect(normalizeIdentityTokens("0.1.0 (build: x)\n", ["--title", "x", "--version"])).toBe("<VERSION> (build: x)\n");
    // Other output of a call with --version, and calls without it, stay.
    expect(normalizeIdentityTokens("issuemd list: …\n", ["list", "--version", "--bogus"])).toBe("issuemd list: …\n");
    expect(normalizeIdentityTokens("see 0.1.0 (build: x)\n", ["--version"])).toBe("see 0.1.0 (build: x)\n");
    expect(normalizeIdentityTokens("0.1.0 (build: x)\n", ["--help"])).toBe("0.1.0 (build: x)\n");
    const source = "ab".repeat(20);
    for (const witness of [`${source} clean`, `${source} dirty`, "unknown"]) {
      expect(normalizeIdentityTokens(`0.2.0 (build: $BUILD/src) (source: ${witness})\n`, ["--version"]))
        .toBe("<VERSION> (build: $BUILD/src) (source: <SOURCE>)\n");
    }
    expect(normalizeIdentityTokens("0.2.0 (build: x) (source: malformed)\n", ["--version"]))
      .toBe("<VERSION> (build: x) (source: malformed)\n");
  });
});

// Round 73 §4.4, §13 I1/I2: a token apply is replayed after its test's own
// preview (the producer), rerun in the consumer's sandbox, with the token
// rebound to what the rerun printed.
describe("session replay", () => {
  const hash = "ab".repeat(32);
  const v2 = `v2:2026-12-08:${hash}`;
  const si = `9982ff0f21b60ba4-${"1".repeat(48)}`;

  test("extractToken takes the one token of the original's shape after the flag, a plan: line or a JSON field", () => {
    const close = `plan: ${v2}\nsnapshot: 9982ff0f21b60ba4 (apply exactly this preview: add --if-plan ${v2})\nnext: issuemd close x.md 2 --if-plan ${v2}\n`;
    expect(extractToken([close, ""], "--if-plan", `v2:2026-12-01:${"cd".repeat(32)}`)).toBe(v2);
    expect(extractToken([`{"plan":"${v2}"}`], "--if-plan", v2)).toBe(v2);
    expect(extractToken([`(add --if-unchanged ${si})`], "--if-unchanged", si)).toBe(si);
    // Two different tokens: not unique.
    expect(extractToken([close, `plan: v2:2026-12-08:${"cd".repeat(32)}`], "--if-plan", v2)).toBeUndefined();
    // A bare S (content only) is never rebound; neither is another shape.
    expect(extractToken([close], "--if-plan", "9982ff0f21b60ba4")).toBeUndefined();
    expect(extractToken(["--if-unchanged 9982ff0f21b60ba4"], "--if-unchanged", "9982ff0f21b60ba4")).toBeUndefined();
    expect(extractToken([close], "--if-plan", `v1:${hash}`)).toBeUndefined();
  });

  test("staleToken: an --if-plan without tokenFrom stays unretirable; one with tokenFrom does not", () => {
    const item = { argv: ["close", "$CASE/d0/x.md", "2", "--if-plan", v2], identities: { "d0/x.md": "1111111111111111" } };
    expect(staleToken(item)).toBe(true);
    expect(staleToken({ ...item, tokenFrom: { flag: "--if-plan", producer: { argv: ["close", "$CASE/d0/x.md", "2", "--dry-run"], files: {} } } })).toBe(false);
    expect(staleToken({ ...item, argv: ["status", "$CASE/d0/x.md", "2", "观察", "--if-unchanged", `9982ff0f21b60ba4-1111111111111111${"2".repeat(32)}`] })).toBe(false);
    expect(staleToken({ ...item, argv: ["status", "$CASE/d0/x.md", "2", "观察", "--if-unchanged", `9982ff0f21b60ba4-${"3".repeat(48)}`] })).toBe(true);
  });

  const root = join(dir, "session");
  mkdirSync(root);
  let sessions = 0;
  const HOOK = Symbol.for("issuemd.harvest");
  const PINNED = { ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: "2026-12-08" };
  const replay = createReplay({ run, ledgerIdentityDigest, buildDir: realpathSync(join(import.meta.dir, "../..")) });

  /**
   * Run `body(call, dir, file)` as one harvested test: `call(argv)` runs the
   * CLI with the harvest hook of tests/golden/harvest.ts (any outer harvest
   * is paused) and the cases come back as golden.mjs would store them.
   */
  const session = async (body: (call: (argv: string[]) => Promise<{ code: number; stdout: string; stderr: string }>, dir: string, file: string) => Promise<void>, fixture = "") => {
    const caseDir = join(root, `s${++sessions}`);
    const out = join(root, `out${sessions}`);
    mkdirSync(caseDir);
    mkdirSync(out);
    const file = join(caseDir, "x.md");
    if (fixture) copyFileSync(join(import.meta.dir, "../../fixtures", fixture), file);
    else writeFileSync(file, canonical);
    writeFileSync(join(caseDir, "n.txt"), "reviewed note\n");
    const saved = Object.fromEntries(["ISSUEMD_GOLDEN_HARVEST", ...Object.keys(PINNED)].map((key) => [key, process.env[key]]));
    const hook = (globalThis as Record<symbol, unknown>)[HOOK];
    delete (globalThis as Record<symbol, unknown>)[HOOK];
    Object.assign(process.env, PINNED, { ISSUEMD_GOLDEN_HARVEST: out });
    harvestNextTest();
    try {
      await body(async (argv) => {
        const done = harvestStart(argv, new Error().stack);
        const result = await run(argv);
        done(result);
        return result;
      }, caseDir, file);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      if (hook) (globalThis as Record<symbol, unknown>)[HOOK] = hook;
    }
    const lines = readFileSync(join(out, `${process.pid}.jsonl`), "utf8").split("\n").filter(Boolean);
    return lines.map((line) => {
      const entry = JSON.parse(line);
      // A skipped call comes back as its reason (Task 5: cwd-outside).
      if (entry.skip) return { skip: entry.skip as string, item: undefined as unknown as Record<string, any>, blobs: {} as Record<string, string> };
      const blobs: Record<string, string> = {};
      const normalized = normalizeEntry(entry, blobs);
      const { id, volatile } = harvestId(entry, normalized, blobs);
      return { item: { id, ...normalized, ...(volatile ? { volatile } : {}), observed: entry.observed }, blobs };
    });
  };
  /** Replay a case as the worker does, with the outer harvest paused. */
  const replayed = async ({ item, blobs }: { item: Record<string, unknown>; blobs: Record<string, string> }, extraEnv = {}) => {
    const hook = (globalThis as Record<symbol, unknown>)[HOOK];
    delete (globalThis as Record<symbol, unknown>)[HOOK];
    try {
      return await replay(item, blobs, extraEnv);
    } finally {
      if (hook) (globalThis as Record<symbol, unknown>)[HOOK] = hook;
    }
  };

  test.skipIf(skipOnWin32(WIN32.golden))("a replay asked for the full view returns the normalized text that the hashes cover", async () => {
    const [{ item, blobs }] = await session(async (call, _d, f) => {
      await call(["status", f, "2", "观察"]);
    }) as unknown as [{ item: Record<string, any>; blobs: Record<string, string> }];
    const hook = (globalThis as Record<symbol, unknown>)[HOOK];
    delete (globalThis as Record<symbol, unknown>)[HOOK];
    try {
      const result: Record<string, any> = await replay(item, blobs, {}, { full: true });
      const sha = (text: string) => createHash("sha256").update(text).digest("hex");
      expect(result.full.code).toBe(result.code);
      expect(sha(result.full.stderr)).toBe(result.stderr);
      expect(result.full.stderr).toContain("$CASE/d0/x.md");
      expect(sha(result.full.files["d0/x.md"])).toBe(result.files["d0/x.md"]);
      expect(result.full.files["d0/x.md"]).toContain("| 2 | 观察 |");
      expect((await replay(item, blobs) as Record<string, any>).full).toBeUndefined();
    } finally {
      if (hook) (globalThis as Record<symbol, unknown>)[HOOK] = hook;
    }
  });

  test.skipIf(!archiveWrites)("a close --note-file preview then its --if-plan apply: the apply binds to the preview and replays faithfully", async () => {
    const cases = await session(async (call, d, f) => {
      const preview = await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--dry-run"]);
      const token = /plan: (\S+)/.exec(preview.stderr)![1]!;
      expect((await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--if-plan", token])).code).toBe(0);
    });
    expect(cases.length).toBe(2);
    const [producer, consumer] = cases as [{ item: Record<string, any>; blobs: Record<string, string> }, { item: Record<string, any>; blobs: Record<string, string> }];
    expect(producer.item.tokenFrom).toBeUndefined();
    expect(consumer.item.tokenFrom).toEqual({
      flag: "--if-plan",
      producer: { argv: ["close", "$CASE/d0/x.md", "2", "--status", "已修", "--note-file", "$CASE/d0/n.txt", "--dry-run"], files: { "d0/n.txt": expect.any(String), "d0/x.md": expect.any(String) } },
    });
    const result = await replayed(consumer);
    expect(result.code).toBe(0);
    expect(faithfulTo(consumer.item, result)).toBe(true);
    // Deterministic: a second replay (a new directory, a new token) is the same.
    expect(JSON.stringify({ ...(await replayed(consumer)), excerpt: undefined })).toBe(JSON.stringify({ ...result, excerpt: undefined }));
  });

  test.skipIf(skipOnWin32(WIN32.golden))("a tampered token and a token no preview of this test printed bind to nothing", async () => {
    const cases = await session(async (call, _d, f) => {
      const preview = await call(["status", f, "2", "观察", "--dry-run"]);
      const token = /--if-unchanged (\S+)$/m.exec(preview.stderr)![1]!;
      await call(["status", f, "2", "观察", "--if-unchanged", token.slice(0, -1) + (token.endsWith("0") ? "1" : "0")]);
      harvestNextTest();
      await call(["status", f, "2", "观察", "--if-unchanged", token]);
    });
    expect(cases.map(({ item }) => item.tokenFrom)).toEqual([undefined, undefined, undefined]);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("a status --if-unchanged apply binds to its preview and replays faithfully on every platform", async () => {
    const cases = await session(async (call, _d, f) => {
      const preview = await call(["status", f, "2", "观察", "--dry-run", "--json"]);
      await call(["status", f, "2", "观察", "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    });
    const consumer = cases[1]!;
    expect((consumer.item.tokenFrom as { flag: string }).flag).toBe("--if-unchanged");
    const result = await replayed(consumer);
    expect(result.code).toBe(0);
    expect(faithfulTo(consumer.item, result)).toBe(true);
  });

  test.skipIf(!archiveWrites)("a file the preview creates (adopt --report) is deleted before the apply runs", async () => {
    const cases = await session(async (call, d, f) => {
      const report = join(d, "r.md");
      const preview = await call(["adopt", f, "--dry-run", "--report", report]);
      const token = /--if-unchanged ([0-9a-f-]+)/.exec(preview.stderr)![1]!;
      rmSync(report);
      expect((await call(["adopt", f, "--if-unchanged", token])).code).toBe(0);
    }, "cafe-shaped.md");
    const consumer = cases[1]!;
    expect(consumer.item.tokenFrom).toBeDefined();
    const result = await replayed(consumer);
    expect(result.code).toBe(0);
    expect(Object.keys(result.files).some((name) => name.endsWith("r.md"))).toBe(false);
    expect(faithfulTo(consumer.item, result)).toBe(true);
  });

  // Task 4 review I1: rerun on changed inputs, the preview would print a fresh
  // token and the replay would check less than the test's stale token did.
  test.skipIf(!archiveWrites)("a test that edits the ledger after its preview binds to nothing: its --if-plan stays unretirable", async () => {
    const cases = await session(async (call, d, f) => {
      const preview = await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--dry-run"]);
      const token = /plan: (\S+)/.exec(preview.stderr)![1]!;
      writeFileSync(f, readFileSync(f, "utf8").replace("侧栏固定 240px", "侧栏固定 260px"));
      expect((await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--if-plan", token])).code).not.toBe(0);
    });
    const consumer = cases[1]!;
    expect(consumer.item.tokenFrom).toBeUndefined();
    expect(staleToken(consumer.item)).toBe(true);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("an input edited after the preview whose apply is refused either way (another file) binds to nothing", async () => {
    const cases = await session(async (call, d, f) => {
      const body = join(d, "b.md");
      const copy = join(d, "copy.md");
      writeFileSync(body, "**现象**：甲。\n\n**验收判据**：乙。\n");
      copyFileSync(f, copy);
      const preview = await call(["new", f, "--title", "新条目", "--body-file", body, "--dry-run", "--json"]);
      writeFileSync(body, "**现象**：改过。\n\n**验收判据**：乙。\n");
      const refused = await call(["new", copy, "--title", "新条目", "--body-file", body, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
      expect(refused.code).toBe(4);
      expect(refused.stderr).toContain("another file");
    });
    const consumer = cases[1]!;
    expect(consumer.item.tokenFrom).toBeUndefined();
    expect(staleToken(consumer.item)).toBe(true);
    // The round-72 replay still pins the refusal.
    expect(faithfulTo(consumer.item, await replayed(consumer))).toBe(true);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("the literal token wins: an unbound replay that is faithful and rebindable is chosen over the bound one", async () => {
    const cases = await session(async (call, _d, f) => {
      const preview = await call(["status", f, "2", "观察", "--dry-run", "--json"]);
      await call(["status", f, "2", "观察", "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    });
    const consumer = cases[1]!;
    const tried: string[] = [];
    const { mode, replays } = await chooseTokenMode(consumer.item, async (tokenMode: string) => {
      tried.push(tokenMode);
      const item = { ...consumer, item: { ...consumer.item, tokenMode } };
      return [await replayed(item), await replayed(item)];
    });
    expect(mode).toBe("unbound");
    expect(tried).toEqual(["unbound"]);
    expect(faithfulTo(consumer.item, replays[0])).toBe(true);
    expect(staleToken({ ...consumer.item, tokenMode: "unbound" })).toBe(false);
    // An unbound --if-plan stays unretirable (spec §13 I2), so a faithful bound replay is preferred to it.
    expect(staleToken({ ...consumer.item, argv: ["close", "$CASE/d0/x.md", "2", "--if-plan", v2], tokenMode: "unbound" })).toBe(true);
  });

  test.skipIf(!archiveWrites)("an --if-plan apply whose bound replay is faithful records bound", async () => {
    const cases = await session(async (call, d, f) => {
      const preview = await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--dry-run"]);
      await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--if-plan", /plan: (\S+)/.exec(preview.stderr)![1]!]);
    });
    const consumer = cases[1]!;
    const { mode } = await chooseTokenMode(consumer.item, async (tokenMode: string) => {
      const item = { ...consumer, item: { ...consumer.item, tokenMode } };
      return [await replayed(item), await replayed(item)];
    });
    expect(mode).toBe("bound");
  });

  // Task 4 review MINOR 1: no rerun outside the sandbox.
  test.skipIf(skipOnWin32(WIN32.golden))("a preview path the templating leaves absolute drops the binding", () => {
    const entry = {
      argv: ["status", "/tmp/AAAAAA/x.md", "2", "观察", "--if-unchanged", si], cwd: "/tmp/AAAAAA", dirs: ["/tmp/AAAAAA"],
      files: { "/tmp/AAAAAA/x.md": Buffer.from("# x\n").toString("base64") }, identities: {}, env: {},
      tokenFrom: { flag: "--if-unchanged", producer: { argv: ["status", "/tmp/AAAAAA/x.md", "2", "观察", "--dry-run"], cwd: "/tmp/AAAAAA", named: ["/tmp/AAAAAA/x.md"] } },
    };
    expect(normalizeEntry(entry, {}).tokenFrom.producer.argv).toEqual(["status", "$CASE/d0/x.md", "2", "观察", "--dry-run"]);
    const gone = { ...entry, tokenFrom: { ...entry.tokenFrom, producer: { ...entry.tokenFrom.producer, argv: ["status", "/tmp/AAAAAA/x.md", "2", "--report", "/tmp/GONE/r.md", "--dry-run"] } } };
    expect(normalizeEntry(gone, {}).tokenFrom).toBeUndefined();
    expect(normalizeEntry({ ...gone, tokenFrom: { ...gone.tokenFrom, producer: { ...gone.tokenFrom.producer, argv: ["status", "/tmp/AAAAAA/x.md", "--report=/tmp/GONE/r.md", "--dry-run"] } } }, {}).tokenFrom).toBeUndefined();
  });

  // Task 4 review MINOR 3: an archive and an index the preview leaves (the
  // close path) are gone when the apply runs.
  test.skipIf(!archiveWrites)("a preview's archive and .idx are removed before the apply runs", async () => {
    const cases = await session(async (call, d, f) => {
      const preview = await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--dry-run"]);
      await call(["close", f, "2", "--status", "已修", "--note-file", join(d, "n.txt"), "--if-plan", /plan: (\S+)/.exec(preview.stderr)![1]!]);
    });
    const consumer = cases[1]! as { item: Record<string, any>; blobs: Record<string, string> };
    let seen: string[] = [];
    const leaky = async (argv: string[]) => {
      const ledger = argv[1]!;
      if (argv.includes("--dry-run")) {
        const result = await run(argv);
        writeFileSync(ledger.replace(/\.md$/, ".archive.md"), "left by the preview\n");
        writeFileSync(ledger.replace(/\.md$/, ".archive.md.idx"), "index\n");
        return result;
      }
      seen = readdirSync(dirname(ledger)).sort();
      return run(argv);
    };
    const hook = (globalThis as Record<symbol, unknown>)[HOOK];
    delete (globalThis as Record<symbol, unknown>)[HOOK];
    try {
      const result = await createReplay({ run: leaky, ledgerIdentityDigest, buildDir: "/nonexistent" })(consumer.item, consumer.blobs);
      expect(result.code).toBe(0);
      expect(seen).toEqual(Object.keys(consumer.item.files).map((rel) => rel.slice(rel.indexOf("/") + 1)).sort());
      expect(seen.some((name) => name.includes("archive"))).toBe(false);
    } finally {
      if (hook) (globalThis as Record<symbol, unknown>)[HOOK] = hook;
    }
  });

  test.skipIf(skipOnWin32(WIN32.golden))("a producer that prints no token is a producer-failed result, never a skip", async () => {
    const cases = await session(async (call, _d, f) => {
      const preview = await call(["status", f, "2", "观察", "--dry-run", "--json"]);
      await call(["status", f, "2", "观察", "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    });
    const consumer = cases[1]! as { item: Record<string, any>; blobs: Record<string, string> };
    const broken = { ...consumer, item: { ...consumer.item, tokenFrom: { ...consumer.item.tokenFrom, producer: { ...consumer.item.tokenFrom.producer, argv: ["check", "$CASE/d0/x.md"] } } } };
    const result = await replayed(broken);
    expect(result.code).toBe("producer-failed");
    expect(faithfulTo(consumer.item, result)).toBe(false);
  });
  // Round 73 Task 5 (spec §4.3, §13 I5): the manifest's directory is
  // captured, so the item files it names replay; absolute case-directory
  // paths inside captured text are templated; relative argv keeps its cwd.
  const body2 = "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n";
  const manifestCall = (f: string, m: string) => ["body", f, "--from-manifest", m, "--dry-run", "--json"];

  test.skipIf(skipOnWin32(WIN32.golden))("body --from-manifest: the item files next to the manifest are captured and the preview replays faithfully", async () => {
    const cases = await session(async (call, d, f) => {
      writeFileSync(join(d, "body-1.md"), body2);
      writeFileSync(join(d, "m.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: "body-1.md", allowRemove: ["根因", "期望"] }] }));
      expect((await call(manifestCall(f, join(d, "m.json")))).code).toBe(0);
    });
    const [preview] = cases as [{ item: Record<string, any>; blobs: Record<string, string> }];
    expect(Object.keys(preview.item.files).sort()).toEqual(["d0/body-1.md", "d0/m.json", "d0/n.txt", "d0/x.md"]);
    const result = await replayed(preview);
    expect(result.code).toBe(0);
    expect(faithfulTo(preview.item, result)).toBe(true);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("a manifest naming its items by absolute temporary path replays faithfully, from the templated copy", async () => {
    let caseDir = "";
    const cases = await session(async (call, d, f) => {
      caseDir = d;
      writeFileSync(join(d, "body-1.md"), body2);
      writeFileSync(join(d, "m.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: join(d, "body-1.md"), allowRemove: ["根因", "期望"] }] }));
      expect((await call(manifestCall(f, join(d, "m.json")))).code).toBe(0);
    });
    const [preview] = cases as [{ item: Record<string, any>; blobs: Record<string, string> }];
    const stored = Buffer.from(preview.blobs[preview.item.files["d0/m.json"]]!, "base64").toString("utf8");
    expect(stored).toContain("$CASE/d0/body-1.md");
    expect(stored).not.toContain(caseDir);
    // The original is gone: only the templated copy can make the replay work.
    rmSync(join(caseDir, "body-1.md"));
    const result = await replayed(preview);
    expect(result.code).toBe(0);
    expect(faithfulTo(preview.item, result)).toBe(true);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("absolute argv with the cwd outside every captured directory is recorded as before, without a cwd", async () => {
    const cases = await session(async (call, _d, f) => {
      expect(process.cwd()).not.toBe(dirname(f));
      await call(["check", f]);
    });
    expect(cases[0]!.skip).toBeUndefined();
    expect(cases[0]!.item.cwd).toBeUndefined();
    expect(cases[0]!.item.argv).toEqual(["check", "$CASE/d0/x.md"]);
    expect(faithfulTo(cases[0]!.item, await replayed(cases[0]!))).toBe(true);
  });

  test("a relative path with the cwd outside every captured directory is skipped as cwd-outside", async () => {
    const home = process.cwd();
    const cases = await session(async (call, d) => {
      process.chdir(dirname(d));
      try {
        await call(["check", join(basename(d), "x.md")]);
      } finally {
        process.chdir(home);
      }
    });
    expect(cases.map(({ skip }) => skip)).toEqual(["cwd-outside"]);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("a relative path with the cwd in a captured directory replays there, as the test spelled it", async () => {
    const home = process.cwd();
    const cases = await session(async (call, d) => {
      process.chdir(d);
      try {
        expect((await call(["check", "x.md"])).stdout).toContain("file: x.md\n");
      } finally {
        process.chdir(home);
      }
    });
    const [checked] = cases as [{ item: Record<string, any>; blobs: Record<string, string> }];
    expect(checked.item.cwd).toBe("$CASE/d0");
    expect(checked.item.argv).toEqual(["check", "x.md"]);
    const result = await replayed(checked);
    expect(result.excerpt.stdout).toContain("file: x.md\n");
    expect(faithfulTo(checked.item, result)).toBe(true);
  });
  test.skipIf(skipOnWin32(WIN32.golden))("a manifest directory over 8 MiB in all is skipped as case-large", async () => {
    const cases = await session(async (call, d, f) => {
      for (let index = 0; index < 5; index++) writeFileSync(join(d, `big-${index}.txt`), "x".repeat(1900 * 1024));
      writeFileSync(join(d, "body-1.md"), body2);
      writeFileSync(join(d, "m.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: "body-1.md", allowRemove: ["根因", "期望"] }] }));
      await call(manifestCall(f, join(d, "m.json")));
    });
    expect(cases.map(({ skip }) => skip)).toEqual(["case-large"]);
  });

  test.skipIf(skipOnWin32(WIN32.golden))("a relative path that leaves its directory from the cwd is rewritten absolute, without a cwd", () => {
    const entry = {
      argv: ["check", "../BBBBBB/x.md"], cwd: "/tmp/AAAAAA", dirs: ["/tmp/AAAAAA", "/tmp/BBBBBB"], relative: true,
      files: { "/tmp/BBBBBB/x.md": Buffer.from("# x\n").toString("base64") }, identities: {}, env: {},
    };
    const normalized = normalizeEntry(entry, {});
    expect(normalized.cwd).toBeUndefined();
    expect(normalized.argv).toEqual(["check", "$CASE/d1/x.md"]);
    expect(normalizeEntry({ ...entry, argv: ["check", "x.md"], files: { "/tmp/AAAAAA/x.md": entry.files["/tmp/BBBBBB/x.md"] } }, {}))
      .toMatchObject({ argv: ["check", "x.md"], cwd: "$CASE/d0" });
  });

  test("normalizeEntry templates a realpath spelling, keeps sibling dirs apart and leaves $CASE and non-UTF-8 files alone", () => {
    const b64 = (text: string | Buffer) => Buffer.from(text).toString("base64");
    const entry = {
      argv: ["check", "/tmp/AAAAAA/x.md"], cwd: "/tmp/AAAAAA", dirs: ["/tmp/AAAAAA", "/tmp/AAAAAA2"],
      reals: { "/tmp/AAAAAA": "/private/tmp/AAAAAA" },
      files: {
        "/tmp/AAAAAA/x.md": b64("see /private/tmp/AAAAAA/y.md and /tmp/AAAAAA2/z.md and /tmp/AAAAAA/w.md\n"),
        "/tmp/AAAAAA/own.md": b64("already $CASE /tmp/AAAAAA/q.md\n"),
        "/tmp/AAAAAA/raw.bin": b64(Buffer.from([0xff, 0xfe, 0x2f, 0x74, 0x6d, 0x70, 0x2f, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41])),
      },
      identities: {}, env: {},
    };
    const blobs: Record<string, string> = {};
    const normalized = normalizeEntry(entry, blobs);
    const text = (name: string) => Buffer.from(blobs[normalized.files[name]], "base64");
    expect(text("d1/x.md").toString()).toBe("see $CASE/d1/y.md and $CASE/d0/z.md and $CASE/d1/w.md\n");
    expect(normalized.templated).toEqual(["d1/x.md"]);
    expect(text("d1/own.md").toString()).toBe("already $CASE /tmp/AAAAAA/q.md\n");
    expect(text("d1/raw.bin").equals(Buffer.from(entry.files["/tmp/AAAAAA/raw.bin"], "base64"))).toBe(true);
  });
});

describe("pinnedDate (spec 13 I4)", () => {
  const before = [process.env.ISSUEMD_TEST_HOOKS, process.env.ISSUEMD_TEST_DATE];
  describe("inside a pinned scope", () => {
    pinnedDate("2026-12-08");
    test("each test sees hooks on and the pinned date, and the CLI writes it", async () => {
      expect([process.env.ISSUEMD_TEST_HOOKS, process.env.ISSUEMD_TEST_DATE]).toEqual(["1", "2026-12-08"]);
      const dir = tempDir("issuemd-pinned-date-");
      const path = join(dir, "x.md");
      writeFileSync(path, canonical);
      expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
      const result = await run(["close", path, "2", "--note", "dated"]);
      expect(result.code, result.stderr).toBe(0);
      // #385: the date lands in the record frame the close wrote (or, without archive writes, the ledger).
      // Round 10: a one-item close writes no dated items record, so the close note carries the date.
      const archivePath = join(dir, "x.archive.md");
      expect(readFileSync(existsSync(archivePath) ? archivePath : path, "utf8")).toContain("2026-12-08");
    });
  });
  test("outside it the earlier values are back", () => {
    expect([process.env.ISSUEMD_TEST_HOOKS, process.env.ISSUEMD_TEST_DATE]).toEqual(before);
  });
});

// 2026-12-19: audit replays two builds and writes only what differs; ids may
// carry verify's " (win32)" suffix, an unknown id is listed as missing.
test("golden audit compares two builds case by case and writes a summary", () => {
  const dir = tempDir("issuemd-golden-audit-");
  const item = { id: "a1", argv: ["show", "$CASE/d0/x.md", "1"], dirs: 1, files: { "d0/x.md": "blob" }, identities: {}, env: {},
    sources: ["tests/x.test.ts:1"], sites: ["tests/x.test.ts:2"], expected: { code: 0 }, faithful: true };
  writeFileSync(join(dir, "corpus.json.gz"), gzipSync(JSON.stringify({ version: 2, blobs: { blob: Buffer.from(canonical).toString("base64") }, cases: [item], skippedSources: {} })));
  writeFileSync(join(dir, "report.json"), JSON.stringify([{ id: "a1 (win32)" }, { id: "gone" }]));
  const build = join(import.meta.dir, "../../.dist-test");
  const out = spawnSync("node", ["scripts/golden.mjs", "audit", build, build, "--corpus", join(dir, "corpus.json.gz"),
    "--report", join(dir, "report.json"), "--out", join(dir, "audit"), "--jobs", "1"], { cwd: join(import.meta.dir, "../.."), encoding: "utf8" });
  expect(out.status).toBe(0);
  expect(JSON.parse(out.stdout)).toEqual({ audited: 1, differing: 0, missing: 1 });
  expect(JSON.parse(readFileSync(join(dir, "audit", "summary.json"), "utf8"))).toEqual({ audited: 1, differing: [], missing: ["gone"] });
  expect(readdirSync(join(dir, "audit"))).toEqual(["summary.json"]);
});

// Round 74 (spec §6, §10 B1): a harvested call the test gave no date runs
// with the replay's date, which its case records, so a harvest on any day
// makes the same case; the test's own date, or a call the replay cannot
// reproduce anyway, is left alone. The environment comes back after the call.
describe.skipIf(skipOnWin32(WIN32.golden))("the harvest pins the replay's date per call", () => {
  const HOOK = Symbol.for("issuemd.harvest");
  const KEYS = ["ISSUEMD_GOLDEN_HARVEST", "ISSUEMD_TEST_DATE", "ISSUEMD_TEST_HOOKS", "ISSUEMD_TEST_LOCK_AGE_MS"];
  const global = globalThis as Record<symbol, unknown>;
  const envNow = () => ({ date: process.env.ISSUEMD_TEST_DATE, hooks: process.env.ISSUEMD_TEST_HOOKS });
  // A case records the platform it ran as (the win32-simulation step of CI
  // sets it for the whole suite): that is how a win32-only case is told from
  // one that also gets its expectedWin32 replay. The harvest keeps it as is.
  const ambient: Record<string, string> = process.env.ISSUEMD_TEST_PLATFORM ? { ISSUEMD_TEST_PLATFORM: process.env.ISSUEMD_TEST_PLATFORM } : {};

  /** `body(file)` runs with exactly `env` (and the harvest on); what it returned and the entries written. */
  async function harvesting<T>(env: Record<string, string>, body: (file: string) => Promise<T>) {
    const work = tempDir("issuemd-golden-pin-");
    const out = tempDir("issuemd-golden-pin-out-");
    const file = join(work, "x.md");
    writeFileSync(file, canonical);
    const saved = KEYS.map((key) => process.env[key]);
    const hook = global[HOOK];
    delete global[HOOK];
    for (const key of KEYS) delete process.env[key];
    Object.assign(process.env, env, { ISSUEMD_GOLDEN_HARVEST: out });
    harvestNextTest();
    try {
      const value = await body(file);
      return { value, after: envNow(), entries: existsSync(join(out, `${process.pid}.jsonl`)) ? readFileSync(join(out, `${process.pid}.jsonl`), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [] };
    } finally {
      KEYS.forEach((key, index) => {
        if (saved[index] === undefined) delete process.env[key];
        else process.env[key] = saved[index];
      });
      if (hook) global[HOOK] = hook;
      else delete global[HOOK];
    }
  }
  const once = (env: Record<string, string>) => harvesting(env, async (file) => {
    const done = harvestStart(["list", file], new Error().stack);
    const during = envNow();
    done(await run(["list", file]));
    return during;
  });

  test("a call without a date runs with the replay's date and hooks, records them, and restores the environment", async () => {
    const { value: during, after, entries } = await once({});
    expect(during).toEqual({ date: "2026-12-08", hooks: "1" });
    expect(after).toEqual({ date: undefined, hooks: undefined });
    expect(entries).toHaveLength(1);
    expect(entries[0].env).toEqual({ ISSUEMD_TEST_DATE: "2026-12-08", ISSUEMD_TEST_HOOKS: "1", ...ambient });
  });

  test("hooks the test turned on stay on; only the date is added and taken away", async () => {
    const { value: during, after, entries } = await once({ ISSUEMD_TEST_HOOKS: "1" });
    expect(during).toEqual({ date: "2026-12-08", hooks: "1" });
    expect(after).toEqual({ date: undefined, hooks: "1" });
    expect(entries[0].env).toEqual({ ISSUEMD_TEST_DATE: "2026-12-08", ISSUEMD_TEST_HOOKS: "1", ...ambient });
  });

  test("the test's own date is not rewritten", async () => {
    const { value: during, after, entries } = await once({ ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: "2025-02-03" });
    expect(during).toEqual({ date: "2025-02-03", hooks: "1" });
    expect(after).toEqual({ date: "2025-02-03", hooks: "1" });
    expect(entries[0].env).toEqual({ ISSUEMD_TEST_DATE: "2025-02-03", ISSUEMD_TEST_HOOKS: "1", ...ambient });
  });

  test("hooks the test turned off are not turned on", async () => {
    const { value: during, entries } = await once({ ISSUEMD_TEST_HOOKS: "0" });
    expect(during).toEqual({ date: undefined, hooks: "0" });
    expect(entries[0].env).toEqual({ ISSUEMD_TEST_HOOKS: "0", ...ambient });
  });

  test("a call with an unreplayable variable is not rewritten (and is skipped as before)", async () => {
    const { value: during, after, entries } = await once({ ISSUEMD_TEST_LOCK_AGE_MS: "5" });
    expect(during).toEqual({ date: undefined, hooks: undefined });
    expect(after).toEqual({ date: undefined, hooks: undefined });
    expect(entries.map((entry) => entry.skip)).toEqual(["env:ISSUEMD_TEST_LOCK_AGE_MS"]);
  });

  test("overlapping calls share the pin; the last to end takes it away", async () => {
    const { value, after, entries } = await harvesting({}, async (file) => {
      const first = harvestStart(["list", file], new Error().stack);
      const second = harvestStart(["show", file, "1"], new Error().stack);
      const both = envNow();
      first(await run(["list", file]));
      const one = envNow();
      second(await run(["show", file, "1"]));
      return { both, one };
    });
    expect(value).toEqual({ both: { date: "2026-12-08", hooks: "1" }, one: { date: "2026-12-08", hooks: "1" } });
    expect(after).toEqual({ date: undefined, hooks: undefined });
    expect(entries.map((entry) => entry.env)).toEqual([{ ISSUEMD_TEST_DATE: "2026-12-08", ISSUEMD_TEST_HOOKS: "1", ...ambient }, { ISSUEMD_TEST_DATE: "2026-12-08", ISSUEMD_TEST_HOOKS: "1", ...ambient }]);
  });

  // Round 75 (Task 10 prerequisite): the finisher undoes only what it set. A
  // test that pins its own date while a call is in flight keeps it.
  test("a date the test sets during a call is not taken away by the finisher", async () => {
    const { value, after, entries } = await harvesting({}, async (file) => {
      const done = harvestStart(["list", file], new Error().stack);
      const pinned = envNow();
      process.env.ISSUEMD_TEST_DATE = "2025-02-03";
      done(await run(["list", file]));
      return { pinned, own: envNow() };
    });
    expect(value.pinned).toEqual({ date: "2026-12-08", hooks: "1" });
    expect(value.own).toEqual({ date: "2025-02-03", hooks: "1" });
    expect(after).toEqual({ date: "2025-02-03", hooks: "1" });
    // The call itself still ran under the replay's date, which its case records.
    expect(entries[0].env).toEqual({ ISSUEMD_TEST_DATE: "2026-12-08", ISSUEMD_TEST_HOOKS: "1", ...ambient });
  });

  // Controller ruling: the pinned hooks must not change what a call does. An
  // in-process test hook (io.ts __setTestHook) the test left inert stays
  // inert; one the test turned on makes a case of its own.
  test("an inert in-process test hook stays inert while the date is pinned, and comes back after", async () => {
    const { __setTestHook } = await import("../../src/io.js");
    let fired = 0;
    const hook = () => { fired++; };
    __setTestHook(hook);
    try {
      const { value: during, entries } = await once({});
      expect(during).toEqual({ date: "2026-12-08", hooks: "1" });
      expect(fired).toBe(0);
      expect(currentTestHook()).toBe(hook);
      expect(entries[0].testHook).toBeUndefined();
      expect(entries[0].observed).toBeDefined();
    } finally {
      __setTestHook(undefined);
    }
  });

  test("a call with an active in-process test hook is recorded as a case of its own", async () => {
    const { __setTestHook } = await import("../../src/io.js");
    let fired = 0;
    __setTestHook(() => { fired++; });
    let hooked: Record<string, any>;
    try {
      const { value: during, entries } = await once({ ISSUEMD_TEST_HOOKS: "1" });
      expect(during).toEqual({ date: "2026-12-08", hooks: "1" });
      expect(fired).toBeGreaterThan(0);
      hooked = entries[0];
    } finally {
      __setTestHook(undefined);
    }
    expect(hooked.testHook).toBe(true);
    expect(normalizeEntry(hooked, {}).testHook).toBe(true);
    const { testHook: _marker, ...plain } = hooked;
    expect(caseId(normalizeEntry(hooked, {}))).not.toBe(caseId(normalizeEntry(plain, {})));
    expect((await once({ ISSUEMD_TEST_HOOKS: "1" })).entries[0].testHook).toBeUndefined();
  });

  test("a finisher called without a result (the call threw) restores the environment and records nothing", async () => {
    const { value: during, after, entries } = await harvesting({}, async (file) => {
      const done = harvestStart(["list", file], new Error().stack);
      const pinned = envNow();
      done();
      return pinned;
    });
    expect(during).toEqual({ date: "2026-12-08", hooks: "1" });
    expect(after).toEqual({ date: undefined, hooks: undefined });
    expect(entries).toEqual([]);
  });

  // Round 75 (Task 10 prerequisite): a recording failure must not leave the
  // replay's date pinned for the rest of the run.
  test("a recording failure releases the date pin and records nothing", async () => {
    const previous = __setRecordCallForTest(() => { throw new Error("recording failed"); });
    try {
      const { after, entries } = await harvesting({}, async (file) => {
        const done = harvestStart(["list", file], new Error().stack);
        done(await run(["list", file]));
      });
      expect(after).toEqual({ date: undefined, hooks: undefined });
      expect(entries).toEqual([]);
    } finally {
      __setRecordCallForTest(previous);
    }
  });

  test("run() ends the hook without a result when the call throws", async () => {
    const { __setTestHook } = await import("../../src/io.js");
    const ends: unknown[] = [];
    const saved = [global[HOOK], process.env.ISSUEMD_TEST_HOOKS] as const;
    const work = tempDir("issuemd-golden-throw-");
    writeFileSync(join(work, "x.md"), canonical);
    global[HOOK] = () => (result?: unknown) => { ends.push(result); };
    process.env.ISSUEMD_TEST_HOOKS = "1";
    __setTestHook(() => { throw new Error("boom"); });
    let error: string | undefined;
    try {
      error = await run(["list", join(work, "x.md")]).then(() => undefined, (thrown: Error) => thrown.message);
    } finally {
      __setTestHook(undefined);
      if (saved[0]) global[HOOK] = saved[0];
      else delete global[HOOK];
      if (saved[1] === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
      else process.env.ISSUEMD_TEST_HOOKS = saved[1];
    }
    expect(error).toBe("boom");
    expect(ends).toEqual([undefined]);
  });
});
