import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #194: `--before '**根因**'` strips the stars but `--label '**根因**'` did not,
// so the form the docs teach failed. And `show` printed the close note after a
// long archived body, putting the reason a row was closed off-screen.

const dir = mkdtempSync(join(tmpdir(), "issuemd-show-label-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

test("show --label accepts the starred form the docs use", async () => {
  const path = fixture();
  const bare = await run(["show", path, "2", "--label", "根因"]);
  const starred = await run(["show", path, "2", "--label", "**根因**"]);
  expect(bare.code).toBe(0);
  expect(starred.code).toBe(0);
  expect(starred.stdout).toBe(bare.stdout);
  // A truly missing label still fails the same way under both forms.
  expect((await run(["show", path, "2", "--label", "**不存在**"])).code).toBe(1);
});

test("show puts the close note before the archived body", async () => {
  const path = fixture();
  const body = join(dir, `note-body-${++seq}.md`);
  writeFileSync(body, "一段足够长的归档正文，用来确认备注排在它前面。\n\n**验收判据**：重启后保持上次宽度。\n");
  expect((await run(["body", path, "2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "复测通过", "--keep-body"])).code).toBe(0);
  const shown = (await run(["show", path, "2"])).stdout;
  const noteAt = shown.indexOf("关闭复核记录");
  const criteriaAt = shown.indexOf("判据:");
  const bodyAt = shown.indexOf("一段足够长的归档正文");
  expect(noteAt).toBeGreaterThan(-1);
  expect(criteriaAt).toBeGreaterThan(-1);
  expect(bodyAt).toBeGreaterThan(-1);
  expect(noteAt).toBeGreaterThan(criteriaAt);
  expect(noteAt).toBeLessThan(bodyAt);
});

test("close --keep-body names the archive line it wrote", async () => {
  const path = fixture();
  const result = await run(["close", path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"]);
  expect(result.code).toBe(0);
  const match = /kept \d+ body line\(s\), \d+ bytes in 附录 at L(\d+)/.exec(result.stderr);
  expect(match).not.toBeNull();
  const line = Number(match![1]);
  const file = readFileSync(path, "utf8").split("\n");
  expect(file[line - 1]).toMatch(/^### #2 /);
});