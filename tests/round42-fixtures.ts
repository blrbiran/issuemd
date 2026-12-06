// Test-only scratch ledgers: a distinct directory per fixture keeps sidecars
// and preview identities isolated, even within the same suite.
import { afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANONICAL_URL = new URL("../fixtures/canonical-clean.md", import.meta.url);
let canonical: string | undefined;

/** The canonical-clean ledger text, read once per test process. */
export function canonicalLedger(): string {
  return (canonical ??= readFileSync(CANONICAL_URL, "utf8"));
}

export function round42Fixtures(label: string, layout: "directory" | "flat" = "directory") {
  const root = mkdtempSync(join(tmpdir(), `issuemd-${label}-`));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  let sequence = 0;
  return {
    root,
    fixture(text = canonicalLedger(), name = "x.md"): string {
      const dir = layout === "flat" ? root : join(root, `${++sequence}`);
      if (layout === "directory") mkdirSync(dir);
      const path = join(dir, layout === "flat" ? `${++sequence}.md` : name);
      writeFileSync(path, text);
      return path;
    },
  };
}