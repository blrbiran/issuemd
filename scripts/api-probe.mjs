#!/usr/bin/env node
/**
 * Public-surface gate for the #286 split.
 *
 * The package's user-visible contract is the declaration closure reachable
 * from `src/index.d.ts` (15 files, compared byte-for-byte below). `cli.d.ts`
 * is *not* in that closure, but its exported names and signatures are still
 * depended on by tests and by anyone importing the CLI module directly, so it
 * gets the same three-way comparison instead of a byte gate:
 *
 *   1. the set of exported names (value and type spaces) is identical;
 *   2. each export is the same kind (function / const / type / class / enum);
 *   3. each export's resolved signature text is identical.
 *
 * Why not bytes: a verbatim byte gate on `cli.d.ts` also freezes *where* the
 * implementation lives, because moving a function out of `cli.ts` turns a
 * declaration into a re-export. That is an implementation detail, not a
 * contract, and it blocked the write-engine split (round 62, S64). Moving the
 * body of `parseIfUnchanged` to another module keeps its name, kind and
 * signature, and this probe still passes; changing a parameter type fails.
 *
 * Usage:
 *   node scripts/api-probe.mjs [BASELINE_BUILD] [CANDIDATE_BUILD]
 * Defaults: .superpowers/sdd/round60-baseline/build and .dist-test.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [baselineArg = ".superpowers/sdd/round60-baseline/build", candidateArg = ".dist-test"] = process.argv.slice(2);
const builds = [baselineArg, candidateArg].map((arg) => resolve(root, arg));
for (const build of builds) {
  if (!existsSync(join(build, "src/index.d.ts"))) {
    console.error(`api-probe: missing build: ${build} (run scripts/build.mjs --out ${relative(root, build)})`);
    process.exit(2);
  }
}

const ts = (await import("typescript")).default;

/** Walk the package-root declaration closure; compare bytes, return the files. */
function closureFiles() {
  const pending = ["src/index.d.ts"];
  const seen = new Set();
  const mismatched = [];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const [base, candidate] = builds.map((dir) => readFileSync(join(dir, file)));
    if (!base.equals(candidate)) mismatched.push(file);
    const { importedFiles, referencedFiles } = ts.preProcessFile(base.toString("utf8"), true);
    for (const { fileName } of [...importedFiles, ...referencedFiles]) {
      if (!fileName.startsWith(".")) continue;
      const target = join(dirname(file), fileName.replace(/\.js$/, ".d.ts"));
      if (target.startsWith("..")) mismatched.push(`${file} → ${fileName}`);
      pending.push(target);
    }
  }
  return { files: [...seen].sort(), mismatched };
}

const KIND = {
  [ts.SymbolFlags.Function]: "function",
  [ts.SymbolFlags.Variable]: "const",
  [ts.SymbolFlags.Class]: "class",
  [ts.SymbolFlags.Interface]: "interface",
  [ts.SymbolFlags.TypeAlias]: "type",
  [ts.SymbolFlags.Enum]: "enum",
  [ts.SymbolFlags.Alias]: "alias",
};

function kindOf(symbol) {
  for (const [flag, name] of Object.entries(KIND)) {
    if (symbol.flags & Number(flag)) return name;
  }
  return `flags:${symbol.flags}`;
}

/** Resolve a re-export to what it names, so moving a body behind a re-export reads the same. */
function resolveSymbol(checker, symbol) {
  let current = symbol;
  for (let depth = 0; depth < 8 && current.flags & ts.SymbolFlags.Alias; depth++) {
    try {
      current = checker.getAliasedSymbol(current);
    } catch {
      break;
    }
  }
  return current;
}

/**
 * The types an exported signature names but the module does not export
 * (`ParsedIfUnchanged`, `CommitOptions`, `StalePlan`, …). A signature string
 * prints the *alias name*, not its shape, so a move that silently changes one
 * of these would pass a signature-only comparison. Return `name: shape` for
 * each, resolved through the alias, so the shape is part of the surface.
 */
function hiddenTypes(checker, symbol, exported) {
  // A signature prints the *alias name*, not its shape, so a moved or reshaped
  // non-exported options type would slip through a signature-only comparison.
  // Collect the declaration text of every non-exported alias/interface/class
  // the signature reaches; moving one to another file keeps the same text.
  const seen = new Map();
  const visitType = (type, depth) => {
    if (!type || depth > 3) return;
    for (const part of type.types ?? [type]) {
      for (let candidate of [part.aliasSymbol, part.symbol]) {
        if (!candidate || exported.has(candidate.name)) continue;
        // A re-exported type has only an import declaration; follow it to the
        // module that declares the shape so a change there is still seen.
        if (candidate.flags & ts.SymbolFlags.Alias) candidate = checker.getAliasedSymbol(candidate);
        if (!candidate || exported.has(candidate.name)) continue;
        const declaration = candidate.declarations?.find((node) =>
          ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node));
        if (!declaration || seen.has(candidate.name)) continue;
        seen.set(candidate.name, declaration.getText().replace(/^export\s+/, "").replace(/\s+/g, " ").trim());
        // `CommitWithArchiveOptions = CommitOptions & {…}` only names the base
        // alias; recurse so a field dropped from CommitOptions is still seen.
        visitType(checker.getDeclaredTypeOfSymbol(candidate), depth + 1);
      }
    }
    for (const property of (type.getProperties?.() ?? []).slice(0, 60)) {
      const declaration = property.valueDeclaration ?? property.declarations?.[0];
      if (declaration) visitType(checker.getTypeOfSymbolAtLocation(property, declaration), depth + 1);
    }
  };
  for (const signature of signaturesOf(checker, symbol)) {
    for (const parameter of signature.getParameters()) {
      const declaration = parameter.valueDeclaration ?? parameter.declarations?.[0];
      if (declaration) visitType(checker.getTypeOfSymbolAtLocation(parameter, declaration), 0);
    }
    visitType(signature.getReturnType(), 0);
  }
  return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function signaturesOf(checker, symbol) {
  const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
  if (!declaration) return [];
  const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
  return checker.getSignaturesOfType(type, ts.SignatureKind.Call);
}

/** One build's exported surface for one declaration file. */
function surface(program, file) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) return undefined;
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) return undefined;
  const exported = new Set(checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.name));
  const entries = new Map();
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const target = resolveSymbol(checker, symbol);
    const declaration = target.valueDeclaration ?? target.declarations?.[0];
    const kind = kindOf(target);
    let signature;
    try {
      signature = describe(checker, target, declaration);
      const hidden = hiddenTypes(checker, target, exported);
      if (hidden.length) signature += ` | ${hidden.map(([name, shape]) => `${name}=${shape}`).join(" ")}`;
    } catch (error) {
      signature = `error:${(error instanceof Error ? error.message : String(error))}`;
    }
    entries.set(symbol.name, { kind, signature });
  }
  return entries;
}

function describe(checker, symbol, declaration) {
  if (!declaration) return kindOf(symbol);
  if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration)) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
    return checker.getSignaturesOfType(type, ts.SignatureKind.Call)
      .map((signature) => checker.signatureToString(signature, undefined, ts.TypeFormatFlags.NoTruncation))
      .join(" ");
  }
  if (ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration)) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
    return checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
  }
  if (ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration)) {
    return checker.typeToString(checker.getDeclaredTypeOfSymbol(symbol), undefined, ts.TypeFormatFlags.NoTruncation);
  }
  return kindOf(symbol);
}

function programFor(build) {
  return ts.createProgram([join(build, "src/cli.d.ts"), join(build, "src/index.d.ts")], {
    strict: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, skipLibCheck: true,
  });
}

let failures = 0;
const report = (ok, message) => {
  if (!ok) failures++;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${message}\n`);
};

for (const build of builds) {
  if (!existsSync(join(build, "src/cli.d.ts"))) {
    console.error(`api-probe: missing ${join(build, "src/cli.d.ts")}`);
    process.exit(2);
  }
}

// 1. The package-root closure is still a byte-exact contract.
const { files, mismatched } = closureFiles();
report(mismatched.length === 0, `package-root declarations byte-identical (${files.length} files)${mismatched.length ? `: ${mismatched.join(", ")}` : ""}`);

// 2. cli.d.ts keeps its names, kinds and signatures.
const programs = builds.map(programFor);
const [baseSurface, candidateSurface] = builds.map((build, index) => surface(programs[index], join(build, "src/cli.d.ts")));
for (const [label, base, candidate] of [["cli.d.ts", baseSurface, candidateSurface]]) {
  if (!base || !candidate) {
    report(false, `${label}: could not read one side`);
    continue;
  }
  const removed = [...base.keys()].filter((name) => !candidate.has(name));
  const added = [...candidate.keys()].filter((name) => !base.has(name));
  report(removed.length === 0, `${label}: no export removed${removed.length ? `: ${removed.join(", ")}` : ""}`);
  report(added.length === 0, `${label}: no export added${added.length ? `: ${added.join(", ")}` : ""}`);
  for (const [name, before] of base) {
    const after = candidate.get(name);
    if (!after) continue;
    report(before.kind === after.kind, `${label}: ${name} kind ${before.kind}${before.kind === after.kind ? "" : ` → ${after.kind}`}`);
    const same = before.signature === after.signature;
    report(same, `${label}: ${name} signature${same ? "" : `\n     base: ${before.signature}\n     cand: ${after.signature}`}`);
  }
}

process.stdout.write(JSON.stringify({ declarations: files.length, exports: baseSurface?.size ?? 0, failures }) + "\n");
process.exit(failures === 0 ? 0 : 1);
