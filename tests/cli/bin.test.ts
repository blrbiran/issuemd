import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { built } from "../built.js";
import { skipOnWin32, WIN32 } from "../kit.js";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
// The manifest's bin lives under dist/; the tests run the same file from the
// test build so they never touch the dist/ a global install is using (#21).
const binRel = (manifest.bin.issuemd as string).replace(/^dist\//, "");
const bin = built(binRel);
const cwd = fileURLToPath(new URL("../../fixtures/", import.meta.url));
const fixture = "canonical-clean.md";

function run(...args: string[]) {
  return spawnSync("node", [bin, ...args], { cwd, encoding: "utf8" });
}

test("help advertises only ledger commands", () => {
  const result = run("--help");
  expect(result.status).toBe(0);
  for (const command of ["issuemd check", "issuemd list", "issuemd show", "issuemd counts", "issuemd read", "issuemd new", "issuemd close", "issuemd sync"]) {
    expect(result.stdout).toContain(command);
  }
  expect(result.stdout).not.toContain("issuemd toc");
  expect(result.stdout).not.toContain("selector");
  expect(result.stdout).not.toMatch(/--pretty|issuemd retrieve|issuemd index/);
});

test("a bare file path is a usage error pointing at list", () => {
  const result = run(fixture);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain("issuemd list FILE");
});

test("list works from another cwd with a relative path", () => {
  const result = run("list", fixture);
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toContain("侧栏宽度不可调");
});

test("no arguments is a usage error, not a help dump", () => {
  const result = run();
  expect(result.status).toBe(2);
  expect(result.stderr).toContain("missing command");
});

test("check still accepts a document on stdin", () => {
  const result = spawnSync("node", [bin, "check", "-", "--json"], {
    cwd,
    input: readFileSync(new URL(`../../fixtures/${fixture}`, import.meta.url), "utf8"),
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout).ok).toBe(true);
});

test("a consumer can close stdout after the first chunk of a large read", async () => {
  const child = spawn("node", [bin, "show", "-", "1"], { cwd });
  const closed = once(child, "close");
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  child.stdout.once("data", () => child.stdout.destroy());
  child.stdin.end(readFileSync(new URL(`../../fixtures/${fixture}`, import.meta.url)));
  expect(await closed).toEqual([0, null]);
  expect(stderr).toBe("");
});

test("npm package ships the CLI, the ledger skill, and no removed modules", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const result = spawnSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  const [pack] = JSON.parse(result.stdout);
  const paths = pack.files.map(({ path }: { path: string }) => path);
  expect(paths).toContain("skills/issuemd/SKILL.md");
  // The skill's reference files ship with the core (#224): every one SKILL.md links.
  const skill = readFileSync(new URL("../../skills/issuemd/SKILL.md", import.meta.url), "utf8");
  const references = [...new Set([...skill.matchAll(/references\/[a-z-]+\.md/g)].map((m) => `skills/issuemd/${m[0]}`))];
  expect(references.length).toBeGreaterThan(0);
  for (const reference of references) expect(paths).toContain(reference);
  expect(paths).toContain("TEMPLATE.md");
  expect(paths).toContain("THIRD_PARTY_NOTICES.md");
  // dist/ itself is built by prepack at publish time, so check that the
  // manifest ships it and that a build has the bin and none of the deleted
  // generic Markdown modules (the build swaps in a fresh directory).
  expect(manifest.files).toContain("dist");
  expect(manifest.bin.issuemd).toStartWith("dist/");
  expect(existsSync(bin)).toBe(true);
  expect(existsSync(built("src/render.js"))).toBe(false);
  expect(existsSync(built("src/select.js"))).toBe(false);
});

test("the manifest carries the metadata npm needs to render the package page", () => {
  expect(manifest.repository?.url).toContain("blrbiran/issuemd");
  expect(manifest.homepage).toContain("github.com/blrbiran/issuemd");
  expect(manifest.bugs?.url).toContain("issues");
  expect(Array.isArray(manifest.keywords) && manifest.keywords.length > 0).toBe(true);
  expect(manifest.description.length).toBeGreaterThan(10);
  expect(manifest.publishConfig?.access).toBe("public");
});

/**
 * The façade's declarations (spec §4.2, §10 I5): the closure reachable from
 * src/index.d.ts, verbatim, against the committed api/issuemd.d.ts.snap. The
 * closure is the façade's own two files and nothing else: no internal module,
 * no package. Changing the public API means updating the snapshot on purpose:
 * `ISSUEMD_UPDATE_API_SNAPSHOT=1 npm test`.
 */
test("the package resolves as a library entry; its declarations are the committed façade snapshot", async () => {
  expect(manifest.exports).toEqual({
    ".": { types: "./dist/src/index.d.ts", import: "./dist/src/index.js" },
    "./package.json": "./package.json",
  });
  const api = await import(pathToFileURL(built("src/index.js")).href);
  expect(Object.keys(api).sort()).toEqual(["VERSION", "query", "run"]);
  const closure: string[] = [];
  for (const pending = ["src/index.d.ts"]; pending.length > 0;) {
    const file = pending.shift()!;
    if (closure.includes(file)) continue;
    closure.push(file);
    if (!file.startsWith("src/")) continue; // a package: in the list, never read
    // The AST, not ts.preProcessFile: that one misses `export * as ns from "./x.js"`.
    const source = ts.createSourceFile(file, readFileSync(built(file), "utf8"), ts.ScriptTarget.Latest, true);
    const specifiers = [...source.referencedFiles, ...source.typeReferenceDirectives].map(({ fileName }) => fileName);
    const visit = (node: ts.Node): void => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        specifiers.push(node.argument.literal.text);
      } else if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
        specifiers.push(node.expression.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const name of specifiers) {
      pending.push(name.startsWith(".") ? posix.join(posix.dirname(file), name.replace(/\.js$/, ".d.ts")) : name);
    }
  }
  expect(closure).toEqual(["src/index.d.ts", "src/api-types.d.ts"]);
  const text = closure.map((file) => `// ${file}\n${readFileSync(built(file), "utf8")}`).join("\n");
  const snapshot = new URL("../../api/issuemd.d.ts.snap", import.meta.url);
  // No CRLF normalisation on purpose: tsconfig.json's `newLine: "lf"` makes
  // tsc emit LF on Windows too, so a CRLF here is a real change to the
  // shipped declarations and should fail.
  if (process.env.ISSUEMD_UPDATE_API_SNAPSHOT === "1") writeFileSync(snapshot, text);
  expect(text).toBe(readFileSync(snapshot, "utf8"));
});

test("the omitted pretty formatter is reported as an unknown option", () => {
  const result = run("list", fixture, "--pretty");
  expect(result.status).toBe(2);
  expect(result.stderr).toContain("--pretty");
});
test.skipIf(skipOnWin32("Windows runs a script through its file association, not a shebang and an exec bit"))("the built bin is executable, so npm link keeps working after a rebuild (#20)", () => {
  expect(statSync(bin).mode & 0o111).toBe(0o111);
  // Executed directly, not through `node`: the shebang plus the mode bit.
  const result = spawnSync(bin, ["--help"], { cwd, encoding: "utf8" });
  expect(result.status).toBe(0);
});

test.skipIf(skipOnWin32(WIN32.fifo))("a concurrent change is exit 4 (E130, retryable), distinct from usage errors (#18)", async () => {
  const { mkdtempSync, writeFileSync, appendFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-race-"));
  try {
    const ledger = join(work, "l.md");
    writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
    const fifo = join(work, "body.fifo");
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    // `new` reads the ledger first, then blocks opening the FIFO body.
    const child = spawn("node", [bin, "new", ledger, "--title", "A", "--body-file", fifo]);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const closed = once(child, "close");
    // Opening the FIFO for writing blocks until the child opens it to read,
    // which it only does after loading the ledger: no sleep, no race.
    const { open } = await import("node:fs/promises");
    const writer = await open(fifo, "w");
    appendFileSync(ledger, "\n另一个 agent 的改动\n");
    await writer.write("**现象**：a\n");
    await writer.close(); // EOF unblocks the child
    const [code] = await closed;
    expect(code).toBe(4);
    expect(stderr).toContain("E130");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("build --out only accepts dist-like directory names, never a source directory", async () => {
  const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  // Run a copy of the script in a scratch root: if validation regressed, the
  // damage lands there, not in this checkout.
  const work = mkdtempSync(join(tmpdir(), "issuemd-build-"));
  try {
    mkdirSync(join(work, "scripts"));
    mkdirSync(join(work, "src"));
    copyFileSync(fileURLToPath(new URL("../../scripts/build.mjs", import.meta.url)), join(work, "scripts", "build.mjs"));
    writeFileSync(join(work, "src", "keep.ts"), "export {};\n");
    for (const out of ["src", "bin", "tests", "scripts", ".", "..", "-x", "a/b", ""]) {
      const result = spawnSync("node", [join(work, "scripts", "build.mjs"), "--out", out], { cwd: work, encoding: "utf8" });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("--out");
      expect(existsSync(join(work, "src", "keep.ts"))).toBe(true);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("parallel writers: every exit-0 write is in the file; the rest exit 4", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-parallel-"));
  const exec = (args: string[]) => new Promise<{ code: number; stderr: string }>((resolve) => {
    const child = spawn("node", [bin, ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code: code ?? -1, stderr }));
  });
  try {
    const ledger = join(work, "l.md");
    let lost = 0;
    let applied = 0;
    for (let trial = 0; trial < 12; trial++) {
      writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
      for (const title of ["a", "b", "c", "d", "e", "f"]) {
        expect(spawnSync("node", [bin, "new", ledger, "--title", title]).status).toBe(0);
      }
      const ids = ["1", "2", "3", "4", "5", "6"];
      const results = await Promise.all(ids.map((id) => exec(["priority", ledger, id, "P0"])));
      const text = readFileSync(ledger, "utf8");
      results.forEach(({ code, stderr }, at) => {
        expect([0, 4], stderr).toContain(code);
        if (code !== 0) return;
        applied++;
        if (!text.includes(`| ${ids[at]} | 未决 | P0 |`)) lost++;
      });
    }
    expect(applied).toBeGreaterThan(0);
    expect(lost).toBe(0);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 60_000);

test("live, old, empty and dead locks remain untouched while writers exit 4", async () => {
  const { mkdtempSync, writeFileSync, rmSync, utimesSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-lock-"));
  try {
    const ledger = join(work, "l.md");
    writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
    const lock = join(work, ".l.md.issuemd-lock");
    const before = readFileSync(ledger, "utf8");
    for (const value of [`${process.pid}\n`, "2147483646\n", ""]) {
      writeFileSync(lock, value);
      utimesSync(lock, new Date(0), new Date(0));
      const held = spawnSync("node", [bin, "new", ledger, "--title", "x"], { encoding: "utf8", timeout: 10_000 });
      expect(held.status).toBe(4);
      expect(held.stderr).toContain(".l.md.issuemd-lock");
      expect(readFileSync(ledger, "utf8")).toBe(before);
      expect(readFileSync(lock, "utf8")).toBe(value);
      const preview = spawnSync("node", [bin, "new", ledger, "--title", "preview", "--dry-run"], { encoding: "utf8" });
      expect(preview.status).toBe(0);
      const noop = spawnSync("node", [bin, "limits", ledger, "--clear"], { encoding: "utf8" });
      expect(noop.status).toBe(0);
      expect(readFileSync(lock, "utf8")).toBe(value);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 30_000);

test.skipIf(skipOnWin32(WIN32.fifo))("a FIFO at the lock path cannot hang a writer", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-lock-fifo-"));
  try {
    const ledger = join(work, "l.md");
    writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
    expect(spawnSync("mkfifo", [join(work, ".l.md.issuemd-lock")]).status).toBe(0);
    const result = spawnSync("node", [bin, "new", ledger, "--title", "x"], { encoding: "utf8", timeout: 5000 });
    expect(result.signal).toBeNull();
    expect(result.status).toBe(4);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 10_000);

test("a committed write warns when its lock cannot be released", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-unlock-"));
  try {
    const ledger = join(work, "l.md");
    const hook = join(work, "hook.cjs");
    writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
    writeFileSync(hook, `const fs = require('node:fs');\nconst original = fs.unlinkSync;\nfs.unlinkSync = function(p) { if (String(p).endsWith('.issuemd-lock')) { const e = new Error('injected unlock failure'); e.code = 'EACCES'; throw e; } return original.apply(this, arguments); };\nrequire('node:module').syncBuiltinESMExports();\n`);
    const result = spawnSync("node", ["--require", hook, bin, "new", ledger, "--title", "committed"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(readFileSync(ledger, "utf8")).toContain("committed");
    expect(result.stderr).toContain("could not release");
    expect(result.stderr).toContain(".l.md.issuemd-lock");
    expect(result.stderr).toContain("re-read");
    const adoptLedger = join(work, "adopt.md");
    writeFileSync(adoptLedger, readFileSync(new URL("../../fixtures/cafe-shaped.md", import.meta.url)));
    const adopted = spawnSync("node", ["--require", hook, bin, "adopt", adoptLedger, "--report", join(work, "missing", "report.md")], { encoding: "utf8" });
    expect(adopted.status).toBe(2);
    expect(adopted.stderr).toContain("adopted ledger");
    expect(adopted.stderr).toContain("could not release");
    expect(adopted.stderr).toContain("cannot write --report");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("lock initialization failures report both the write and cleanup errors", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-lock-init-"));
  try {
    const ledger = join(work, "l.md");
    const hook = join(work, "hook.cjs");
    writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
    const before = readFileSync(ledger);
    writeFileSync(hook, `const fs = require('node:fs');\nconst write = fs.writeSync; const unlink = fs.unlinkSync;\nfs.writeSync = function(fd, data) { if (String(data).startsWith(String(process.pid) + '\\n')) { const e = new Error('injected lock write failure'); e.code = 'EEXIST'; throw e; } return write.apply(this, arguments); };\nfs.unlinkSync = function(p) { if (String(p).endsWith('.issuemd-lock')) { const e = new Error('injected lock cleanup failure'); e.code = 'EACCES'; throw e; } return unlink.apply(this, arguments); };\nrequire('node:module').syncBuiltinESMExports();\n`);
    const result = spawnSync("node", ["--require", hook, bin, "new", ledger, "--title", "blocked"], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("injected lock write failure");
    expect(result.stderr).toContain("lock cleanup failed");
    expect(readFileSync(ledger)).toEqual(before);
    expect(existsSync(join(work, ".l.md.issuemd-lock"))).toBe(true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("an unreadable lock path (a directory, a dangling link) gives exit 4 after the wait, not a spin", async () => {
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const work = mkdtempSync(join(tmpdir(), "issuemd-lockdir-"));
  try {
    const ledger = join(work, "l.md");
    writeFileSync(ledger, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url)));
    const { symlinkSync } = await import("node:fs");
    for (const make of [() => mkdirSync(join(work, ".l.md.issuemd-lock")), () => symlinkSync(join(work, "nowhere"), join(work, ".l.md.issuemd-lock"))]) {
      rmSync(join(work, ".l.md.issuemd-lock"), { recursive: true, force: true });
      make();
      const result = spawnSync("node", [bin, "new", ledger, "--title", "x"], { encoding: "utf8", timeout: 10_000 });
      expect(result.signal).toBeNull();
      expect(result.status, result.stderr).toBe(4);
      expect(result.stderr).toContain("issuemd-lock");
      // Nothing was created where a link pointed (round 74: Windows follows a link on an exclusive create).
      expect(existsSync(join(work, "nowhere"))).toBe(false);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 20_000);
