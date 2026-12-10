#!/usr/bin/env node
/** Audit the one-time test relocation against the original revision. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const moves = new Map(Object.entries(JSON.parse(readFileSync(new URL("./test-layout-moves.json", import.meta.url)))));
const targets = new Set(moves.values());
const [base, flag] = process.argv.slice(2);
if (!base || (flag !== undefined && flag !== "--write")) throw Error("usage: node scripts/test-layout.mjs BASE [--write]");
if (targets.size !== moves.size) throw Error("duplicate layout target");
const pathName = (path) => path.split(sep).join("/");
const inRepo = (path) => /^(?:src|tests)\/(?:[a-zA-Z0-9_-][\w.-]*\/)*[a-zA-Z0-9_-][\w.-]*$/.test(path);
for (const [old, target] of moves) {
  if (!inRepo(old) || !inRepo(target) || !target.startsWith("tests/") || moves.has(target)) throw Error(`invalid move ${old} → ${target}`);
}
const original = (file) => execFileSync("git", ["show", `${base}:${file}`], { cwd: root });
const isRelative = (text) => /^(?:\.{1,2})(?:\/|$)/.test(text);

function rewrite(old, target, text) {
  const src = ts.createSourceFile(old, text, ts.ScriptTarget.Latest, true);
  const edits = new Map();
  function fix(node, mode) {
    const prefix = ts.isTemplateExpression(node) ? node.head : node;
    if (!ts.isStringLiteralLike(prefix) && prefix.kind !== ts.SyntaxKind.TemplateHead) return;
    const value = prefix.text;
    if (!isRelative(value)) return;
    const origin = pathName(relative(root, resolve(root, dirname(old), value)));
    let destination = moves.get(origin) ?? origin;
    if (mode === "import" && destination === origin) {
      const typed = origin.replace(/\.js$/, ".ts");
      if (typed !== origin && moves.has(typed)) destination = moves.get(typed).replace(/\.ts$/, ".js");
    }
    let next = pathName(relative(resolve(root, dirname(target)), resolve(root, destination))) || ".";
    if (!isRelative(next)) next = `./${next}`;
    if (value.endsWith("/") && !next.endsWith("/")) next += "/";
    const start = prefix.getStart(src) + 1;
    const end = prefix.end - (ts.isTemplateExpression(node) ? 2 : 1);
    if (next !== value) edits.set(start, { start, end, next });
  }
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) fix(node.moduleSpecifier, "import");
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) fix(node.argument.literal, "import");
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1) fix(node.arguments[0], "import");
      if (["join", "resolve"].includes(node.expression.getText(src)) && node.arguments[0]?.getText(src) === "import.meta.dir" && node.arguments[1]) fix(node.arguments[1]);
    }
    if (ts.isNewExpression(node) && node.expression.getText(src) === "URL" && node.arguments?.[1]?.getText(src) === "import.meta.url") fix(node.arguments[0]);
    ts.forEachChild(node, visit);
  }
  visit(src);
  return [...edits.values()].sort((a, b) => b.start - a.start).reduce((result, { start, end, next }) => result.slice(0, start) + next + result.slice(end), text);
}

const expected = [...moves].map(([old, target]) => {
  const bytes = original(old);
  return { old, target, bytes: old.endsWith(".ts") ? Buffer.from(rewrite(old, target, bytes.toString("utf8"))) : bytes };
});
for (const { old, target, bytes } of expected) {
  const path = resolve(root, target);
  if (flag === "--write") {
    if (existsSync(resolve(root, old))) {
      if (existsSync(path)) throw Error(`occupied move destination ${target}`);
      mkdirSync(dirname(path), { recursive: true });
      execFileSync("git", ["mv", "--", old, target], { cwd: root });
    }
    if (!existsSync(path)) throw Error(`missing move destination ${target}`);
    writeFileSync(path, bytes);
  } else if (existsSync(resolve(root, old)) || !readFileSync(path).equals(bytes)) {
    throw Error(`not a path-only move: ${old} → ${target}`);
  }
}
console.log(`${moves.size} path-only moves verified against ${base}`);
