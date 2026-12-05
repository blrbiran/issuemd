import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import ts from "typescript";
import { built } from "./built.js";

// Examine emitted ESM, so type-only edges do not count as runtime cycles.
function cycleFrom(entry: string): string[] | undefined {
  const visited = new Set<string>();
  function walk(file: string, parents: string[]): string[] | undefined {
    if (file === entry && parents.length) return [...parents, file].map(path => basename(path));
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
  return walk(entry, []);
}

test("emitted stamp, reference and ledger editing modules do not import back into themselves", () => {
  const roots = ["hash-scan.js", "round-stamps.js", "ledger-edit.js"].map(name => built(`src/${name}`));
  expect(roots.flatMap(root => {
    const cycle = cycleFrom(root);
    return cycle ? [cycle.join(" -> ")] : [];
  })).toEqual([]);
});
