import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import ts from "typescript";
import { built } from "../built.js";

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

const WRITE_FAMILIES = ["commands/write-shared.js", "commands/body.js", "commands/criteria.js", "commands/issue-edit.js", "commands/close.js", "commands/maintenance.js", "commands/adopt.js"];

test("the emitted bin reaches the write planners without runtime dependency cycles", () => {
  // Round 72: bin/issuemd.js is an esbuild bundle of this graph; the module
  // graph it is bundled from starts at the emitted src/cli.js.
  const { cycle, visited } = inspectGraph(built("src/cli.js"));
  const { visited: compactModules } = inspectGraph(built("src/compact-workflow.js"));
  expect(compactModules.has(built("src/evidence-workflow.js"))).toBe(true);
  expect(compactModules.has(built("src/cli.js"))).toBe(false);
  expect(cycle).toBeUndefined();
  for (const name of ["hash-scan.js", "round-stamps.js", "ledger-edit.js", "reopen-workflow.js", "archive-edit-plans.js", "close-workflow.js", "compact-workflow.js", "commands/write-shared.js", "commands/body.js", "commands/criteria.js", "commands/issue-edit.js", "commands/close.js", "commands/maintenance.js", "commands/adopt.js"]) {
    expect(visited.has(built(`src/${name}`)), `${name} is reachable from the bin`).toBe(true);
  }
});

test("check's advice module does not load the write verbs", () => {
  // Round 68: the W201 advice lives in body-advice.ts. It needs the
  // commit gate (cli-commit) but none of the write verbs or their planners.
  const { visited } = inspectGraph(built("src/body-advice.js"));
  const forbidden = [...WRITE_FAMILIES, "adopt.js", "close-workflow.js", "compact-intent.js", "compact-workflow.js", "expunge.js",
    "move-evidence.js", "reopen-workflow.js", "stamp-advice.js"];
  expect(forbidden.filter((name) => visited.has(built(`src/${name}`)))).toEqual([]);
});

test("a read command does not load the write module", () => {
  // Round 67: `check` needs the W201 advice factory, which lives with the write
  // verbs; everything else in the read path must not pull them in. The gate
  // reads the emitted read module's static graph, so a new static edge fails.
  const { visited } = inspectGraph(built("src/commands/read.js"));
  expect(WRITE_FAMILIES.filter((name) => visited.has(built(`src/${name}`)))).toEqual([]);
});

test("each write family loads only its own planners", () => {
  // Round 68: one module per verb family. `adopt.js` (the old-format
  // migration) is reached only through `adopt`; the everyday single-issue
  // edits never compile the expunge, sync or compaction planners.
  const loads = (family: string, name: string) => inspectGraph(built(`src/commands/${family}.js`)).visited.has(built(`src/${name}`));
  const families = WRITE_FAMILIES.map((name) => name.replace(/^commands\/|\.js$/g, ""));
  expect(families.filter((family) => family !== "adopt" && loads(family, "adopt.js"))).toEqual([]);
  expect(["expunge.js", "compact-workflow.js", "compact-intent.js", "close-workflow.js"].filter((name) => loads("issue-edit", name))).toEqual([]);
  expect(["expunge.js", "adopt.js"].filter((name) => loads("body", name) || loads("criteria", name) || loads("close", name))).toEqual([]);
});

test("the bin is a bundle whose chunks report the package version", () => {
  // Round 72: one ESM bundle with per-family chunks in chunks/; VERSION is
  // read from ../../package.json relative to a chunk, as from src/.
  const bin = readFileSync(built("bin/issuemd.js"), "utf8");
  expect(bin.startsWith("#!/usr/bin/env node\n")).toBe(true);
  expect(bin).toMatch(/from "\.\.\/chunks\/|import "\.\.\/chunks\//);
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
  const version = spawnSync(process.execPath, [built("bin/issuemd.js"), "--version"], { encoding: "utf8" });
  expect(version.stdout.startsWith(`${pkg.version} (build: `)).toBe(true);
});

test("the bundled version names the checkout that built it, without consulting runtime Git", () => {
  const witness = JSON.parse(readFileSync(built("build-info.json"), "utf8"));
  const version = spawnSync(process.execPath, [built("bin/issuemd.js"), "--version"], {
    encoding: "utf8", env: { ...process.env, GIT_DIR: "not-the-build-repository" },
  });
  expect(version.status, version.stderr).toBe(0);
  expect(version.stdout).toEndWith(witness ? ` (source: ${witness.commit} ${witness.dirty ? "dirty" : "clean"})\n` : " (source: unknown)\n");
});

test("the bin bundle and dist/src carry no harvest code", () => {
  // Round 73: the golden harvest hook lives in tests/golden/preload.ts; the
  // package neither ships nor even names it.
  const files = [built("bin/issuemd.js")];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = resolve(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".js")) files.push(path);
    }
  };
  walk(built("chunks"));
  walk(built("src"));
  const offenders = files.filter((file) => /harvestStart|golden-harvest|ISSUEMD_GOLDEN_HARVEST/.test(readFileSync(file, "utf8")));
  expect(offenders).toEqual([]);
});
