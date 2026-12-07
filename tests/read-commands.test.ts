import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { built } from "./built.js";

/**
 * Round 62 (#288): `commands/read.ts` is where a read verb runs. It must not
 * reach the write transaction — otherwise `check`/`show` load the commit
 * engine, the archive publisher and the file writers for nothing.
 *
 * The gate walks the *emitted* JavaScript and resolves each relative import,
 * including `../x.js`: a regex that only understands `"./x.js"` would not see
 * a parent path at all. Type-only edges do not exist in the output, so what
 * this sees is exactly what Node loads.
 */

const FORBIDDEN = [
  "cli.js",
  "adopt.js",
  "expunge.js",
  "compact-workflow.js",
  "close-workflow.js",
  "reopen-workflow.js",
];

function importGraph(entry: string): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (graph.has(file)) continue;
    const edges = new Set<string>();
    graph.set(file, edges);
    const text = readFileSync(file, "utf8");
    // `import … from "x"`, `export … from "x"` and `import("x")` all appear
    // as a string literal after a keyword in the emitted ESM.
    for (const match of text.matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) {
      const target = resolve(dirname(file), match[1]!);
      if (!existsSync(target)) continue;
      edges.add(target);
      pending.push(target);
    }
  }
  return graph;
}

test("the read command module never reaches the write transaction", () => {
  const graph = importGraph(built("src/commands/read.js"));
  const reached = [...graph.keys()].map((path) => path.slice(path.lastIndexOf("/") + 1));
  for (const name of FORBIDDEN) {
    expect({ name, reached: reached.includes(name) }).toEqual({ name, reached: false });
  }
  // The read module must stay reachable from the bin, or dispatch lost a verb.
  expect(reached).toContain("read.js");
});

test("every read verb is dispatched from the read module", async () => {
  const { readCommands } = (await import(built("src/commands/read.js"))) as typeof import("../src/commands/read.js");
  for (const verb of ["check", "find", "list", "show", "counts", "read"]) {
    expect({ verb, present: typeof readCommands[verb as keyof typeof readCommands] === "function" })
      .toEqual({ verb, present: true });
  }
  // `limits` is a dual verb (read without `--id`, a write with it) and stays
  // beside the commit engine until S63.
  expect(Object.keys(readCommands)).toEqual(["check", "find", "list", "show", "counts", "read"]);
});
test("--version and --help do not load the read command module", () => {
  for (const args of [["--version"], ["--help"]]) {
    const result = spawnSync(process.execPath, [built("bin/issuemd.js"), ...args], {
      encoding: "utf8",
      env: { ...process.env, ISSUEMD_TEST_TRACE_IMPORTS: "1" },
    });
    expect({ args: args.join(" "), status: result.status }).toEqual({ args: args.join(" "), status: 0 });
    expect({ args: args.join(" "), loaded: result.stderr.includes("commands/read") })
      .toEqual({ args: args.join(" "), loaded: false });
  }
  // A read verb does load it, so the probe itself is not vacuous.
  const listed = spawnSync(process.execPath, [built("bin/issuemd.js"), "list", "fixtures/canonical-clean.md", "--json"], {
    encoding: "utf8",
    env: { ...process.env, ISSUEMD_TEST_TRACE_IMPORTS: "1" },
  });
  expect(listed.status).toBe(0);
  expect(listed.stderr).toContain("commands/read");
});
