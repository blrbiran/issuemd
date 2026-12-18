import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// #191: close deletes the body by design (ADR-0003). reopen then built a
// skeleton from the row and said nothing — an empty `**现象**：` looked like a
// real, if terse, body. reopen now says the body is a skeleton when there is no
// archive to restore, and names the recovery path.

const dir = tempDir("issuemd-reopen-empty-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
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
test.skipIf(!archiveWrites)("round 38 review: close then reopen on a ledger without 附录 leaves no empty auto 附录", async () => {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template.replace(/\n## 附录\n?$/, "\n"));
  expect((await run(["new", path, "--title", "p", "--body-file", body("**现象**：KEEP.\n\n**验收判据**：\n- x\n- y\n")])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  expect(before).not.toContain("## 附录");
  expect((await run(["close", path, "1"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("## 附录");
  expect((await run(["reopen", path, "1"])).code).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain("issuemd:appendix:auto");
  expect(after).toBe(before);
});

test("round 38 review: close --drop-body then reopen on a ledger without 附录 leaves no empty auto 附录", async () => {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template.replace(/\n## 附录\n?$/, "\n"));
  expect((await run(["new", path, "--title", "p", "--body-file", body("**现象**：KEEP.\n\n**验收判据**：\n- x\n- y\n")])).code).toBe(0);
  expect((await run(["close", path, "1", "--drop-body"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("<!-- issuemd:appendix:auto -->");
  expect((await run(["reopen", path, "1"])).code).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain("## 附录");
  expect(after).not.toContain("issuemd:appendix:auto");
  expect(after).toMatch(/- x\n- y\n$|1\. x\n2\. y\n$/);
});
