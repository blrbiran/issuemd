/**
 * The one temporary-ledger fixture used by the CLI's behavioral tests.
 *
 * Fourteen tests carried the same three-line helper (`++sequence`, write
 * under a per-file tmpdir, return the path) copied into each file. They keep
 * their own `mkdtempSync` directory and `afterAll` cleanup — isolation is
 * per file by design — and share only the naming and write.
 *
 * Not part of the published build: `.d.ts` for this module is emitted under
 * `src/`, but nothing in `src/index.ts` reaches it, so it stays out of the
 * package-root declaration closure (checked by the `declarations` probe).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Write `text` to `dir/name` and return the path. The caller owns the
 * numbering (`${++sequence}.md`) so each file keeps its own counter.
 */
export function makeFixture(dir: string, name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
