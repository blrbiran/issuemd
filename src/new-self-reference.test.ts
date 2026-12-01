import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-new-self-ref-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(content: string): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, content);
  return path;
}
function body(content: string): string {
  const path = join(dir, `body-${++sequence}.txt`);
  writeFileSync(path, content);
  return path;
}

// The candidate ledger (the new body already inserted) recomputed the prose
// ceiling, so a body that mentions its own id reserved that id against itself
// (dogfood #154): `new --body-file <mentions #1>` failed on an empty ledger.
test("a new body that mentions its own id still creates the issue", async () => {
  const path = fixture(`${template}\n`);
  const created = await run(["new", path, "--title", "self reference", "--body-file", body(
    "**现象**：本条 #1 尚未实现。\n\n**验收判据**：1. works\n",
  )]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("1");
});

test("an explicit --id that the new body references is accepted", async () => {
  const path = fixture(canonical.replace("## 正文", "| 557 | 已修 | P2 | old issue | works |\n\n## 正文"));
  const created = await run(["new", path, "--id", "900", "--title", "explicit id", "--body-file", body(
    "**现象**：引用了 Orca 的 #900 的结论。\n\n**验收判据**：1. works\n",
  )]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("900");
});

// Round 35 (#171): W271 tells the user to register a prose-reserved id; an
// explicit --id now does that (with a note) instead of refusing.
test("an explicit --id registers a prose-reserved id and names the reference", async () => {
  const path = fixture(canonical);
  const withRef = await run(["body", path, "2", "--body-file", body("**现象**：见 #21 的做法。\n\n**验收判据**：1. works\n")]);
  expect(withRef.code).toBe(0);
  const created = await run(["new", path, "--id", "21", "--title", "reserved", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(created.code).toBe(0);
  expect(created.stderr).toMatch(/registers #21 referenced at L\d+/);
});

test("default allocation still skips a reserved prose id", async () => {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", body("**现象**：见 #21 的做法。\n\n**验收判据**：1. works\n")])).code).toBe(0);
  const created = await run(["new", path, "--title", "next", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("22");
});