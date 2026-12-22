import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { run } from "../../src/cli.js";
import { built } from "../built.js";
import { tempDir } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const dir = tempDir("issuemd-find-single-pass-");

const canonical = `# Demo Issue 台账

## 索引

| # | 状态 | P | 摘要 |
|---|---|---|---|
| 2 | 未决 | P2 | 侧栏 |

## 已关闭

| # | 状态 | P | 摘要 | 判据 |
|---|---|---|---|---|

## 正文

### Issue 2: 侧栏

**现象**：needle in the live body.

## 附录
`;

const archive = [
  ARCHIVE_HEADER("ledger.md").join("\n"),
  ...[
    serializeArchiveFrame({ kind: "body", key: "1000", date: "2026-12-04", payload: ["needle archived one", "other"] }),
    serializeArchiveFrame({ kind: "evidence", key: "2", date: "2026-12-04", label: "复核", blocks: 1, payload: ["needle in evidence"] }),
  ].map((frame) => frame.join("\n")),
].join("\n");

test("find reads each archive payload once, during the verification scan", async () => {
  const path = join(dir, "ledger.md");
  writeFileSync(path, canonical);
  writeFileSync(join(dir, "ledger.archive.md"), archive);
  const result = await run(["find", path, "needle", "--json"]);
  expect(result.code).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report.matches.map((match: { text: string }) => match.text)).toEqual([
    "**现象**：needle in the live body.",
    "needle archived one",
    "needle in evidence",
  ]);
  expect(report.scope.archiveFrames).toBe(2);
});

test("find falls back to the ledger when the archive changes after the scan", async () => {
  const path = join(dir, "race.md");
  writeFileSync(path, canonical.replace("ledger.md", "race.md"));
  const archivePath = join(dir, "race.archive.md");
  writeFileSync(archivePath, [
    ARCHIVE_HEADER("race.md"),
    serializeArchiveFrame({ kind: "body", key: "1000", date: "2026-12-04", payload: ["needle archived"] }).join("\n"),
  ].join("\n"));
  // A preload hook appends to the archive the first time the scan's descriptor
  // is read, so the post-consume stat check must see a changed file.
  const preload = join(dir, "mutate.cjs");
  writeFileSync(preload, `const fs = require("node:fs");
const original = fs.readSync;
let done = false;
fs.readSync = function (fd, ...rest) {
  const bytes = original.call(fs, fd, ...rest);
  if (!done && bytes > 0) {
    done = true;
    fs.appendFileSync(${JSON.stringify(archivePath)}, "\\n### #1001 关闭正文（issuemd 外置，勿手改）\\n");
  }
  return bytes;
};
`);
  const bin = built("bin/issuemd.js");
  const lookup = spawnSync(process.execPath, ["--require", preload, bin, "find", path, "needle", "--json"], { cwd: dir, encoding: "utf8", timeout: 10_000 });
  expect(lookup.status).toBe(0);
  const report = JSON.parse(lookup.stdout);
  // The changed archive is skipped: only ledger matches remain, and the scope
  // says the archive file was not used.
  expect(report.matches.map((match: { where: string }) => match.where)).toEqual(["body"]);
  expect(report.scope.archiveFileSkipped).toBe(true);
});

test.skipIf(process.platform === "win32")("find does not release archive hits when its pathname is replaced", () => {
  const path = join(dir, "replacement.md");
  writeFileSync(path, canonical);
  const companion = join(dir, "replacement.archive.md");
  const archiveFor = (text: string) => [ARCHIVE_HEADER("replacement.md").join("\n"),
    serializeArchiveFrame({ kind: "body", key: "1000", date: "2026-12-04", payload: [text] }).join("\n")].join("\n");
  writeFileSync(companion, archiveFor("needle before replacement"));
  writeFileSync(join(dir, "incoming.md"), archiveFor("replacement text"));
  const preload = join(dir, "replace.cjs");
  writeFileSync(preload, `const fs = require("node:fs");
const original = fs.readSync;
let done = false;
fs.readSync = function (fd, ...rest) {
  const bytes = original.call(fs, fd, ...rest);
  if (!done && bytes > 0) {
    done = true;
    fs.renameSync(${JSON.stringify(companion)}, ${JSON.stringify(join(dir, "outgoing.md"))});
    fs.renameSync(${JSON.stringify(join(dir, "incoming.md"))}, ${JSON.stringify(companion)});
  }
  return bytes;
};
`);
  const lookup = spawnSync(process.execPath, ["--require", preload, built("bin/issuemd.js"), "find", path, "needle", "--json"], { cwd: dir, encoding: "utf8", timeout: 10_000 });
  expect(lookup.status).toBe(0);
  expect(JSON.parse(lookup.stdout)).toMatchObject({
    matches: [{ where: "body" }],
    scope: { archiveFrames: 0, archiveFileSkipped: true, complete: false },
  });
});