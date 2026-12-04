import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-skip-note-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const body = (text: string) => { const p = join(dir, `${seq}-b.md`); writeFileSync(p, text); return p; };

test("default allocation names the prose id it stepped over", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--body-file", body("**现象**：见本台账 #21 的做法。\n\n**验收判据**：1. works\n")])).code).toBe(0);
  const created = await run(["new", path, "--title", "next", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("22");
  expect(created.stderr).toContain("skipped #21");
  expect(created.stderr).toMatch(/L\d+/);
});

test("the skip note also appears on --dry-run", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", body("**现象**：见本台账 #21 的做法。\n\n**验收判据**：1. works\n")]);
  const preview = await run(["new", path, "--title", "next", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n"), "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("would skip #21");
});

test("a new issue without a skip keeps stderr free of the note", async () => {
  const created = await run(["new", fixture(), "--title", "plain", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(created.stderr).not.toContain("skipped #");
});

// Round 35 (#171): W271 says "register the id"; an explicit --id now does
// exactly that, naming the reference it registers.
test("an explicit --id registers the prose-reserved number and quotes the reference", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", body("**现象**：见本台账 #21 的做法。\n\n**验收判据**：1. works\n")]);
  const created = await run(["new", path, "--id", "21", "--title", "reserved", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(created.code).toBe(0);
  expect(created.stderr).toMatch(/registers #21 referenced at L\d+/);
  expect(created.stderr).toContain("见本台账 #21");
});