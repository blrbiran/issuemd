import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #191: close deletes the body by design (ADR-0003). reopen then built a
// skeleton from the row and said nothing — an empty `**现象**：` looked like a
// real, if terse, body. reopen now says the body is a skeleton when there is no
// archive to restore, and names the recovery path.

const dir = mkdtempSync(join(tmpdir(), "issuemd-reopen-empty-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const fixture = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, template); return p; };
const body = (text: string) => { const p = join(dir, `b-${++seq}.md`); writeFileSync(p, text); return p; };

test("reopen without an archive says the body is a skeleton", async () => {
  const path = fixture();
  expect((await run(["new", path, "--title", "p", "--body-file", body("**现象**：KEEP.\n\n**验收判据**：x\n")])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--drop-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "1"]);
  expect(reopened.code).toBe(0);
  expect(reopened.stderr).toContain("had no kept-body archive");
  expect(reopened.stderr).toContain("skeleton");
  expect(reopened.stderr).toContain("git log -p");
});

test("the same note appears on a reopen dry-run", async () => {
  const path = fixture();
  expect((await run(["new", path, "--title", "p", "--body-file", body("**现象**：KEEP.\n\n**验收判据**：x\n")])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--drop-body"])).code).toBe(0);
  const preview = await run(["reopen", path, "1", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("had no kept-body archive");
});

test("reopen with --keep-body restores the body and stays silent", async () => {
  const path = fixture();
  expect((await run(["new", path, "--title", "p", "--body-file", body("**现象**：KEEP THIS.\n\n**验收判据**：x\n")])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--keep-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "1"]);
  expect(reopened.code).toBe(0);
  expect(reopened.stderr).not.toContain("had no kept-body archive");
  expect((await run(["show", path, "1", "--body-only"])).stdout).toContain("KEEP THIS.");
});

test("the note precedes the W261 hint when both apply", async () => {
  const path = fixture();
  // Close with --no-criteria leaves the reopened skeleton without criteria.
  expect((await run(["new", path, "--title", "p", "--body-file", body("**现象**：KEEP.\n")])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--no-criteria", "--drop-body"])).code).toBe(0);
  const reopened = await run(["reopen", path, "1"]);
  expect(reopened.code).toBe(0);
  const skeletonAt = reopened.stderr.indexOf("had no kept-body archive");
  const w261At = reopened.stderr.indexOf("no acceptance criteria");
  expect(skeletonAt).toBeGreaterThan(-1);
  expect(w261At).toBeGreaterThan(-1);
  expect(skeletonAt).toBeLessThan(w261At);
});