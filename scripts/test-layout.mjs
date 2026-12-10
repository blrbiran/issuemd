#!/usr/bin/env node
/** Audit the one-time test relocation against the original revision. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const moves = new Map(Object.entries(JSON.parse(readFileSync(new URL("./test-layout-moves.json", import.meta.url)))));
const targets = new Set(moves.values());
const [base, candidate, ...rest] = process.argv.slice(2);
if (!base || !candidate || rest.length || base.startsWith("-") || candidate.startsWith("-")) {
  throw Error("usage: node scripts/test-layout.mjs ORIGINAL_REV CANDIDATE_REV");
}
if (targets.size !== moves.size) throw Error("duplicate layout target");
const pathName = (path) => path.split(sep).join("/");
const inRepo = (path) => /^(?:src|tests)\/(?:[a-zA-Z0-9_-][\w.-]*\/)*[a-zA-Z0-9_-][\w.-]*$/.test(path);
for (const [old, target] of moves) {
  if (!inRepo(old) || !inRepo(target) || !target.startsWith("tests/") || moves.has(target)) throw Error(`invalid move ${old} → ${target}`);
}
const readAt = (revision, file) => execFileSync("git", ["show", `${revision}:${file}`], { cwd: root });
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

const names = new Set(execFileSync("git", ["ls-tree", "-rz", "--name-only", candidate, "--", "src", "tests"], { cwd: root, encoding: "utf8" }).split("\0"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
// Exact path-only → reviewed bytes for five intentional cutover changes:
// frozen command examples, forged-approval fixture path, discovery/default
// assertions, the layout guard, and inventory integration tests. Later
// feature edits are not part of this audit: pass the layout commit as CANDIDATE_REV.
const reviewed = {
  "tests/write/write-executor.test.ts": "92edd91d69013c2dd640f1912f3e41a6f779862a6b63d086ab04c4fda21a2dc1:0eaa9d21434eccee70e7b9658cd3a5328fc41259647759ec930966aa65534f8b",
  "tests/tools/golden-approval.test.ts": "aae50b356532402744da0ab769403e5714675690f7fb8e97130460df1fc889f2:f94a8b7076006aea7413c1e1cfbd534542c18954808c0c6dbb2c59fd6961f9cc",
  "tests/tools/golden-tools.test.ts": "5efa2b9a55ee70c8426e6a9412b6aff681a7cd6d53c09c3d7cf89a004e0f5c5c:7498bb7f4134527b37266f3e761220cd8e5dab98bc5698ac905b86ec2d1118e9",
  "tests/tools/layering.test.ts": "00cd0774086029cea9eefc81f0fce5cf4cd37fed586b663963aca6e311bfd09b:49198897b80eafe8724d65448f0a249c491ee7cdd5070d57b2dc31d62ab65c49",
  "tests/tools/test-inventory.test.ts": "1e53c7625cb3b2338ce418305ccd43b946404454dd18ad8ac133b85ae1d116ce:6c5bb0616dd6d6c22d55d21aa2b16adedce905f1d4509fbc28993bbeb18b50ee",
};
let differing = 0;
for (const [old, target] of moves) {
  if (names.has(old) || !names.has(target)) throw Error(`invalid layout ${old} → ${target}`);
  const bytes = readAt(base, old);
  const expected = old.endsWith(".ts") ? Buffer.from(rewrite(old, target, bytes.toString("utf8"))) : bytes;
  const actual = readAt(candidate, target);
  if (!actual.equals(expected) && reviewed[target] !== `${hash(expected)}:${hash(actual)}`) {
    differing++;
    console.error(`unreviewed edit ${target} ${hash(expected)}:${hash(actual)}`);
  }
}
if (differing) process.exitCode = 1;
else console.log(`${moves.size} test and fixture moves verified against ${base}`);
