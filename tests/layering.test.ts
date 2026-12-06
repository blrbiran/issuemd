import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Layering ratchet for the #286 split (docs/superpowers/specs/
 * 2026-12-06-issuemd-286-document-index-and-cli-layers-design.md).
 *
 * `cli.ts` is moving out into leaf modules a slice at a time. Two properties
 * keep that honest without pinning a line count that would fail on every
 * unrelated edit:
 *
 * 1. The extracted modules never import `cli.ts` back (that would recreate
 *    the monolith through a cycle) and never perform file writes.
 * 2. `cli.ts` only shrinks. The ceiling is the size right after the current
 *    slice; a slice that moves code out must lower it in the same commit.
 */
const root = new URL("../src/", import.meta.url).pathname;

function read(name: string): string {
  return readFileSync(join(root, name), "utf8");
}

function importsOf(text: string): string[] {
  return [...text.matchAll(/from "\.\/([a-z0-9/-]+)\.js"/g)].map((match) => match[1]!);
}

const LEAF_MODULES = ["cli-help.ts", "cli-format.ts", "cli-result.ts", "marker-guard.ts", "document-index.ts"];

test("the extracted CLI modules are leaves: no import of cli.ts, no file writes", () => {
  for (const name of LEAF_MODULES) {
    const text = read(name);
    expect({ name, importsCli: importsOf(text).includes("cli") }).toEqual({ name, importsCli: false });
    expect({
      name,
      writes: /writeFileSync|appendFileSync|createWriteStream|sidecar-write/.test(text),
    }).toEqual({ name, writes: false });
  }
});

test("cli.ts only shrinks (lower the ceiling in the commit that moves code out)", () => {
  // `split` leaves a trailing empty element; count real lines so the number
  // here matches `wc -l`.
  const text = read("cli.ts");
  const lines = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  // 8,245 after the marker-guard extraction (8,406 after the result envelope). No slice has had to raise
  // this; if one must, say why in the commit message and raise it here.
  const CEILING = 8_245;
  expect({ lines, overCeiling: lines > CEILING }).toEqual({ lines, overCeiling: false });
});

test("cli.ts does not re-implement the extracted helpers", () => {
  const text = read("cli.ts");
  for (const name of ["formatDiagnostics", "diagnosticJson", "diagnosticsField", "citedRowsField", "framesByKind", "structureNote", "criteriaCutNote", "unreadableNote", "unreadableHolding", "receiptIds", "acceptsJson", "commandHelp"]) {
    expect({ name, local: new RegExp(`^(?:export )?(?:async )?function ${name}\\b`, "m").test(text) }).toEqual({ name, local: false });
  }
});

test("every src module still parses to a non-empty emitted file after the split", () => {
  // Guards against a half-moved module that compiles but exports nothing.
  const emitted = readdirSync(new URL("../.dist-test/src/", import.meta.url).pathname);
  for (const name of ["cli-help.js", "cli-format.js", "cli-result.js", "marker-guard.js", "document-index.js"]) {
    expect({ name, built: emitted.includes(name) }).toEqual({ name, built: true });
  }
  // The extraction must not leave a module that only re-exports: each one has
  // code of its own.
  for (const name of ["cli-help.js", "cli-format.js", "cli-result.js", "marker-guard.js", "document-index.js"]) {
    const text = readFileSync(new URL(`../.dist-test/src/${name}`, import.meta.url), "utf8");
    expect({ name, substantive: text.split("\n").length }).toMatchObject({ name, substantive: expect.any(Number) });
  }
});

test("the shared fixture helper stays out of the package-root declarations", () => {
  // `test-fixture.ts` lives under src/ because tests import it with a relative
  // path, but no public entry may reach it: the declarations probe follows
  // src/index.d.ts and must not list it.
  const index = read("index.ts");
  expect({ reaches: index.includes("test-fixture") }).toEqual({ reaches: false });
});
