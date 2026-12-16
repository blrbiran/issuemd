/**
 * The fail-closed half of golden retirement (round 78, S78-1).
 *
 * A test may be deleted only through an approval `golden-mutation-check.mjs
 * --approve-out` writes from the in-memory evidence of one full automatic run,
 * and that `golden-retire.mjs --apply-approved` then re-proves from scratch.
 * The approval binds:
 *
 *  - the exact bytes of the tree the proof ran on (`treeDigest` over the same
 *    parts the mutation snapshot copies), not a commit name;
 *  - the exact bytes of the default `golden/corpus/` streams;
 *  - for every test: file, source line, describe chain, rendered name and
 *    every corpus case id, plus the run evidence -- the test's exact JUnit
 *    instance executed and passed under the unmutated control, and at least
 *    one non-control STATIC mutant (a resident `find`/`replace` edit, which
 *    lives in the reviewed source tree) failed that same instance while
 *    failing one of that test's own corpus cases.
 *
 * A parameterized or otherwise ambiguous name (`%s`, `${…}`, or more than one
 * JUnit instance with the same key) is refused: it cannot name one executed
 * instance. File matching is exact (resolved against the snapshot root), never
 * by basename.
 *
 * The JSON is never trusted on its own and is never executed: it only names
 * what to re-prove. `applyApproved` re-derives the digests and the candidate
 * list from the current tree, regenerates the trust anchor (the static mutant
 * catalog) from the current scripts and sources, and for each approved test
 * re-executes the exact JUnit instance on the unmutated tree and under the
 * named static mutant, requiring the same own cases. Any difference refuses,
 * and nothing is written. Every file is planned in memory and its kept
 * statements are proven byte-identical before a single write.
 *
 * The registry (`scripts/retirements.json`) is written only by that path; the
 * old `golden-retire --apply` is disabled because it never proved anything.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { applyMutant, BLIND_SPOTS, locateMutant, RESIDENT, RETIRED_REACH } from "./golden-mutants.mjs";
import { describeRanges, testRanges } from "./test-ranges.mjs";
import { DEFAULT_CORPUS_DIR, corpusSha256 } from "./golden-corpus.mjs";
export { corpusSha256 };

/** The tree parts the mutation snapshot copies, in digest order. */
export const SNAPSHOT_PARTS = Object.freeze([
  "src", "tests", "bin", "scripts", "fixtures", DEFAULT_CORPUS_DIR,
  "TEMPLATE.md", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.test.json", "bunfig.toml",
]);

export const APPROVAL_KIND = "issuemd-golden-retirement-approval";
export const APPROVAL_VERSION = 1;

/** The name as the test runner prints it: JS string escapes resolved. */
export const unescapeName = (name) => String(name).replace(/\\(.)/g, (_, char) => ({ n: "\n", t: "\t" })[char] ?? char);

/** A parameterized name cannot identify one executed JUnit instance. */
export const isParameterized = (name) => /%[sdjoip#]|\$\{[^}]*\}/.test(name);

const walk = (directory, root, records) => {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = join(directory, entry.name);
    const path = relative(root, full).split(sep).join("/");
    if (entry.isDirectory()) walk(full, root, records);
    else if (entry.isSymbolicLink()) records.push({ path, kind: "symlink", value: readlinkSync(full).split(sep).join("/") });
    else if (entry.isFile()) records.push({ path, kind: "file", bytes: readFileSync(full) });
  }
};

/**
 * One digest over every byte the proof depends on: relative paths, file
 * contents, and symlink targets under `parts`. A missing part is recorded as
 * missing (the mutation snapshot copies what exists). `node_modules` and build
 * outputs are outside `parts`, so they cannot make two runs look different.
 */
export function treeDigest(root, parts = SNAPSHOT_PARTS) {
  const records = [];
  for (const part of [...parts].sort()) {
    const full = join(root, part);
    let stat;
    try {
      stat = lstatSync(full);
    } catch (error) {
      if (error.code === "ENOENT") {
        records.push({ path: part, kind: "missing" });
        continue;
      }
      throw error;
    }
    if (stat.isDirectory()) walk(full, root, records);
    else if (stat.isSymbolicLink()) records.push({ path: part, kind: "symlink", value: readlinkSync(full).split(sep).join("/") });
    else records.push({ path: part, kind: "file", bytes: readFileSync(full) });
  }
  records.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hash = createHash("sha256");
  for (const record of records) {
    hash.update(record.path);
    hash.update("\0");
    hash.update(record.kind);
    hash.update("\0");
    if (record.kind === "file") {
      hash.update(String(record.bytes.length));
      hash.update("\0");
      hash.update(record.bytes);
    } else if (record.kind === "symlink") {
      hash.update(record.value);
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

/**
 * The symlinks under the snapshot parts (none are expected). A mutation write
 * through a copied symlink would reach the live tree, so approval mode removes
 * every symlink from a snapshot rather than copying it.
 */
export function snapshotSymlinks(root, parts = SNAPSHOT_PARTS) {
  const records = [];
  for (const part of parts) {
    const full = join(root, part);
    let stat;
    try {
      stat = lstatSync(full);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) records.push(part);
    else if (stat.isDirectory()) walkLinks(full, root, records);
  }
  return records;
}

const walkLinks = (directory, root, records) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isSymbolicLink()) records.push(relative(root, full).split(sep).join("/"));
    else if (entry.isDirectory()) walkLinks(full, root, records);
  }
};


/** A repository-relative test file path; no `..`, no absolute names. */
export function isTestPath(file) {
  return typeof file === "string" &&
    /^(?:src|tests)\/(?!\.{1,2}\/)[\w.-]+(?:\/(?!\.{1,2}\/)[\w.-]+)*\.test\.[cm]?[tj]s$/.test(file);
}

/** The key bun's JUnit gives a test inside its file (describe names then the test name). */
export const junitKey = (test) => [...test.chain, test.name].join(" > ");

/**
 * Whether a JUnit `file` names the repository-relative `testFile`. Resolved
 * against the snapshot root, so an absolute file, a relative file and a
 * Windows-separated path all compare by full identity. A basename match alone
 * (the round-77 unsoundness) is never enough.
 */
export function sameFile(file, testFile, root) {
  if (typeof file !== "string" || typeof testFile !== "string") return false;
  const onPosix = (value) => value.split("\\").join("/");
  const wanted = onPosix(testFile);
  if (file === wanted) return true;
  if (!root) return false;
  const resolved = resolve(root, file);
  const rel = onPosix(relative(root, resolved));
  return rel !== "" && !rel.startsWith("../") && rel === wanted;
}

/** The approval identity of a test: full file, chain and rendered name. */
export const testIdentity = (test) => `${test.file}\0${test.chain.join("\0")}\0${test.name}`;

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
const sameArray = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
const positiveLine = (source) => {
  const match = /^(.+):([1-9]\d*)$/.exec(typeof source === "string" ? source : "");
  return match ? Number(match[2]) : undefined;
};

const decode = (value) => value?.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Every test case of a bun JUnit report: `{ file, key, executed, failed }` (the key `describe > … > name`). */
export function junitCases(text) {
  const cases = [];
  const stack = [];
  for (const match of text.matchAll(/<(\/?)(testsuite|testcase)\b([^>]*?)(\/?)>/g)) {
    const [, closing, kind, attrs, selfClosing] = match;
    if (kind === "testsuite") {
      if (closing) stack.pop();
      else stack.push({ name: decode(/\sname="([^"]*)"/.exec(attrs)?.[1]), file: /\sfile="([^"]*)"/.exec(attrs)?.[1] });
      continue;
    }
    if (closing) continue;
    const body = selfClosing ? "" : text.slice(match.index + match[0].length, text.indexOf("</testcase>", match.index));
    const file = /\sfile="([^"]*)"/.exec(attrs)?.[1] ?? stack.find((suite) => suite.file)?.file;
    cases.push({
      file,
      key: [...stack.slice(1).map((suite) => suite.name), decode(/\sname="([^"]*)"/.exec(attrs)?.[1])].join(" > "),
      executed: !/<skipped\b/.test(body),
      failed: /<failure\b/.test(body),
    });
  }
  return cases;
}

/**
 * The evidence rule for one proof. `control.cases` are every JUnit testcase of
 * the unmutated run; each mutant is `{ name, edits?, blindSpot?, failures:
 * [{ file, key }], failingCases: string[] }` where failures are the testcases
 * that failed and failingCases the corpus case ids that failed.
 *
 * A test qualifies only when exactly one control instance executed, was not
 * skipped and did not fail, and at least one non-control STATIC mutant failed
 * that exact instance while failing one of the test's own cases. A generated
 * mutant (a range, not in the reviewed catalog) or a blind-spot mutant cannot
 * be the only proof: neither is reproducible from the trusted source on apply.
 * A mutant that fails the instance while none of its own cases fails is a gap;
 * a test no qualifying mutant reaches is unreached; either one refuses the
 * whole approval.
 */
export function judgeEvidence({ retirable, control, mutants, root }) {
  const errors = [];
  const gaps = [];
  const unreached = [];
  const tests = [];
  const controlCases = control?.cases ?? [];
  for (const test of retirable) {
    const key = testIdentity(test);
    if (!isTestPath(test.file)) {
      errors.push(`${key}: not a repository test file`);
      continue;
    }
    const sourceLine = positiveLine(test.source);
    if (sourceLine === undefined || test.source !== `${test.file}:${sourceLine}`) {
      errors.push(`${key}: source ${test.source} is not ${test.file}:<line>`);
      continue;
    }
    if (typeof test.name !== "string" || test.name === "") {
      errors.push(`${key}: empty test name`);
      continue;
    }
    if (isParameterized(test.name)) {
      errors.push(`${key}: parameterized test name cannot name one executed instance`);
      continue;
    }
    if (!isStringArray(test.chain) || !Array.isArray(test.cases) || test.cases.length === 0 || !isStringArray(test.cases)) {
      errors.push(`${key}: chain or cases are malformed`);
      continue;
    }
    if (test.mutating === false) {
      // The list came from a run where no mutant built: it is no evidence.
      unreached.push(key);
      continue;
    }
    const instances = controlCases.filter((item) => sameFile(item.file, test.file, root) && item.key === junitKey(test));
    if (instances.length !== 1) {
      errors.push(`${key}: the control did not execute exactly one instance (${instances.length}); an absent, skipped or ambiguous instance is not a control`);
      continue;
    }
    const [instance] = instances;
    if (!instance.executed) {
      errors.push(`${key}: the control instance was skipped`);
      continue;
    }
    if (instance.failed) {
      errors.push(`${key}: the control instance failed unmutated; it cannot be the oracle`);
      continue;
    }
    const proof = [];
    let gapped = false;
    for (const mutant of mutants ?? []) {
      if (mutant.control) continue;
      const failed = (mutant.failures ?? []).some((failure) => sameFile(failure.file, test.file, root) && failure.key === junitKey(test));
      if (!failed) continue;
      const ownCases = (mutant.failingCases ?? []).filter((id) => test.cases.includes(id));
      if (ownCases.length === 0) {
        gaps.push(`${key} under ${mutant.name}: the instance failed while none of its own cases did`);
        gapped = true;
        continue;
      }
      // Only a static (reviewed-source) mutant is reproducible on apply.
      if (!Array.isArray(mutant.edits) || mutant.blindSpot) continue;
      proof.push({ name: mutant.name, ownCases, blindSpot: false });
    }
    if (gapped) continue;
    if (proof.length === 0) {
      unreached.push(key);
      continue;
    }
    proof.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    tests.push({
      file: test.file,
      source: test.source,
      name: test.name,
      chain: [...test.chain],
      cases: [...test.cases],
      evidence: {
        name: proof[0].name,
        control: { instance: `${test.file}\0${junitKey(test)}`, executed: true, failed: false },
        ownCases: proof[0].ownCases,
      },
    });
  }
  return { errors, gaps, unreached, tests };
}

/**
 * Validate an approval against the current tree. `context` is
 * `{ treeDigest, corpusSha256, candidates, corpus }`, where `candidates` are
 * the tests the current retirement judgement accepts (`{ file, source, name,
 * chain, cases, reasons }`, names already unescaped) and `corpus` is the
 * parsed corpus (`{ cases: [{ id, expected }] }`).
 *
 * Every check is a refusal: an unknown kind or version, a missing field, a
 * digest that does not match, a parameterized identity, an approval entry that
 * is not byte-for-byte the current candidate, a case that is no longer
 * recorded, or any recorded gap/unreached list that is non-empty.
 */
export function validateApproval(approval, context) {
  const errors = [];
  if (!isPlainObject(approval)) return { errors: ["approval is not an object"] };
  if (approval.kind !== APPROVAL_KIND) errors.push(`approval kind is not ${APPROVAL_KIND}`);
  if (approval.version !== APPROVAL_VERSION) errors.push(`approval version is not ${APPROVAL_VERSION}`);
  if (approval.fullRun !== true) errors.push("approval was not written by a full run");
  if (context.corpus?.curated) errors.push("a curated replay is not a complete test harvest; it cannot authorize test deletion");
  if (approval.treeDigest !== context.treeDigest) errors.push("the tree changed since the proof (treeDigest differs)");
  if (approval.corpusSha256 !== context.corpusSha256) errors.push("the corpus changed since the proof (corpusSha256 differs)");
  if (!isStringArray(approval.snapshotParts) || !sameArray(approval.snapshotParts, SNAPSHOT_PARTS)) {
    errors.push("approval snapshotParts do not match the current snapshot scope");
  }
  if (!isStringArray(approval.gaps) || approval.gaps.length !== 0) errors.push("approval records gaps");
  if (!isStringArray(approval.unreached) || approval.unreached.length !== 0) errors.push("approval records unreached tests");
  if (!isPlainObject(approval.control) || approval.control.name !== "control (no mutation)" ||
    !Array.isArray(approval.control.cases) || approval.control.cases.length === 0) {
    errors.push("approval has no executed control cases");
  }
  if (!isStringArray(approval.mutants) || approval.mutants.length === 0) errors.push("approval names no mutants");
  if (!Array.isArray(approval.tests) || approval.tests.length === 0) {
    errors.push("approval has no tests");
    if (!Array.isArray(approval.tests)) return { errors };
  }
  const recorded = new Map((context.corpus?.cases ?? []).filter((item) => item.expected).map((item) => [item.id, item]));
  const byIdentity = new Map(context.candidates.map((candidate) => [testIdentity(candidate), candidate]));
  const seen = new Set();
  for (const [index, test] of approval.tests.entries()) {
    const where = `approval.tests[${index}]`;
    if (!isPlainObject(test)) {
      errors.push(`${where} is not an object`);
      continue;
    }
    if (!isTestPath(test.file)) errors.push(`${where}: file is not a repository test file`);
    if (typeof test.file === "string") {
      const line = positiveLine(test.source);
      if (line === undefined || test.source !== `${test.file}:${line}`) errors.push(`${where}: source does not name a line of its file`);
    }
    if (!isStringArray(test.chain)) errors.push(`${where}: chain is not a string array`);
    if (typeof test.name !== "string" || test.name === "") errors.push(`${where}: name is empty`);
    else if (isParameterized(test.name)) errors.push(`${where}: parameterized name cannot name one executed instance`);
    if (!isStringArray(test.cases) || test.cases.length === 0) errors.push(`${where}: cases are missing`);
    else {
      for (const id of test.cases) if (!recorded.has(id)) errors.push(`${where}: case ${id} is missing or unrecorded in the corpus`);
      if (new Set(test.cases).size !== test.cases.length) errors.push(`${where}: cases repeat`);
    }
    if (isPlainObject(test.evidence)) {
      if (typeof test.evidence.name !== "string" || test.evidence.name === "") errors.push(`${where}: evidence names no mutant`);
      const control = test.evidence.control;
      if (!isPlainObject(control) || control.executed !== true || control.failed !== false) {
        errors.push(`${where}: evidence does not show an executed, passing control instance`);
      }
      if (!isStringArray(test.evidence.ownCases) || test.evidence.ownCases.length === 0) errors.push(`${where}: evidence names no own case`);
      else if (!isStringArray(test.cases) || test.evidence.ownCases.some((id) => !test.cases.includes(id))) {
        errors.push(`${where}: evidence fails a case that is not this test's`);
      }
    } else errors.push(`${where}: evidence is missing`);
    if (typeof test.file !== "string" || !isStringArray(test.chain) || typeof test.name !== "string") continue;
    const identity = testIdentity(test);
    if (seen.has(identity)) errors.push(`${where}: duplicate identity`);
    seen.add(identity);
    const candidate = byIdentity.get(identity);
    if (!candidate) {
      errors.push(`${where}: ${test.source} ${[...test.chain, test.name].join(" > ")} is not a current retirable candidate`);
      continue;
    }
    if (candidate.source !== test.source) errors.push(`${where}: source moved (${candidate.source} != ${test.source})`);
    if (!sameArray(candidate.cases, test.cases)) errors.push(`${where}: cases differ from the current candidate`);
    if (candidate.reasons !== undefined && candidate.reasons.length !== 0) errors.push(`${where}: the current candidate has refusals`);
  }
  return { errors };
}

/** How far removing a statement reaches: its trailing `;`, newline and one blank line (round 72). */
function removalEnd(text, range) {
  let end = range.endOffset;
  while (text[end] === ";") end++;
  if (text[end] === "\n") end++;
  if (text[end] === "\n" && (range.offset === 0 || text[range.offset - 1] === "\n") && text[range.offset - 2] === "\n") end++;
  return end;
}

/**
 * Plan every write from an already validated approval, without touching the
 * repository. For each file it locates exactly the approved test statements,
 * removes them from the end, and proves the bytes of every statement it keeps
 * are unchanged (by shifted offset) before it plans a write. A file is deleted
 * only when all of its tests were approved and none remain.
 *
 * Returns `{ errors, changes }`; `changes` is an array of
 * `{ file, path, delete, before, after, removed }`. Any error means the caller
 * must write nothing.
 */
export function planApply(root, approval) {
  const errors = [];
  const changes = [];
  const tests = Array.isArray(approval?.tests) ? approval.tests : [];
  const byFile = new Map();
  for (const test of tests) {
    const list = byFile.get(test.file) ?? [];
    list.push(test);
    byFile.set(test.file, list);
  }
  for (const [file, entries] of byFile) {
    if (!isTestPath(file)) {
      errors.push(`${file}: not a repository test file`);
      continue;
    }
    const malformed = entries.filter((entry) => typeof entry?.file !== "string" || typeof entry.name !== "string" || !isStringArray(entry.chain) || !isStringArray(entry.cases));
    if (malformed.length) {
      errors.push(`${file}: ${malformed.length} malformed approval entr${malformed.length === 1 ? "y" : "ies"}`);
      continue;
    }
    const path = resolve(root, file);
    const rel = relative(root, path).split(sep).join("/");
    if (rel !== file || rel.startsWith("../") || isAbsolute(rel)) {
      errors.push(`${file}: escapes the repository`);
      continue;
    }
    let before;
    try {
      before = readFileSync(path, "utf8");
    } catch {
      errors.push(`${file}: cannot be read`);
      continue;
    }
    const ranges = testRanges(path);
    const describes = describeRanges(path);
    const chainOf = (range) => describes.filter((describe) => describe.offset < range.offset && range.endOffset <= describe.endOffset)
      .map((describe) => unescapeName(describe.name));
    const chosen = [];
    for (const entry of entries) {
      const line = positiveLine(entry.source);
      if (entry.source !== `${file}:${line}`) {
        errors.push(`${entry.source}: source is not a line of ${file}`);
        continue;
      }
      const matches = ranges.filter((range) => range.start === line && unescapeName(range.name) === entry.name &&
        sameArray(chainOf(range), entry.chain));
      if (matches.length !== 1) {
        errors.push(`${entry.source} ${[...entry.chain, entry.name].join(" > ")}: ${matches.length} matching test statement(s) in ${file}`);
        continue;
      }
      chosen.push({ entry, range: matches[0] });
    }
    if (new Set(chosen.map(({ range }) => range.offset)).size !== chosen.length) {
      errors.push(`${file}: two approval entries name the same test statement`);
      continue;
    }
    const cuts = [...chosen].sort((a, b) => b.range.offset - a.range.offset);
    let after = before;
    const removed = [];
    for (const { range } of cuts) {
      const end = removalEnd(after, range);
      after = after.slice(0, range.offset) + after.slice(end);
      removed.push({ offset: range.offset, length: end - range.offset });
    }
    const removedOffsets = new Set(removed.map((cut) => cut.offset));
    const kept = ranges.filter((range) => !removedOffsets.has(range.offset));
    for (const range of kept) {
      const shift = removed.filter((cut) => cut.offset < range.offset).reduce((sum, cut) => sum + cut.length, 0);
      const at = range.offset - shift;
      const original = before.slice(range.offset, range.endOffset);
      if (after.slice(at, at + original.length) !== original) {
        errors.push(`${file}: removing the approved statements would change another test at L${range.start}`);
        break;
      }
    }
    const deleteFile = kept.length === 0;
    if (deleteFile && kept.length + chosen.length !== ranges.length) {
      errors.push(`${file}: would delete a file that still holds unapproved tests`);
    }
    changes.push({ file, path, delete: deleteFile, before, after, removed: chosen.map(({ entry }) => entry.source) });
  }
  return { errors, changes };
}

/** The reviewed static mutant catalog (scripts/golden-mutants.mjs), by name. */
export function staticCatalog() {
  return new Map([...RESIDENT, ...RETIRED_REACH, ...BLIND_SPOTS].map((mutant) => [mutant.name, mutant]));
}

/**
 * Regenerate the trust anchor from the current tree: the named static mutants,
 * located against the reviewed sources. Nothing here comes from the approval
 * except names; an edit is never read out of the JSON.
 */
export function locateEvidence(root, approval) {
  const sources = readdirSync(join(root, "src"), { recursive: true })
    .filter((name) => name.endsWith(".ts") && !/\.(test|d)\.ts$/.test(name))
    .sort()
    .map((name) => ({ file: `src/${name.split("\\").join("/")}`, text: readFileSync(join(root, "src", name), "utf8") }));
  const catalog = staticCatalog();
  const located = new Map();
  for (const test of approval.tests ?? []) {
    for (const name of [test.evidence?.name, ...(test.evidence?.mutants ?? []).map((mutant) => mutant.name)]) {
      if (!name || located.has(name)) continue;
      const definition = catalog.get(name);
      if (!definition) {
        located.set(name, undefined);
        continue;
      }
      located.set(name, locateMutant(definition, sources));
    }
  }
  return located;
}

/**
 * Re-prove and apply an approval. `plan` supplies the pieces:
 *
 *   snapshot(dir)             copy the current tree into `dir`
 *   fresh()                   a fresh directory for one run
 *   prepare(dir)              build the unmutated copy; false where it does not build
 *   replicate(dir)            build the mutated copy; false where it does not build
 *   runTests(dir, files)      `{ cases: junitCases }` of the retirable files
 *   verify(dir, caseIds)      the corpus case ids that fail (`[]` for all)
 *   mutants                   the regenerated static catalog, by name
 *   treeDigest()             the tree digest to re-check (default: treeDigest(root))
 *   corpusPath               the corpus file the digests bind
 *   registry()               the parsed registry (must be an array, checked first)
 *   registryText()           the registry's current bytes, read before writing
 *   write(path, text) / remove(path) / saveRegistry(entries, expectedText)
 *
 * Nothing is written until every file has planned cleanly and every approved
 * test has been re-proven on this checkout. A mutant the plan cannot resolve
 * refuses; a definition is never taken from the approval.
 */
export async function applyApproved(root, approval, plan) {
  const errors = [];
  const require_ = (ok, message) => { if (!ok) errors.push(message); return ok; };
  const runIn = async (mutant) => {
    const dir = plan.fresh();
    try {
      plan.snapshot(dir);
      if (mutant) {
        const target = join(dir, mutant.file);
        try {
          writeFileSync(target, applyMutant(readFileSync(target, "utf8"), mutant));
        } catch (error) {
          return { error: `${mutant.name}: ${error.message}` };
        }
      }
      if (!(await (mutant ? plan.replicate(dir) : plan.prepare(dir)))) return { unbuildable: true };
      const { cases, status } = await plan.runTests(dir, [...new Set((approval.tests ?? []).map((test) => test.file))]);
      const failingCases = new Set(await plan.verify(dir, mutant ? [...new Set((approval.tests ?? []).flatMap((test) => test.cases))] : []));
      return { cases, status, failingCases };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const control = await runIn(undefined);
  if (control.error) errors.push(control.error);
  if (!require_(!control.unbuildable, "the current tree does not build")) return { errors, changes: [] };
  // Nothing is written from a snapshot that copied a symlink (a write through
  // it would reach the live tree); the plan is the one that copies.
  for (const link of plan.symlinks ? plan.symlinks() : []) errors.push(`${link}: a symlink under the snapshot parts`);
  // The unmutated tree must fail no corpus case and the runner must exit 0:
  // otherwise the corpus or the tree itself is broken.
  require_(control.status === 0, `the control test run exited ${control.status}, not 0`);
  require_((control.failingCases?.size ?? 0) === 0, `the control failed ${control.failingCases?.size ?? 0} corpus case(s)`);
  // The registry must be a JSON array before anything can be removed.
  const registry = plan.registry();
  require_(Array.isArray(registry), "the retirement registry is not a JSON array");
  const keys = (cases, test) => (cases ?? []).filter((item) => sameFile(item.file, test.file, root) && item.key === junitKey(test));
  for (const test of approval.tests ?? []) {
    const instances = keys(control.cases, test);
    require_(instances.length === 1, `${test.source}: the control re-run did not execute exactly one instance (${instances.length})`);
    const [instance] = instances;
    if (instance) {
      require_(instance.executed, `${test.source}: the control instance was skipped`);
      require_(!instance.failed, `${test.source}: the control instance failed unmutated`);
    }
    const mutant = plan.mutants?.get(test.evidence?.name);
    if (!require_(mutant !== undefined, `${test.source}: evidence mutant ${test.evidence?.name} is not in the current static catalog`)) continue;
    const run = await runIn(mutant);
    if (run.error) {
      errors.push(run.error);
      continue;
    }
    if (run.unbuildable) {
      errors.push(`${test.source}: mutant ${mutant.name} does not build on this tree`);
      continue;
    }
    require_(keys(run.cases, test).some((item) => item.failed), `${test.source}: mutant ${mutant.name} did not fail the exact instance`);
    const own = [...(run.failingCases ?? [])].filter((id) => test.cases.includes(id)).sort();
    require_(sameArray(own, [...(test.evidence?.ownCases ?? [])].sort()), `${test.source}: mutant ${mutant.name} failed cases ${JSON.stringify(own)}, not ${JSON.stringify(test.evidence?.ownCases)}`);
  }

  // Every removal planned in memory, and every kept statement byte-identical.
  const planned = planApply(root, approval);
  errors.push(...planned.errors);

  // Still the same tree and corpus as the one re-proved, and every planned
  // file (and the registry) still holds the bytes the plan was derived from.
  const treeNow = plan.treeDigest ? plan.treeDigest() : treeDigest(root);
  if (treeNow !== approval.treeDigest) errors.push("the tree changed while re-proving (treeDigest differs)");
  if (plan.corpusPath !== undefined && corpusSha256(plan.corpusPath) !== approval.corpusSha256) errors.push("the corpus changed while re-proving (corpusSha256 differs)");
  for (const change of planned.changes) {
    let current;
    try {
      current = readFileSync(change.path, "utf8");
    } catch {
      current = undefined;
    }
    if (current !== change.before) errors.push(`${change.file}: changed on disk while re-proving`);
  }
  const registryText = plan.registryText();

  // Only now write; then record each retirement.
  if (errors.length) return { errors, changes: [] };
  for (const change of planned.changes) {
    if (change.delete) plan.remove(change.path);
    else plan.write(change.path, change.after);
  }
  const entries = [...registry];
  for (const test of approval.tests ?? []) {
    entries.push({
      old: [fileStem(test.file), ...test.chain, test.name].join(" > "),
      oracle: "golden",
      source: test.source,
      cases: test.cases,
    });
  }
  plan.saveRegistry(entries, registryText);
  return { errors, changes: planned.changes };
}

const fileStem = (file) => file.slice(file.lastIndexOf("/") + 1).replace(/\.test\.[cm]?[tj]s$/, "");
