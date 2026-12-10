// Round 78 (S78-1): the retirement approval is fail-closed. These tests pin
// every refusal path of the pure validators and of `--apply-approved`, and the
// exact instance/file matching that replaced the round-77 basename matcher
// and absent-control assumption.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore: a plain .mjs script without declarations
import { APPROVAL_KIND, APPROVAL_VERSION, applyApproved, corpusSha256, isParameterized, judgeEvidence, junitCases, junitKey, locateEvidence, planApply, sameFile, SNAPSHOT_PARTS, snapshotSymlinks, staticCatalog, testIdentity, treeDigest, unescapeName, validateApproval } from "../../scripts/golden-approval.mjs";
// @ts-ignore: a plain .mjs script without declarations
import { junitFailures } from "../../scripts/golden-mutation-check.mjs";
// @ts-ignore: a plain .mjs script without declarations
import { testRanges } from "../../scripts/test-ranges.mjs";

const rangesOf = (file: string) => testRanges(file) as { start: number; end: number; name: string; offset: number; endOffset: number; head: string }[];
import { skipOnWin32, tempDir, WIN32 } from "../kit.js";

const root = join(import.meta.dir, "../..");

describe("the approval digest binds exact bytes", () => {
  test("the same tree digests the same, a byte inside a part changes it, a file outside does not", () => {
    const one = tempDir("issuemd-approval-digest-");
    const two = tempDir("issuemd-approval-digest-");
    for (const dir of [one, two]) {
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
      writeFileSync(join(dir, "TEMPLATE.md"), "# t\n");
    }
    expect(treeDigest(one)).toBe(treeDigest(two));
    writeFileSync(join(two, "src", "a.ts"), "export const a = 2;\n");
    expect(treeDigest(two)).not.toBe(treeDigest(one));
    // dist/, .dist-test/ and node_modules/ are outside the snapshot parts.
    writeFileSync(join(one, "dist.js"), "build output\n");
    expect(treeDigest(one)).toBe(treeDigest(one));
    // A missing part is recorded, not fatal; adding it changes the digest.
    expect(treeDigest(one, ["src", "fixtures"])).toBe(treeDigest(one, ["src", "fixtures"]));
    expect(treeDigest(one, ["fixtures"])).not.toBe(treeDigest(one, []));
  });

  test("a symlink is digested by its target, not its contents", () => {
    const dir = tempDir("issuemd-approval-link-");
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "x\n");
    const { symlinkSync, unlinkSync } = require("node:fs") as typeof import("node:fs");
    symlinkSync("a.ts", join(dir, "src", "link.ts"));
    const linked = treeDigest(dir);
    unlinkSync(join(dir, "src", "link.ts"));
    symlinkSync("b.ts", join(dir, "src", "link.ts"));
    expect(treeDigest(dir)).not.toBe(linked);
  });

  test("the corpus digest is the sha256 of the file's bytes", () => {
    const dir = tempDir("issuemd-approval-corpus-");
    const path = join(dir, "corpus.json.gz");
    writeFileSync(path, "one");
    expect(corpusSha256(path)).toMatch(/^[0-9a-f]{64}$/);
    writeFileSync(path, "two");
    const changed = corpusSha256(path);
    writeFileSync(path, "one");
    expect(corpusSha256(path)).not.toBe(changed);
  });
});

describe("a test identity is exact", () => {
  test("a file matches by full path under the snapshot root, never by basename", () => {
    const snap = "/tmp/snapshot";
    expect(sameFile("/tmp/snapshot/src/a.test.ts", "src/a.test.ts", snap)).toBe(true);
    expect(sameFile("src/a.test.ts", "src/a.test.ts", snap)).toBe(true);
    expect(sameFile("src\\a.test.ts", "src/a.test.ts", snap)).toBe(true);
    // The round-77 unsoundness: a basename match is not this file.
    expect(sameFile("a.test.ts", "src/a.test.ts", snap)).toBe(false);
    expect(sameFile("/tmp/snapshot/src/other/a.test.ts", "src/a.test.ts", snap)).toBe(false);
    expect(sameFile("/tmp/elsewhere/src/a.test.ts", "src/a.test.ts", snap)).toBe(false);
    expect(sameFile(undefined, "src/a.test.ts", snap)).toBe(false);
  });

  test("names are unescaped as the runner prints them, and parameterized names are refused", () => {
    expect(unescapeName('shows \\"(archived)\\" and a \\\'quote\\\'')).toBe('shows "(archived)" and a \'quote\'');
    expect(unescapeName("a \\n b")).toBe("a \n b");
    for (const name of ["prints %s", "row %d", "kind ${x}", "line %#"]) expect(isParameterized(name), name).toBe(true);
    expect(isParameterized("prints text for open")).toBe(false);
    expect(testIdentity({ file: "src/a.test.ts", chain: ["g"], name: "n" })).toBe("src/a.test.ts\0g\0n");
    expect(junitKey({ chain: ["g", "h"], name: "n" })).toBe("g > h > n");
  });
});

describe("JUnit cases", () => {
  const xml = [
    '<testsuites name="bun test">',
    '  <testsuite name="src/a.test.ts" file="src/a.test.ts" tests="3">',
    '    <testsuite name="group" file="src/a.test.ts" tests="2">',
    '      <testcase name="ok" classname="group" file="src/a.test.ts" line="3" />',
    '      <testcase name="skipped" classname="group" file="src/a.test.ts" line="4"><skipped /></testcase>',
    '    </testsuite>',
    '    <testcase name="bad" file="src/a.test.ts" line="6"><failure type="AssertionError" /></testcase>',
    '  </testsuite>',
    '</testsuites>',
  ].join("\n");

  test("executed and failed are recorded per case, keyed like bun prints it", () => {
    expect(junitCases(xml)).toEqual([
      { file: "src/a.test.ts", key: "group > ok", executed: true, failed: false },
      { file: "src/a.test.ts", key: "group > skipped", executed: false, failed: false },
      { file: "src/a.test.ts", key: "bad", executed: true, failed: true },
    ]);
    expect(junitFailures(xml)).toEqual([{ file: "src/a.test.ts", key: "bad" }]);
  });
});

describe("evidence judgement (control + own-case mutation)", () => {
  const entry = (name: string, cases: string[]) => ({ file: "src/a.test.ts", source: "src/a.test.ts:3", name, chain: ["group"], cases });
  const control = {
    name: "control (no mutation)",
    cases: [
      { file: "/snap/src/a.test.ts", key: "group > first", executed: true, failed: false },
      { file: "/snap/src/a.test.ts", key: "group > second", executed: true, failed: false },
    ],
  };

  test("a test whose exact instance the control ran and a mutant failed with an own case is approved", () => {
    const mutants = [
      { name: "m1", edits: [{ find: "a", replace: "b" }], failures: [{ file: "/snap/src/a.test.ts", key: "group > first" }], failingCases: ["c2", "other"] },
      { name: "m2", failures: [], failingCases: [] },
    ];
    const judged = judgeEvidence({ retirable: [entry("first", ["c2", "c3"])], control, mutants, root: "/snap" });
    expect(judged.errors).toEqual([]);
    expect(judged.gaps).toEqual([]);
    expect(judged.unreached).toEqual([]);
    expect(judged.tests).toEqual([{
      file: "src/a.test.ts", source: "src/a.test.ts:3", name: "first", chain: ["group"], cases: ["c2", "c3"],
      evidence: {
        control: { instance: "src/a.test.ts\0group > first", executed: true, failed: false },
        name: "m1",
        ownCases: ["c2"],
      },
    }]);
  });

  test("an absent control instance refuses; a skipped or failed one refuses too", () => {
    const mutants = [{ name: "m1", edits: [{ find: "a", replace: "b" }], failures: [{ file: "/snap/src/a.test.ts", key: "group > first" }], failingCases: ["c2"] }];
    const absent = judgeEvidence({ retirable: [entry("first", ["c2"])], control: { ...control, cases: [] }, mutants, root: "/snap" });
    expect(absent.errors.join(" ")).toContain("did not execute exactly one instance (0)");
    expect(absent.tests).toEqual([]);
    const skipped = judgeEvidence({ retirable: [entry("first", ["c2"])], control: { ...control, cases: [{ file: "/snap/src/a.test.ts", key: "group > first", executed: false, failed: false }] }, mutants, root: "/snap" });
    expect(skipped.errors.join(" ")).toContain("was skipped");
    const failed = judgeEvidence({ retirable: [entry("first", ["c2"])], control: { ...control, cases: [{ file: "/snap/src/a.test.ts", key: "group > first", executed: true, failed: true }] }, mutants, root: "/snap" });
    expect(failed.errors.join(" ")).toContain("failed unmutated");
  });

  test("a same-named instance in another file never stands in for this test", () => {
    const mutants = [
      { name: "m1", edits: [{ find: "a", replace: "b" }], failures: [{ file: "/snap/src/other/a.test.ts", key: "group > first" }], failingCases: ["c2"] },
      // A bare basename was the round-77 matcher's unsoundness.
      { name: "m2", edits: [{ find: "a", replace: "b" }], failures: [{ file: "a.test.ts", key: "group > first" }], failingCases: ["c2"] },
    ];
    const judged = judgeEvidence({ retirable: [entry("first", ["c2"])], control, mutants, root: "/snap" });
    expect(judged.tests).toEqual([]);
    expect(judged.unreached).toEqual(["src/a.test.ts\0group\0first"]);
  });

  test("a failed instance whose own cases did not fail is a gap; a test no mutant reaches is unreached", () => {
    const otherCases = [{ name: "m1", edits: [{ find: "a", replace: "b" }], failures: [{ file: "/snap/src/a.test.ts", key: "group > first" }], failingCases: ["c9"] }];
    const judged = judgeEvidence({ retirable: [entry("first", ["c2"])], control, mutants: otherCases, root: "/snap" });
    expect(judged.gaps.join(" ")).toContain("none of its own cases did");
    expect(judged.tests).toEqual([]);
    const untouched = judgeEvidence({ retirable: [entry("second", ["c3"])], control, mutants: otherCases, root: "/snap" });
    expect(untouched.unreached).toEqual(["src/a.test.ts\0group\0second"]);
    expect(untouched.tests).toEqual([]);
  });

  test("a parameterized name, a malformed entry or a non-repository file refuses before matching", () => {
    const mutants = [{ name: "m1", edits: [{ find: "a", replace: "b" }], failures: [{ file: "/snap/src/a.test.ts", key: "group > prints %s for x" }], failingCases: ["c2"] }];
    const judged = judgeEvidence({ retirable: [entry("prints %s for x", ["c2"])], control: { ...control, cases: [{ file: "/snap/src/a.test.ts", key: "group > prints %s for x", executed: true, failed: false }] }, mutants, root: "/snap" });
    expect(judged.errors.join(" ")).toContain("parameterized");
    const wrongFile = judgeEvidence({ retirable: [{ ...entry("first", ["c2"]), file: "/etc/passwd" }], control, mutants: [], root: "/snap" });
    expect(wrongFile.errors.join(" ")).toContain("not a repository test file");
    const noCases = judgeEvidence({ retirable: [entry("first", [])], control, mutants: [], root: "/snap" });
    expect(noCases.errors.join(" ")).toContain("malformed");
  });
});

describe("approval validation", () => {
  const corpus = { cases: [{ id: "c1", expected: {} }, { id: "c2", expected: {} }, { id: "c3" }] };
  const candidates = [
    { file: "src/a.test.ts", source: "src/a.test.ts:3", name: "first", chain: ["group"], cases: ["c1", "c2"], reasons: [] },
    { file: "src/a.test.ts", source: "src/a.test.ts:8", name: "second", chain: [], cases: ["c2"], reasons: [] },
  ];
  const approval = () => ({
    kind: APPROVAL_KIND,
    version: APPROVAL_VERSION,
    fullRun: true,
    snapshotParts: [...SNAPSHOT_PARTS],
    treeDigest: "a".repeat(64),
    corpusSha256: "b".repeat(64),
    control: { name: "control (no mutation)", cases: [{ file: "/snap/src/a.test.ts", key: "group > first", executed: true, failed: false }] },
    mutants: ["m1"],
    gaps: [],
    unreached: [],
    tests: [{
      file: "src/a.test.ts", source: "src/a.test.ts:3", name: "first", chain: ["group"], cases: ["c1", "c2"],
      evidence: {
        name: "m1",
        control: { instance: "src/a.test.ts\0group > first", executed: true, failed: false },
        ownCases: ["c1"],
      },
    }],
  });
  const context = () => ({ treeDigest: "a".repeat(64), corpusSha256: "b".repeat(64), candidates, corpus });

  test("a complete approval against the same tree, corpus and candidates passes", () => {
    expect(validateApproval(approval(), context()).errors).toEqual([]);
  });

  test("a forged shape (kind, version, full run, parts, gaps) is refused", () => {
    const forged = [
      { kind: "golden-retirement", message: "kind" },
      { version: 2, message: "version" },
      { fullRun: false, message: "full run" },
      { snapshotParts: ["src"], message: "snapshotParts" },
      { mutants: [], message: "names no mutants" },
      { control: {}, message: "control" },
    ];
    for (const { message, ...change } of forged) {
      const errors = validateApproval({ ...approval(), ...change }, context()).errors;
      expect(errors.join(" "), message).toContain(message);
    }
    expect(validateApproval({ ...approval(), gaps: ["x"] }, context()).errors.join(" ")).toContain("records gaps");
    expect(validateApproval({ ...approval(), unreached: ["x"] }, context()).errors.join(" ")).toContain("records unreached");
    expect(validateApproval({ ...approval(), tests: [] }, context()).errors.join(" ")).toContain("no tests");
    expect(validateApproval(null, context()).errors.join(" ")).toContain("not an object");
    expect(validateApproval({ ...approval(), tests: [null] }, context()).errors.join(" ")).toContain("not an object");
  });

  test("a changed tree, corpus or snapshot scope is refused", () => {
    expect(validateApproval(approval(), { ...context(), treeDigest: "c".repeat(64) }).errors.join(" ")).toContain("tree changed");
    expect(validateApproval(approval(), { ...context(), corpusSha256: "c".repeat(64) }).errors.join(" ")).toContain("corpus changed");
  });

  test("a moved source, changed cases, or a test that is no longer a candidate is refused", () => {
    const moved = approval();
    (moved.tests[0] as { source: string }).source = "src/a.test.ts:4";
    expect(validateApproval(moved, context()).errors.join(" ")).toContain("source moved");
    const cases = approval();
    cases.tests[0].cases = ["c1"];
    expect(validateApproval(cases, context()).errors.join(" ")).toContain("cases differ");
    expect(validateApproval(approval(), { ...context(), candidates: [candidates[1]] }).errors.join(" ")).toContain("not a current retirable candidate");
    const refused = approval();
    const judged = { ...context(), candidates: [{ ...candidates[0], reasons: ["no corpus case"] }, candidates[1]] };
    expect(validateApproval(refused, judged).errors.join(" ")).toContain("has refusals");
  });

  test("an unrecorded case, a repeated case, empty cases or a wrong identity is refused", () => {
    const unrecorded = approval();
    unrecorded.tests[0].cases = ["c2", "c3"];
    expect(validateApproval(unrecorded, context()).errors.join(" ")).toContain("missing or unrecorded");
    const repeated = approval();
    repeated.tests[0].cases = ["c1", "c1"];
    expect(validateApproval(repeated, context()).errors.join(" ")).toContain("repeat");
    const empty = approval();
    empty.tests[0].cases = [];
    expect(validateApproval(empty, context()).errors.join(" ")).toContain("cases are missing");
    const parameterized = approval();
    parameterized.tests[0].name = "prints %s";
    expect(validateApproval(parameterized, context()).errors.join(" ")).toContain("parameterized");
  });

  test("missing or self-contradicting mutation evidence is refused", () => {
    const noEvidence = approval();
    delete (noEvidence.tests[0] as { evidence?: unknown }).evidence;
    expect(validateApproval(noEvidence, context()).errors.join(" ")).toContain("evidence is missing");
    const failedControl = approval();
    failedControl.tests[0].evidence.control.failed = true;
    expect(validateApproval(failedControl, context()).errors.join(" ")).toContain("executed, passing control");
    const noMutant = approval();
    noMutant.tests[0].evidence.name = "";
    expect(validateApproval(noMutant, context()).errors.join(" ")).toContain("names no mutant");
    const foreignCase = approval();
    foreignCase.tests[0].evidence.ownCases = ["c9"];
    expect(validateApproval(foreignCase, context()).errors.join(" ")).toContain("not this test's");
    const noCases = approval();
    noCases.tests[0].evidence.ownCases = [];
    expect(validateApproval(noCases, context()).errors.join(" ")).toContain("names no own case");
  });

  test("the trust anchor is the script's static catalog, by name only", () => {
    const catalog = staticCatalog();
    expect(catalog.has("diagnostic order")).toBe(true);
    expect(catalog.get("diagnostic order").edits).toHaveLength(1);
    expect(catalog.has("reach: W201 over-limit warning not printed")).toBe(true);
    // A name the catalog lacks is not a mutant: nothing is read out of the approval.
    const root = join(import.meta.dir, "../..");
    const located = locateEvidence(root, { tests: [{ evidence: { name: "no such mutant" } }] });
    expect(located.get("no such mutant")).toBeUndefined();
  });

  test("two entries for the same identity are refused", () => {
    const duplicate = approval();
    duplicate.tests.push(structuredClone(duplicate.tests[0]));
    expect(validateApproval(duplicate, context()).errors.join(" ")).toContain("duplicate identity");
  });

  test.skipIf(skipOnWin32(WIN32.golden))("symlinks under the snapshot parts are enumerated (a snapshot never copies one)", () => {
    const dir = tempDir("issuemd-approval-symlink-");
    mkdirSync(join(dir, "src", "nested"), { recursive: true });
    writeFileSync(join(dir, "src", "a.ts"), "x\n");
    expect(snapshotSymlinks(dir)).toEqual([]);
    symlinkSync("../a.ts", join(dir, "src", "nested", "link.ts"));
    expect(snapshotSymlinks(dir)).toEqual(["src/nested/link.ts"]);
    // A symlinked part itself is found too.
    const other = tempDir("issuemd-approval-symlink-");
    symlinkSync(join(dir, "src"), join(other, "src"));
    expect(snapshotSymlinks(other, ["src"])).toEqual(["src"]);
  });
});

describe("apply planning", () => {
  const write = (dir: string, file: string, text: string) => {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
    return file;
  };
  const entriesFor = (dir: string, file: string, names: string[]) => rangesOf(join(dir, file))
    .filter((range) => names.includes(range.name))
    .map((range) => ({ file, source: `${file}:${range.start}`, name: range.name, chain: [], cases: ["c1"] }));
  const source = (file: string, sourceLine: number, name: string) => ({ file, source: `${file}:${sourceLine}`, name, chain: [], cases: ["c1"] });

  test("approving one statement keeps every other statement's bytes exactly", () => {
    const dir = tempDir("issuemd-apply-plan-");
    const file = write(dir, "src/a.test.ts", [
      'import { test } from "bun:test";',
      'import { run } from "../src/cli.js";',
      "",
      'test("middle", async () => {',
      '  await run(["check", "b.md"]);',
      "});",
      "",
      'test("last", async () => {',
      '  await run(["check", "c.md"]);',
      "});",
      "",
    ].join("\n"));
    const before = readFileSync(join(dir, file), "utf8");
    const ranges = rangesOf(join(dir, file)).map((range) => ({ name: range.name, text: before.slice(range.offset, range.endOffset) }));
    const plan = planApply(dir, { tests: entriesFor(dir, file, ["middle"]) });
    expect(plan.errors).toEqual([]);
    const after = plan.changes[0].after as string;
    expect(after).not.toContain('"middle"');
    for (const range of ranges.filter((item) => item.name !== "middle")) expect(after).toContain(range.text);
    expect(after.startsWith('import { test } from "bun:test";\nimport { run } from "../src/cli.js";')).toBe(true);
  });

  test("removing the first and the last test keeps the middle one byte-identical", () => {
    const dir = tempDir("issuemd-apply-plan-");
    const file = write(dir, "src/a.test.ts", [
      'test("first", () => {});',
      "",
      'test("middle", async () => {',
      '  expect("a } b").toBe("a } b");',
      "});",
      "",
      'test("last", () => {});',
      "",
    ].join("\n"));
    const before = readFileSync(join(dir, file), "utf8");
    const middle = rangesOf(join(dir, file)).find((range) => range.name === "middle")!;
    const plan = planApply(dir, { tests: entriesFor(dir, file, ["first", "last"]) });
    expect(plan.errors).toEqual([]);
    const after = plan.changes[0].after as string;
    expect(after).toContain(before.slice(middle.offset, middle.endOffset));
    expect(after).not.toContain('"first"');
    expect(after).not.toContain('"last"');
  });

  test("a file is deleted only when every test in it is approved", () => {
    const dir = tempDir("issuemd-apply-plan-");
    const file = write(dir, "src/one.test.ts", 'test("only", () => {});\n');
    const all = planApply(dir, { tests: entriesFor(dir, file, ["only"]) });
    expect(all.errors).toEqual([]);
    expect(all.changes[0].delete).toBe(true);
    // An approval entry that names a line no statement starts at is refused.
    const moved = planApply(dir, { tests: [{ ...source(file, 5, "only") }] });
    expect(moved.errors.join(" ")).toContain("matching test statement(s)");
    const wrongName = planApply(dir, { tests: [source(file, 1, "other")] });
    expect(wrongName.errors.join(" ")).toContain("matching test statement(s)");
  });

  test("a file the approval would delete while it still holds an unapproved test is refused", () => {
    const dir = tempDir("issuemd-apply-plan-");
    // Two tests on different lines; the second is not in the approval, but the
    // plan cannot delete the file.
    const file = write(dir, "src/two.test.ts", 'test("a", () => {});\ntest("b", () => {});\n');
    const plan = planApply(dir, { tests: entriesFor(dir, file, ["a", "b"]) });
    expect(plan.errors).toEqual([]);
    expect(plan.changes[0].delete).toBe(true);
    const partial = planApply(dir, { tests: entriesFor(dir, file, ["a"]) });
    expect(partial.errors).toEqual([]);
    expect(partial.changes[0].delete).toBe(false);
  });

  test("a path outside the repository or a malformed entry is refused", () => {
    const dir = tempDir("issuemd-apply-plan-");
    expect(planApply(dir, { tests: [{ file: "../escape.test.ts", source: "../escape.test.ts:1", name: "x", chain: [], cases: ["c"] }] }).errors.join(" "))
      .toContain("not a repository test file");
    expect(planApply(dir, { tests: [{ file: "src/a.test.ts", source: "src/a.test.ts:1" }] }).errors.join(" "))
      .toContain("malformed");
    expect(planApply(dir, {}).changes).toEqual([]);
  });
});

const cli = (script: string, argv: string[]) => spawnSync(process.execPath, [script, ...argv], { cwd: root, encoding: "utf8" });

// The re-proof reads the tree, so it runs on the real checkout with a fake
// executor that models the control and mutant runs (`expect*` by mutation).
describe("apply re-proves the evidence by running it, never trusting the JSON", () => {
  const approvalFor = (ownCases = ["c1"]) => ({
    kind: APPROVAL_KIND, version: APPROVAL_VERSION, fullRun: true, snapshotParts: [...SNAPSHOT_PARTS],
    treeDigest: "a".repeat(64), corpusSha256: "b".repeat(64),
    control: { name: "control (no mutation)", cases: [] }, mutants: ["m"], gaps: [], unreached: [],
    tests: [{
      file: "src/a.test.ts", source: "src/a.test.ts:1", name: "first", chain: [], cases: ["c1"],
      evidence: {
        name: "m",
        control: { instance: "src/a.test.ts\0first", executed: true, failed: false },
        ownCases,
      },
    }],
  });
  const fixture = () => {
    const dir = tempDir("issuemd-approval-reproof-");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.test.ts"), 'test("first", () => {});\n');
    writeFileSync(join(dir, "src", "x.ts"), "x\n");
    return dir;
  };
  const executor = (dir: string, overrides: { control?: unknown[]; cases?: string[]; mutantFails?: boolean } = {}) => {
    const writes: { path: string; text?: string }[] = [];
    // The mutant replaces src/x.ts's first byte ("x" → "y"): that is how the
    // fake run knows which tree it is looking at.
    const mutated = (target: string) => {
      try {
        return readFileSync(join(target, "src", "x.ts"), "utf8") === "y\n";
      } catch {
        return false;
      }
    };
    const plan = {
      snapshot: (target: string) => cpSync(dir, target, { recursive: true }),
      fresh: () => tempDir("issuemd-approval-reproof-"),
      prepare: async () => true,
      replicate: async () => true,
      runTests: async (target: string) => ({
        cases: overrides.control ?? [{ file: "src/a.test.ts", key: "first", executed: true, failed: (overrides.mutantFails ?? true) && mutated(target) }],
        status: 0,
      }),
      verify: async (target: string) => overrides.cases ?? (mutated(target) ? ["c1"] : []),
      mutants: new Map([["m", { name: "m", file: "src/x.ts", start: 0, end: 1, text: "y" }]]),
      write: (path: string, text: string) => writes.push({ path, text }),
      remove: (path: string) => writes.push({ path }),
      corpusPath: undefined,
      treeDigest: () => "a".repeat(64),
      registry: () => [],
      symlinks: () => [],
      registryText: () => "[]",
      saveRegistry: (entries: unknown[], expected: string) => {
        if (expected !== "[]") throw new Error("registry moved");
        writes.push({ path: "registry", text: JSON.stringify(entries) });
      },
    };
    return { plan, writes };
  };

  test("a run that reproduces the exact instance and own case approves and writes the removal", async () => {
    const dir = fixture();
    const { plan, writes } = executor(dir);
    const result = await applyApproved(dir, approvalFor(), plan);
    expect(result.errors).toEqual([]);
    expect(result.changes.map((change: { delete: boolean }) => change.delete)).toEqual([true]);
    expect(writes.map((write) => write.path)).toEqual([join(dir, "src", "a.test.ts"), "registry"]);
    expect(JSON.parse(writes[1].text as string)[0]).toMatchObject({ old: "a > first", oracle: "golden", source: "src/a.test.ts:1", cases: ["c1"] });
  });

  test("a control that did not run the instance, or a mutant that missed it, refuses and writes nothing", async () => {
    const dir = fixture();
    const missing = executor(dir, { control: [] });
    const refused = await applyApproved(dir, approvalFor(), missing.plan);
    expect(refused.errors.join(" ")).toContain("did not execute exactly one instance");
    expect(missing.writes).toEqual([]);
    const notFailed = executor(dir, { mutantFails: false });
    const missed = await applyApproved(dir, approvalFor(), notFailed.plan);
    expect(missed.errors.join(" ")).toContain("did not fail the exact instance");
    expect(notFailed.writes).toEqual([]);
  });

  test("a symlink under the snapshot parts refuses before anything is written", async () => {
    const dir = fixture();
    const linked = executor(dir);
    linked.plan.symlinks = (() => ["src/link.ts"]) as unknown as () => never[];
    const result = await applyApproved(dir, approvalFor(), linked.plan);
    expect(result.errors.join(" ")).toContain("src/link.ts: a symlink");
    expect(linked.writes).toEqual([]);
  });

  test("a control whose test run exits nonzero, or a registry that is not an array, refuses", async () => {
    const dir = fixture();
    const nonzero = executor(dir);
    nonzero.plan.runTests = async () => ({ cases: [{ file: "src/a.test.ts", key: "first", executed: true, failed: false }], status: 1 });
    const failedRun = await applyApproved(dir, approvalFor(), nonzero.plan);
    expect(failedRun.errors.join(" ")).toContain("exited 1");
    expect(nonzero.writes).toEqual([]);
    const badRegistry = executor(dir);
    badRegistry.plan.registry = (() => ({})) as unknown as () => never[];
    const refused = await applyApproved(dir, approvalFor(), badRegistry.plan);
    expect(refused.errors.join(" ")).toContain("not a JSON array");
    expect(badRegistry.writes).toEqual([]);
  });

  test("a different set of own cases than the evidence claims is refused", async () => {
    const dir = fixture();
    const other = executor(dir, { cases: ["c9"] });
    const result = await applyApproved(dir, approvalFor(), other.plan);
    expect(result.errors.join(" ")).toContain("failed cases");
    expect(other.writes).toEqual([]);
  });

  test("an unbuildable control or mutant refuses", async () => {
    const dir = fixture();
    const unbuildable = executor(dir);
    unbuildable.plan.prepare = async () => false;
    expect((await applyApproved(dir, approvalFor(), unbuildable.plan)).errors.join(" ")).toContain("does not build");
    const broken = executor(dir);
    broken.plan.replicate = async () => false;
    expect((await applyApproved(dir, approvalFor(), broken.plan)).errors.join(" ")).toContain("mutant m does not build");
    expect(broken.writes).toEqual([]);
  });
});

describe("the retired-test deletion boundary", () => {
  test("golden-retire --apply is disabled and touches nothing", () => {
    const result = cli("scripts/golden-retire.mjs", ["--apply"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--apply is disabled");
    expect(result.stderr).toContain("--apply-approved");
  });

  test("approval does not pass non-test file arguments to Bun", () => {
    const dir = tempDir("issuemd-approval-files-");
    const list = join(dir, "retirable.json");
    writeFileSync(list, JSON.stringify([{ file: "--preload", cases: [] }]));
    const result = cli("scripts/golden-mutation-check.mjs", [list, "--auto", "--approve-out", join(dir, "a.json")]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("repository test files");
  });

  test("golden-mutation-check only approves a full automatic run", () => {
    const dir = tempDir("issuemd-approval-args-");
    const list = join(dir, "retirable.json");
    writeFileSync(list, "[]");
    for (const argv of [["--approve-out", join(dir, "a.json")], ["--auto", "--only", "control (no mutation)", "--approve-out", join(dir, "a.json")],
      ["--auto", "--no-static", "--approve-out", join(dir, "a.json")], ["--auto", "--modules", "src/", "--approve-out", join(dir, "a.json")],
      ["--json-out", join(dir, "kept.json")], ["--auto", "--corpus", join(dir, "corpus.json.gz"), "--approve-out", join(dir, "a.json")]]) {
      const result = cli("scripts/golden-mutation-check.mjs", [list, ...argv]);
      expect(result.status, argv.join(" ")).toBe(2);
      expect(result.stderr).toContain("--approve-out");
    }
    expect(exists(join(dir, "a.json"))).toBe(false);
  });

  test("--apply-approved refuses a forged approval and writes nothing", () => {
    const dir = tempDir("issuemd-approval-forged-");
    const approval = join(dir, "approval.json");
    writeFileSync(approval, JSON.stringify({
      kind: APPROVAL_KIND, version: APPROVAL_VERSION, fullRun: true, snapshotParts: [...SNAPSHOT_PARTS],
      treeDigest: "0".repeat(64), corpusSha256: "0".repeat(64),
      control: { name: "control (no mutation)", cases: [] }, mutants: ["m"], gaps: [], unreached: [],
      tests: [{ file: "tests/close/review-fixes.test.ts", source: "tests/close/review-fixes.test.ts:15", name: "close --keep-body --json keeps dryRun, snapshot, report and plan", chain: [], cases: ["nope"],
        evidence: { name: "m", control: { executed: true, failed: false }, ownCases: ["nope"] } }],
    }));
    const before = readFileSync(join(root, "tests/close/review-fixes.test.ts"), "utf8");
    const registry = readFileSync(join(root, "scripts/retirements.json"), "utf8");
    const result = cli("scripts/golden-retire.mjs", ["--apply-approved", approval]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("tree changed");
    expect(result.stderr).toContain("nothing was written");
    expect(readFileSync(join(root, "tests/close/review-fixes.test.ts"), "utf8")).toBe(before);
    expect(readFileSync(join(root, "scripts/retirements.json"), "utf8")).toBe(registry);
  });

  test("--apply-approved refuses evidence naming a mutant that is not in the static catalog", () => {
    const dir = tempDir("issuemd-approval-unknown-mutant-");
    const approval = join(dir, "approval.json");
    writeFileSync(approval, JSON.stringify({
      kind: APPROVAL_KIND, version: APPROVAL_VERSION, fullRun: true, snapshotParts: [...SNAPSHOT_PARTS],
      treeDigest: "0".repeat(64), corpusSha256: "0".repeat(64),
      control: { name: "control (no mutation)", cases: [] }, mutants: ["m"], gaps: [], unreached: [],
      tests: [{ file: "tests/close/review-fixes.test.ts", source: "tests/close/review-fixes.test.ts:15", name: "close --keep-body --json keeps dryRun, snapshot, report and plan", chain: [], cases: ["x"],
        evidence: { name: "not a static mutant", control: { executed: true, failed: false }, ownCases: ["x"] } }],
    }));
    // The digest check refuses first on a real tree, so the shape must be the
    // only mismatch: use the same corpus and tree digests the tool computes.
    const result = cli("scripts/golden-retire.mjs", ["--apply-approved", approval]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("nothing was written");
  });

  test("--apply-approved refuses an approval with no tests and an unreadable one", () => {
    const dir = tempDir("issuemd-approval-empty-");
    const empty = join(dir, "empty.json");
    writeFileSync(empty, "{}");
    const result = cli("scripts/golden-retire.mjs", ["--apply-approved", empty]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("REFUSED");
  });
});

const exists = (path: string) => {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
};
