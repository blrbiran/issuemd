import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import ts from "typescript";
import { built } from "./built.js";

// Examine emitted ESM, so type-only edges do not count as runtime cycles.
function inspectGraph(entry: string) {
  const visited = new Set<string>();
  function walk(file: string, parents: string[]): string[] | undefined {
    if (parents.includes(file)) return [...parents, file].map(path => basename(path));
    if (visited.has(file)) return undefined;
    visited.add(file);
    const mod = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
    for (const stmt of mod.statements) {
      if (!ts.isImportDeclaration(stmt) && !ts.isExportDeclaration(stmt)) continue;
      const spec = stmt.moduleSpecifier;
      if (!spec || !ts.isStringLiteral(spec) || !spec.text.startsWith(".")) continue;
      const cycle = walk(resolve(dirname(file), spec.text), [...parents, file]);
      if (cycle) return cycle;
    }
  }
  return { cycle: walk(entry, []), visited };
}

test("the emitted bin reaches the write planners without runtime dependency cycles", () => {
  const { cycle, visited } = inspectGraph(built("bin/issuemd.js"));
  const { visited: compactModules } = inspectGraph(built("src/compact-workflow.js"));
  expect(compactModules.has(built("src/evidence-workflow.js"))).toBe(true);
  expect(compactModules.has(built("src/cli.js"))).toBe(false);
  expect(cycle).toBeUndefined();
  for (const name of ["hash-scan.js", "round-stamps.js", "ledger-edit.js", "reopen-workflow.js", "archive-edit-plans.js", "close-workflow.js", "compact-workflow.js"]) {
    expect(visited.has(built(`src/${name}`)), `${name} is reachable from the bin`).toBe(true);
  }
});
