// Round 72: the static parser that maps harvested calls to tests and decides
// what a test's body is (scripts/test-ranges.mjs). A wrong range would
// attribute a call to the wrong test or retire too much code.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { caseId, harvestId, laterDate, mergeHarvest } from "../scripts/golden-lib.mjs";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { describeRanges, testRanges } from "../scripts/test-ranges.mjs";
import { tempDir } from "./kit.js";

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

  test("a volatile case keeps the observation of its stored inputs", () => {
    const other = { ...observed, files: { "d0/2-1796750715392-q9w8e7r6t5.body": "x" } };
    const again = { ...entries[0]!, observed: other, volatile: true };
    const merged = mergeHarvest(previous, [again, { ...again, observed: { ...other, stdout: "else" } }], new Set(), live).corpus.cases[0];
    expect(merged.observed).toEqual(observed);
    expect(merged.observedConflict).toBeUndefined();
    expect(merged.faithful).toBe(true);
  });

  test("a changed observation recomputes faithful", () => {
    const changed = { ...entries[0]!, observed: { ...observed, stdout: "other" } };
    expect(mergeHarvest(previous, [changed], new Set(), live).corpus.cases.find((item: { id: string }) => item.id === caseId(inputs("live"))).faithful).toBe(false);
  });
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
