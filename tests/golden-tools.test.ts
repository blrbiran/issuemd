// Round 72: the static parser that maps harvested calls to tests and decides
// what a test's body is (scripts/test-ranges.mjs). A wrong range would
// attribute a call to the wrong test or retire too much code.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { caseId, harvestId, laterDate, mergeHarvest, settleRecord } from "../scripts/golden-lib.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { maskFileKeys, normalizeIdentityTokens } from "../scripts/golden-normalize.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { describeRanges, testRanges } from "../scripts/test-ranges.mjs";
import { ledgerIdentityDigest } from "../src/body-manifest.js";
import { run } from "../src/cli.js";
import { archiveWrites, canonical, tempDir } from "./kit.js";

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
  ].join("\n"));
  const ranges = (testRanges(file) as { start: number; end: number; name: string; head: string }[])
    .map(({ start, end, name, head }) => ({ start, end, name, head: head.trim() }));
  expect(ranges).toEqual([
    { start: 2, end: 4, name: "plain ) ( } name", head: "test(" },
    { start: 6, end: 11, name: "row %s", head: "test.each(" },
    { start: 14, end: 16, name: "gated", head: "test.skipIf(" },
    { start: 18, end: 18, name: "loop ${x}", head: "test(" },
  ]);
  expect((describeRanges(file) as { start: number; end: number; name: string }[]).map(({ start, end, name }) => ({ start, end, name })))
    .toEqual([{ start: 13, end: 20, name: "group" }]);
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

  test("an unobserved case no retirement names is pruned, with its blobs", () => {
    expect(byName("stale")).toBeUndefined();
    expect(Object.keys(corpus.blobs).sort()).toEqual(["blob-live", "blob-new", "blob-retired"]);
    expect(stats).toEqual({ kept: 2, pruned: 1, reattributed: 1 });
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

test("laterDate replays a pinned date a year later and anything else on another date", () => {
  expect(laterDate({})).toBe("2027-03-15");
  expect(laterDate({ ISSUEMD_TEST_DATE: "2026-12-03" })).toBe("2027-12-03");
  expect(laterDate({ ISSUEMD_TEST_DATE: "2028-02-29" })).toBe("2029-02-28");
  expect(laterDate({ ISSUEMD_TEST_DATE: "soon" })).toBe("2027-03-15");
});

// Spec §13 B1: a retired test's cases are its only oracle.
test("every retired case is still recorded", () => {
  const corpus = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "../golden/corpus.json.gz"))).toString("utf8"));
  const recordedIds = new Set(corpus.cases.filter((item: { expected?: unknown }) => item.expected).map((item: { id: string }) => item.id));
  const retirements = JSON.parse(readFileSync(join(import.meta.dir, "../scripts/retirements.json"), "utf8")) as { cases?: string[] }[];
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
    test.skipIf(!archiveWrites && name !== "expunge --to")(`${name}: two directories print the same normalized preview`, async () => {
      const [a, b] = await twice(args);
      expect(a.text).not.toBe(b.text);
      expect(a.normalized).toMatch(placeholder);
      expect(a.normalized).toBe(b.normalized);
    });
  }

  test("an operation without a path keeps its S-I token whole: it is the same in every directory", async () => {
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
});
