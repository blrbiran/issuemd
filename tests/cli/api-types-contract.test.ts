// Round 74 (spec §4.1, §10 I4): src/api-types.ts may not fall behind the CLI.
// The TypeScript checker reads every type's keys (required or not) and their
// types straight from the file, and each value of the five commands' real
// `--json` output on the fixtures is compared with them, and every declared
// property must be met at least once. There is no second schema to keep in
// step.
import { expect, test } from "bun:test";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { query, run, type QueryCommand } from "../../src/index.js";
import { archiveWrites, makeFixture, pinnedDate, tempDir } from "../kit.js";

const typesPath = fileURLToPath(new URL("../../src/api-types.ts", import.meta.url));
const program = ts.createProgram([typesPath], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, types: [] });
const checker = program.getTypeChecker();
const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(typesPath)!)!);
const typeNamed = (name: string) => {
  const symbol = exported.find((candidate) => candidate.name === name);
  if (!symbol) throw new Error(`src/api-types.ts exports no ${name}`);
  return checker.getDeclaredTypeOfSymbol(symbol);
};

/** A named type's own name, else `fallback` (the path from the nearest named type). */
function labelFor(type: ts.Type, fallback: string): string {
  const name = type.aliasSymbol?.name ?? type.getSymbol()?.name;
  return name && name !== "__type" && name !== "__object" && name !== "Record" ? name : fallback;
}

/**
 * Every mismatch between `value` and `type`, as `path: problem`. Each
 * property met in `value` is added to `seen` as `Owner.key` (anonymous
 * object types extend their owner's label: `CheckJson.limits.source`).
 */
function mismatches(type: ts.Type, value: unknown, path: string, seen: Set<string>, label = labelFor(type, path)): string[] {
  const flags = type.flags;
  if (flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) return [];
  if (type.isUnion()) {
    for (const member of type.types) {
      const tried = new Set<string>();
      if (mismatches(member, value, path, tried, label).length === 0) {
        for (const key of tried) seen.add(key);
        return [];
      }
    }
    return [`${path}: ${JSON.stringify(value)?.slice(0, 60)} is not ${checker.typeToString(type)}`];
  }
  const fail = (expected: string) => [`${path}: expected ${expected}, got ${JSON.stringify(value)?.slice(0, 60)}`];
  if (type.isStringLiteral() || type.isNumberLiteral()) return value === type.value ? [] : fail(JSON.stringify(type.value));
  if (flags & ts.TypeFlags.BooleanLiteral) return value === (checker.typeToString(type) === "true") ? [] : fail(checker.typeToString(type));
  if (flags & ts.TypeFlags.String) return typeof value === "string" ? [] : fail("string");
  if (flags & ts.TypeFlags.Number) return typeof value === "number" ? [] : fail("number");
  if (flags & ts.TypeFlags.Null) return value === null ? [] : fail("null");
  if (flags & ts.TypeFlags.Undefined) return value === undefined ? [] : fail("undefined");
  if (checker.isArrayType(type)) {
    if (!Array.isArray(value)) return fail("an array");
    const [element] = checker.getTypeArguments(type as ts.TypeReference);
    return value.flatMap((item, index) => mismatches(element!, item, `${path}[${index}]`, seen, labelFor(element!, `${label}[]`)));
  }
  if (!(flags & ts.TypeFlags.Object)) throw new Error(`${path}: the contract test does not know ${checker.typeToString(type)}`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail("an object");
  const owner = labelFor(type, label);
  const record = value as Record<string, unknown>;
  const problems: string[] = [];
  const declared = new Set<string>();
  for (const property of checker.getPropertiesOfType(type)) {
    declared.add(property.name);
    const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
    if (!(property.name in record)) {
      if (!optional) problems.push(`${path}.${property.name}: missing`);
      continue;
    }
    seen.add(`${owner}.${property.name}`);
    problems.push(...mismatches(checker.getTypeOfSymbol(property), record[property.name], `${path}.${property.name}`, seen, `${owner}.${property.name}`));
  }
  const index = checker.getIndexInfosOfType(type).find((info) => info.keyType.flags & ts.TypeFlags.String);
  for (const key of Object.keys(record)) {
    if (declared.has(key)) continue;
    if (!index) problems.push(`${path}.${key}: not declared`);
    else problems.push(...mismatches(index.type, record[key], `${path}.${key}`, new Set(), `${owner}[key]`));
  }
  return problems;
}

/** Every declared property under `type`, labelled as `mismatches` records them; named types stop the walk. */
function declaredProperties(type: ts.Type, owner: string, out = new Set<string>()): Set<string> {
  for (const property of checker.getPropertiesOfType(type)) {
    const label = `${owner}.${property.name}`;
    out.add(label);
    const visit = (member: ts.Type, at: string) => {
      if (member.isUnion()) return member.types.forEach((inner) => visit(inner, at));
      if (checker.isArrayType(member)) return visit(checker.getTypeArguments(member as ts.TypeReference)[0]!, `${at}[]`);
      if (member.flags & ts.TypeFlags.Object && labelFor(member, at) === at) declaredProperties(member, at, out);
    };
    visit(checker.getTypeOfSymbol(property), label);
  }
  return out;
}

const TYPE_OF: Record<QueryCommand, string> = { list: "ListJson", show: "ShowJson", counts: "CountsJson", check: "CheckJson", find: "FindJson" };

const dir = tempDir("issuemd-api-types-");
const fixtureText = (name: string) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");
const fixtures = ["canonical-clean.md", "cafe-shaped.md", "crlf-bom.md", "orca-shaped.md"].map((name) => makeFixture(dir, name, fixtureText(name)));

pinnedDate("2026-12-09");

/**
 * The fixtures print no close note, cited row, unreadable row, archive-file
 * hit or diagnostic with expected/actual, so two ledgers are built for them:
 * `rich.md` (a close note kept in 附录, a W225 table, an E106 title mismatch,
 * a row with one cell too many) and `archived.md` (a body closed into the
 * archive file).
 */
async function builtLedgers(): Promise<string[]> {
  const rich = makeFixture(dir, "rich.md", fixtureText("canonical-clean.md"));
  const legacy = process.env.ISSUEMD_TEST_CLOSED_RECORDS;
  try {
    process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
    expect((await run(["close", rich, "3", "--note", "复核通过", "--status", "已修", "--keep-body"])).code).toBe(0);
  } finally {
    if (legacy === undefined) delete process.env.ISSUEMD_TEST_CLOSED_RECORDS;
    else process.env.ISSUEMD_TEST_CLOSED_RECORDS = legacy;
  }
  expect((await run(["new", rich, "--title", "Strict warning with an issue id"])).code).toBe(0);
  const edited = readFileSync(rich, "utf8")
    .replace("## 索引", "## 变更记录\n\n| # | 摘要 |\n|---|---|\n| 90 | 第一轮复核 |\n\n## 索引")
    .replace("### Issue 4: 长列表滚动掉帧", "### Issue 4: 长列表滚动卡顿")
    .replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度不可调 | 多一列 |");
  writeFileSync(rich, edited);
  if (!archiveWrites) return [rich];
  const archived = makeFixture(dir, "archived.md", fixtureText("canonical-clean.md"));
  expect((await run(["close", archived, "3", "--note", "复核通过", "--status", "已修"])).code).toBe(0);
  // The same ledger without its archive file: one strict W278 with `file` and `ids`.
  const alone = makeFixture(dir, "alone.md", readFileSync(archived, "utf8"));
  // A closed row in the archive file, and the same ledger without that file.
  const moved = makeFixture(dir, "moved.md", readFileSync(archived, "utf8"));
  copyFileSync(archived.replace(/\.md$/u, ".archive.md"), moved.replace(/\.md$/u, ".archive.md"));
  const token = JSON.parse((await run(["expunge", moved, "3", "--dry-run", "--json"])).stdout).ifUnchanged;
  expect((await run(["expunge", moved, "3", "--if-unchanged", token])).code).toBe(0);
  const lost = makeFixture(dir, "lost.md", readFileSync(moved, "utf8"));
  return [rich, archived, alone, moved, lost];
}

/**
 * Declared properties no fixture can produce. Each entry says why; the list
 * is empty on a platform with archive writes.
 */
const UNPRODUCIBLE = new Set([
  // The renderer exposes expected/actual when present, but the current
  // diagnostics that supply these fields are errors, not warnings.
  "WarningJson.expected", "WarningJson.actual",
  ...(archiveWrites ? [] : [
  // An archive-file hit needs a body closed into the archive file, which this
  // platform cannot write (round 70).
    "FindMatchJson.file", "CloseNoteJson.recordPointerLine",
    // Nor can it move a closed row there (round 32).
    "CountsData.closedUnreadable", "ListedIssueJson.archiveFile", "ShowJson.archiveFile",
    // So does the one strict warning that names a file (W278).
    "WarningJson.file", "WarningJson.ids", "CheckJson.strict.failures[].file", "CheckJson.strict.failures[].ids",
  ]),
]);

test("every --json document of the five read commands matches src/api-types.ts", async () => {
  const runs: [QueryCommand, Awaited<ReturnType<typeof query>>][] = [];
  for (const file of [...fixtures, ...await builtLedgers()]) {
    for (const options of [{}, { closed: true }, { all: true }]) runs.push(["list", await query("list", file, options)]);
    runs.push(["counts", await query("counts", file)]);
    runs.push(["check", await query("check", file)]);
    runs.push(["check", await query("check", file, { strict: true })]);
    for (const pattern of ["Issue", "的", "|", "根因", "no such text"]) runs.push(["find", await query("find", file, { pattern })]);
    for (let id = 1; id <= 20; id++) runs.push(["show", await query("show", file, { id: String(id) })]);
  }
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const [command, result] of runs) {
    if (result.ok) problems.push(...mismatches(typeNamed(TYPE_OF[command]), result.data, command, seen));
    else if (result.error) problems.push(...mismatches(typeNamed("FailureJson"), result.error, `${command} (failure)`, seen));
  }
  expect(problems).toEqual([]);
  // Every declared property of every exported type was met in real output
  // (QueryData only maps command names to documents).
  const declared = new Set<string>();
  for (const symbol of exported) {
    if (symbol.name !== "QueryData") declaredProperties(checker.getDeclaredTypeOfSymbol(symbol), symbol.name, declared);
  }
  expect([...declared].filter((key) => !seen.has(key) && !UNPRODUCIBLE.has(key))).toEqual([]);
  expect([...UNPRODUCIBLE].filter((key) => !declared.has(key))).toEqual([]);
});

test("the check notices a missing key, a wrong type and an undeclared key", () => {
  const seen = new Set<string>();
  const counts = { file: "f", snapshot: "s", counts: { open: 1, closed: 0, byStatus: {}, byPriority: { open: {}, closed: {} } }, diagnostics: { errors: [], warnings: [] } };
  expect(mismatches(typeNamed("CountsJson"), counts, "counts", seen)).toEqual([]);
  const { snapshot: _, ...noSnapshot } = counts;
  expect(mismatches(typeNamed("CountsJson"), noSnapshot, "counts", seen)).toEqual(["counts.snapshot: missing"]);
  expect(mismatches(typeNamed("CountsJson"), { ...counts, counts: { ...counts.counts, open: "1" } }, "counts", seen))
    .toEqual(['counts.counts.open: expected number, got "1"']);
  expect(mismatches(typeNamed("DiagnosticsJson"), { ...counts.diagnostics, notes: [] }, "diagnostics", seen))
    .toEqual(["diagnostics.notes: not declared"]);
  expect(mismatches(typeNamed("ListedIssueJson"), { id: "1", ids: ["1"], count: 1, status: "s", priority: "", summary: "t", table: "stray" }, "issue", seen))
    .toEqual(['issue.table: "stray" is not "open" | "closed" | undefined']);
});
