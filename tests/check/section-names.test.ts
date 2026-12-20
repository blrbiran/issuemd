/**
 * Round 12 §2 (#431): a message names a section as the ledger spells it —
 * the actual heading — never the vocabulary's spelling. The 2026-12-14
 * ledger (English statuses, Chinese structure) is where the two differ.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { starter1214, tempDir } from "../kit.js";

async function halfEnglish(edit: (text: string) => string = (text) => text) {
  const path = join(tempDir("issuemd-section-names-"), "half.md");
  writeFileSync(path, starter1214);
  expect((await run(["new", path, "--title", "Login", "--criteria", "Works"])).code).toBe(0);
  writeFileSync(path, edit(readFileSync(path, "utf8")));
  return path;
}

test("sync --blank-lines names the appendix as written, like check's W286", async () => {
  const path = await halfEnglish((text) => text.replace(/## 附录\n/u, "## 附录\n\nx\n\n\n\ny\n"));
  const check = (await run(["check", path])).stdout;
  expect(check).toContain("附录");
  const preview = await run(["sync", path, "--blank-lines", "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  expect(preview.stdout + preview.stderr).toContain("in ## 附录");
  expect(preview.stdout + preview.stderr).not.toContain("Appendix");
});

test("sync --guide names the guide and statuses sections as written", async () => {
  const guide = await halfEnglish((text) => text.replace("<!-- issuemd:guide:begin -->\n", ""));
  const noGuide = await run(["sync", guide, "--guide", "--dry-run"]);
  expect(noGuide.code).toBe(3);
  expect(noGuide.stderr).toContain("怎么用");
  expect(noGuide.stderr).not.toContain("How to use");
  const statuses = await halfEnglish((text) => text.replace("<!-- issuemd:statuses:end -->\n", ""));
  const noStatuses = await run(["sync", statuses, "--guide", "--dry-run"]);
  expect(noStatuses.code).not.toBe(0);
  expect(noStatuses.stderr).not.toContain("Statuses");
});

test("close --note on a closed row names the appendix as written when it ends in an open fence", async () => {
  const path = await halfEnglish();
  expect((await run(["close", path, "1"])).code).toBe(0);
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n~~~\nunclosed\n`);
  const note = await run(["close", path, "1", "--note", "Verified", "--dry-run"]);
  expect(note.code).toBe(3);
  expect(note.stderr).toContain("附录 ends inside an unclosed fence");
});

test("list --all heads each table with the ledger's own heading", async () => {
  const path = await halfEnglish();
  const listed = await run(["list", path, "--all"]);
  expect(listed.code, listed.stderr).toBe(0);
  expect(listed.stdout).toContain("## 索引");
  expect(listed.stdout).not.toContain("## Index");
});
