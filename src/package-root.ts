/**
 * The installed package this code runs from: `--version` reads its version.
 * (Round 10: `new` lays its starter out from the vocabulary — `starterLines`
 * in start-ledger.ts; the shipped TEMPLATE.md is the English one, kept equal
 * by a test.)
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The package root and version, when this code runs from the issuemd package (source, test build or published bundle). */
export const installedPackage = (() => {
  for (const root of [resolve(HERE, ".."), resolve(HERE, "../..")]) {
    try {
      const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { name?: string; version?: string };
      if (pkg.name === "@blrbiran/issuemd" && pkg.version) return { root, version: pkg.version };
    } catch {
      // Try the package root relative to the other supported runtime layout.
    }
  }
})();
