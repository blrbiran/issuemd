// Round 74 (spec §4.1, §10 I4): src/api-types.ts may not fall behind the CLI.
// The TypeScript checker reads every type's keys (required or not) and their
// types straight from the file, and each value of the five commands' real
// `--json` output on the fixtures is compared with them. There is no second
// schema to keep in step.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { query, type QueryCommand } from "../src/index.js";
import { makeFixture, tempDir } from "./kit.js";

const typesPath = fileURLToPath(new URL("../src/api-types.ts", import.meta.url));
const program = ts.createProgram([typesPath], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, types: [] });
const checker = program.getTypeChecker();
const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(typesPath)!)!);
const typeNamed = (name: string) => {
  const symbol = exported.find((candidate) => candidate.name === name);
  if (!symbol) throw new Error(`src/api-types.ts exports no ${name}`);
  return checker.getDeclaredTypeOfSymbol(symbol);
};

/** Every mismatch between `value` and `type`, as `path: problem`. */
function mismatches(type: ts.Type, value: unknown, path: string, seen: Set<string>): string[] {
  const flags = type.flags;
  if (flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) return [];
  if (type.isUnion()) {
    const tries = type.types.map((member) => mismatches(member, value, path, seen));
    return tries.some((problems) => problems.length === 0) ? [] : [`${path}: ${JSON.stringify(value)?.slice(0, 60)} is not ${checker.typeToString(type)}`];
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
    return value.flatMap((item, index) => mismatches(element!, item, `${path}[${index}]`, seen));
  }
  if (!(flags & ts.TypeFlags.Object)) throw new Error(`${path}: the contract test does not know ${checker.typeToString(type)}`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail("an object");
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
    seen.add(`${checker.typeToString(type)}.${property.name}`);
    problems.push(...mismatches(checker.getTypeOfSymbol(property), record[property.name], `${path}.${property.name}`, seen));
  }
  const index = checker.getIndexInfosOfType(type).find((info) => info.keyType.flags & ts.TypeFlags.String);
  for (const key of Object.keys(record)) {
    if (declared.has(key)) continue;
    if (!index) problems.push(`${path}.${key}: not declared`);
    else problems.push(...mismatches(index.type, record[key], `${path}.${key}`, seen));
  }
  return problems;
}

const TYPE_OF: Record<QueryCommand, string> = { list: "ListJson", show: "ShowJson", counts: "CountsJson", check: "CheckJson", find: "FindJson" };

const dir = tempDir("issuemd-api-types-");
const fixtures = ["canonical-clean.md", "cafe-shaped.md", "crlf-bom.md", "orca-shaped.md"].map((name) =>
  makeFixture(dir, name, readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8")));

test("every --json document of the five read commands matches src/api-types.ts", async () => {
  const runs: [QueryCommand, Awaited<ReturnType<typeof query>>][] = [];
  for (const file of fixtures) {
    for (const options of [{}, { closed: true }, { all: true }]) runs.push(["list", await query("list", file, options)]);
    runs.push(["counts", await query("counts", file)]);
    runs.push(["check", await query("check", file)]);
    runs.push(["check", await query("check", file, { strict: true })]);
    for (const pattern of ["Issue", "的", "|", "no such text"]) runs.push(["find", await query("find", file, { pattern })]);
    for (let id = 1; id <= 20; id++) runs.push(["show", await query("show", file, { id: String(id) })]);
  }
  const seen = new Set<string>();
  const problems: string[] = [];
  let documents = 0;
  let failures = 0;
  for (const [command, result] of runs) {
    if (result.ok) {
      documents++;
      problems.push(...mismatches(typeNamed(TYPE_OF[command]), result.data, command, seen));
    } else if (result.error) {
      failures++;
      problems.push(...mismatches(typeNamed("FailureJson"), result.error, `${command} (failure)`, seen));
    }
  }
  expect(problems).toEqual([]);
  // Every command produced documents and the fixtures also produced failures,
  // so neither side of the check is vacuous.
  expect(new Set(runs.filter(([, result]) => result.ok).map(([command]) => command)).size).toBe(5);
  expect(documents).toBeGreaterThan(50);
  expect(failures).toBeGreaterThan(0);
  expect(seen.size).toBeGreaterThan(60);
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
