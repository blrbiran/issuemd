/**
 * The installed package this code runs from, and the starter ledger it ships
 * (TEMPLATE.md). `--version` reads the version; `new` lays the template out
 * in an empty ledger file (first-run spec §3). The template file is the only
 * copy of the starter layout: nothing about it is repeated in code.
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

let template: { text: string } | { problem: string } | undefined;

/** TEMPLATE.md's text (read once), or why it cannot be read. */
export function packagedTemplate(): { text: string } | { problem: string } {
  if (template) return template;
  if (!installedPackage) return template = { problem: "the issuemd package root (and its TEMPLATE.md) cannot be found" };
  const path = resolve(installedPackage.root, "TEMPLATE.md");
  try {
    return template = { text: readFileSync(path, "utf8") };
  } catch (error) {
    return template = { problem: `cannot read the packaged template '${path}': ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}` };
  }
}
