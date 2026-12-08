import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { round42Fixtures } from "../tests/round42-fixtures.js";

// #194: `--before '**根因**'` strips the stars but `--label '**根因**'` did not,
// so the form the docs teach failed. And `show` printed the close note after a
// long archived body, putting the reason a row was closed off-screen.

const { root: dir, fixture } = round42Fixtures("show-label", "flat");

test("show puts the close note before the archived body", async () => {
  const path = fixture();
  const body = join(dir, "note-body.md");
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

