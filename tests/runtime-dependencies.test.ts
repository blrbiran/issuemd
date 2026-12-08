import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import ts from "typescript";
import { built } from "./built.js";

// Examine emitted ESM, so type-only edges do not count as runtime cycles.
// Round 67 made the write verbs a lazy import, so a module can be reachable
// *before dispatch* (static) or only after a write verb loads (dynamic); the
// cycle check has to see both kinds of edge.
function inspectGraph(entry: string) {
  const visited = new Set<string>();
  function walk(file: string, parents: string[]): string[] | undefined {
    if (parents.includes(file)) return [...parents, file].map(path => basename(path));
    if (visited.has(file)) return undefined;
    visited.add(file);
    const mod = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
    const targets: string[] = [];
    for (const stmt of mod.statements) {
      if (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) {
        const spec = stmt.moduleSpecifier;
        if (spec && ts.isStringLiteral(spec) && spec.text.startsWith(".")) targets.push(spec.text);
      }
    }
    // `import("./commands/write.js")` can sit anywhere in the file (inside an
    // IIFE, a variable initializer, a method), so scan every node for a
    // dynamic import with a relative specifier.
    const findDynamicImports = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const [arg] = node.arguments;
        if (arg && ts.isStringLiteral(arg) && arg.text.startsWith(".")) targets.push(arg.text);
      }
      ts.forEachChild(node, findDynamicImports);
    };
    findDynamicImports(mod);
    for (const spec of targets) {
      const cycle = walk(resolve(dirname(file), spec), [...parents, file]);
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
  for (const name of ["hash-scan.js", "round-stamps.js", "ledger-edit.js", "reopen-workflow.js", "archive-edit-plans.js", "close-workflow.js", "compact-workflow.js", "commands/write.js"]) {
    expect(visited.has(built(`src/${name}`)), `${name} is reachable from the bin`).toBe(true);
  }
});

test("check's advice module does not load the write verbs", () => {
  // Round 68: the W201 advice lives in commands/body-advice.ts. It needs the
  // commit gate (cli-commit) but none of the write verbs or their planners.
  const { visited } = inspectGraph(built("src/commands/body-advice.js"));
  const forbidden = ["commands/write.js", "adopt.js", "close-workflow.js", "compact-intent.js", "compact-workflow.js", "expunge.js",
    "move-evidence.js", "reopen-workflow.js", "stamp-advice.js"];
  expect(forbidden.filter((name) => visited.has(built(`src/${name}`)))).toEqual([]);
});

test("a read command does not load the write module", () => {
  // Round 67: `check` needs the W201 advice factory, which lives with the write
  // verbs; everything else in the read path must not pull them in. The gate
  // reads the emitted read module's static graph, so a new static edge fails.
  const { visited } = inspectGraph(built("src/commands/read.js"));
  expect(visited.has(built("src/commands/write.js"))).toBe(false);
});
