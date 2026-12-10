#!/usr/bin/env node
/**
 * One-shot test layout migration: move src test files to tests/<domain>/ and
 * rewrite their relative imports and `new URL(..., import.meta.url)`
 * references so that only paths change. Used once for the 2026-12-11 layout
 * round; kept for auditability of the mapping that was applied.
 *
 *   node scripts/test-layout.mjs --map FILE [--write]
 *
 * The map is TSV: old repo-relative path, new repo-relative path.
 * Without --write it prints the planned moves and rewritten path lines.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const mapPath = opt("--map");
const write = args.includes("--write");
if (!mapPath) {
  console.error("usage: node scripts/test-layout.mjs --map FILE [--write]");
  process.exit(2);
}
const root = process.cwd();
const entries = readFileSync(mapPath, "utf8").split("\n").filter(Boolean).map((line) => {
  const [old, next] = line.split("\t");
  return { old, next };
});

const posix = (p) => p.split(sep).join("/");

/** Resolve a path written relative to the old file, then re-express it from the new file. */
function relocate(spec, oldFile, newFile) {
  if (!spec.startsWith(".")) return spec;
  const absolute = resolve(root, dirname(oldFile), spec);
  const rewritten = relative(resolve(root, dirname(newFile)), absolute);
  const prefix = spec.startsWith("./") && !rewritten.startsWith(".") ? "./" : "";
  return prefix + posix(rewritten);
}

/** Where a relative spec that itself ends in a trailing slash (`. . /`) should point. */
function relocateDir(spec, oldFile, newFile) {
  const trailing = spec.endsWith("/");
  const rewritten = relocate(trailing ? spec.slice(0, -1) : spec, oldFile, newFile);
  return trailing ? rewritten + "/" : rewritten;
}

/** Keep a literal directory spec's trailing slash. */
function keepSlash(original, rewritten) {
  const trailing = original.endsWith("/");
  return trailing && !rewritten.endsWith("/") ? rewritten + "/" : rewritten;
}

const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"']*)\2/g;
const URL_LITERAL = /new URL\((["'`])(\.{1,2}\/[^"'`]*)\1,\s*import\.meta\.url\)/g;
// A literal path that ends in `/` names a directory; keep the slash.
const TRAILING_DIR = /new URL\((["'`])(\.{1,2}\/[^"'`]*\/)\1(,\s*import\.meta\.url\))/g;
// `new URL(\`../dir\${…}\`, …)`: the spec up to the first `${`.
const URL_TEMPLATE = /new URL\((`)(\.{1,2}\/[^"'`]*?)(\$\{)/g;

const changes = [];
for (const { old, next } of entries) {
  const oldFile = joinRoot(root, old);
  if (!existsSync(oldFile)) throw new Error(`missing source ${old}`);
  if (existsSync(joinRoot(root, next))) throw new Error(`target exists ${next}`);
  let text = readFileSync(oldFile, "utf8");
  const rewritten = text
    .replace(IMPORT, (_, head, quote, spec) => `${head}${quote}${relocate(spec, old, next)}${quote}`)
    .replace(URL_LITERAL, (_, quote, spec) => `new URL(${quote}${keepSlash(spec, relocate(spec, old, next))}${quote}, import.meta.url)`)
    // A trailing slash means a directory: `new URL("../x/", import.meta.url)`.
    .replace(TRAILING_DIR, (_, quote, spec, rest) => `new URL(${quote}${relocateDir(spec, old, next)}${quote}${rest}`)
    // `new URL(\`../x/${...}\`)`: keep the opening backtick and the `${`.
    .replace(URL_TEMPLATE, (_, quote, spec, rest) => `new URL(${quote}${relocateDir(spec, old, next)}${rest}`);
  for (let i = 0, a = text.split("\n"), b = rewritten.split("\n"); i < a.length; i++) {
    if (a[i] !== b[i]) changes.push({ file: old, line: i + 1, before: a[i].trim(), after: b[i].trim() });
  }
  if (write) {
    mkdirSync(dirname(joinRoot(root, next)), { recursive: true });
    execFileSync("git", ["mv", old, next], { cwd: root });
    writeFileSync(joinRoot(root, next), rewritten);
  }
}
function joinRoot(base, p) {
  return resolve(base, p);
}

if (!write) {
  for (const change of changes) console.log(`${change.file}:${change.line}\n  - ${change.before}\n  + ${change.after}`);
  console.log(`\n${entries.length} files, ${changes.length} rewritten lines`);
} else {
  console.log(`moved ${entries.length} files; rewrote ${changes.length} lines`);
}
