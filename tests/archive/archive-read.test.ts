import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 37 A1: after a default close the body lives in `<stem>.archive.md`.
// Every read view must resolve the 附录 pointer to that frame instead of
// reporting "no body" (regression from round 36).

const root = tempDir("issuemd-round37-read-");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  return { dir, path, archive: join(dir, "x.archive.md") };
};

/** Two copies of the canonical ledger with #2 closed: one default (archive file), one --keep-body. */
async function closedPair() {
  const framed = fresh();
  const kept = fresh();
  expect((await run(["close", framed.path, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await run(["close", kept.path, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  expect(readFileSync(framed.path, "utf8")).toContain("<!-- issuemd:archived kind=body key=2 ");
  return { framed, kept };
}

test.skipIf(!archiveWrites)("show prints the archive-file body and names its source on stderr", async () => {
  const { framed } = await closedPair();
  const shown = await run(["show", framed.path, "2"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("**现象**：侧栏固定 240px，无法拖拽。");
  expect(shown.stdout).not.toContain("无保留正文");
  expect(shown.stderr).toMatch(/note: #2 body read from x\.archive\.md \(frame L\d+, sha256 [0-9a-f]{8}/);
});

test.skipIf(!archiveWrites)("show --body-only is byte-identical to the kept-body output", async () => {
  const { framed, kept } = await closedPair();
  const fromFile = await run(["show", framed.path, "2", "--body-only"]);
  const fromKept = await run(["show", kept.path, "2", "--body-only"]);
  expect(fromKept.code).toBe(0);
  expect(fromFile.code).toBe(0);
  expect(fromFile.stdout).toBe(fromKept.stdout);
});

test.skipIf(!archiveWrites)("show --json carries the body with a source marker; kept-body JSON is unchanged", async () => {
  const { framed, kept } = await closedPair();
  const fileView = JSON.parse((await run(["show", framed.path, "2", "--json"])).stdout);
  const keptView = JSON.parse((await run(["show", kept.path, "2", "--json"])).stdout);
  expect(fileView.body.source).toBe("archive-file");
  expect(fileView.body.archiveFile).toBe("x.archive.md");
  expect(fileView.body.content).toBe(keptView.body.content);
  expect(fileView.body.text).toBe(keptView.body.text);
  expect(fileView.labels).toEqual(keptView.labels);
  expect(keptView.body.source).toBeUndefined();
  expect(keptView.body.archiveFile).toBeUndefined();
  // Ledger coordinates would mislead a consumer slicing ledger lines; the
  // archive-file coordinates carry explicit names instead.
  expect(fileView.body.line).toBeUndefined();
  expect(fileView.body.end).toBeUndefined();
  const archiveLines = readFileSync(framed.archive, "utf8").split("\n");
  expect(archiveLines[fileView.body.frameLine - 1]).toBe("### #2 关闭正文（issuemd 外置，勿手改）");
  expect(archiveLines.slice(fileView.body.payloadLine - 1, fileView.body.payloadEnd).join("\n") + "\n").toBe(fileView.body.text);
  const label = JSON.parse((await run(["show", framed.path, "2", "--label", "现象", "--json"])).stdout);
  expect(label.body.line).toBeUndefined();
  expect(label.body.payloadLine).toBe(fileView.body.payloadLine);
  expect(typeof keptView.body.line).toBe("number");
  expect(keptView.body.payloadLine).toBeUndefined();
});

test.skipIf(!archiveWrites)("list --json --with-body resolves the pointer too", async () => {
  const { framed, kept } = await closedPair();
  const fileList = JSON.parse((await run(["list", framed.path, "--closed", "--json", "--with-body"])).stdout);
  const keptList = JSON.parse((await run(["list", kept.path, "--closed", "--json", "--with-body"])).stdout);
  const fileIssue = fileList.issues.find((issue: { id: string }) => issue.id === "2");
  const keptIssue = keptList.issues.find((issue: { id: string }) => issue.id === "2");
  expect(fileIssue.body.content).toBe(keptIssue.body.content);
  expect(fileIssue.body.source).toBe("archive-file");
  expect(fileIssue.criteriaItems).toEqual(keptIssue.criteriaItems);
  expect(fileIssue.body.line).toBeUndefined();
  expect(fileIssue.body.end).toBeUndefined();
  expect(fileIssue.body.payloadEnd - fileIssue.body.payloadLine + 1).toBe(keptIssue.body.lineCount);
  const all = JSON.parse((await run(["list", framed.path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  expect(all.issues.find((issue: { id: string }) => issue.id === "2").body.line).toBeUndefined();
});

test.skipIf(!archiveWrites)("show --label reads the archive-file body, including --archived criteria", async () => {
  const { framed } = await closedPair();
  const label = await run(["show", framed.path, "2", "--label", "现象"]);
  expect(label.code).toBe(0);
  expect(label.stdout).toBe("**现象**：侧栏固定 240px，无法拖拽。");
  const criteria = await run(["show", framed.path, "2", "--label", "验收判据", "--archived"]);
  expect(criteria.code).toBe(0);
  expect(criteria.stdout).toBe("**验收判据**：重启后保持上次宽度。");
  expect(criteria.stderr).toContain("x.archive.md");
});

test.skipIf(!archiveWrites)("a missing archive file is reported explicitly, pointing at check", async () => {
  const { framed } = await closedPair();
  renameSync(framed.archive, join(framed.dir, "moved.md"));
  const shown = await run(["show", framed.path, "2"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).not.toContain("无保留正文");
  expect(shown.stdout).toContain("x.archive.md");
  expect(shown.stderr).toContain("is not beside the ledger; see issuemd check");
  const only = await run(["show", framed.path, "2", "--body-only"]);
  expect(only.code).toBe(3);
  expect(only.stderr).not.toContain("has no body of its own");
  expect(only.stderr).toContain("x.archive.md");
  expect(only.stderr).toContain("issuemd check");
  const json = JSON.parse((await run(["show", framed.path, "2", "--json"])).stdout);
  expect(json.body).toBeUndefined();
  expect(json.bodyUnavailable.source).toBe("archive-file");
  expect(json.bodyUnavailable.problem).toContain("not beside the ledger");
  const listed = JSON.parse((await run(["list", framed.path, "--closed", "--json", "--with-body"])).stdout);
  expect(listed.issues.find((issue: { id: string }) => issue.id === "2").bodyUnavailable.archiveFile).toBe("x.archive.md");
});

test.skipIf(!archiveWrites)("a frame whose payload was edited by hand is not shown", async () => {
  const { framed } = await closedPair();
  writeFileSync(framed.archive, readFileSync(framed.archive, "utf8").replace("无法拖拽", "可以拖拽"));
  // Every way of asking for the text that is gone answers the same (#504).
  for (const extra of [["--body-only"], ["--archived"], ["--label", "现象", "--archived"]]) {
    const only = await run(["show", framed.path, "2", ...extra]);
    expect({ extra, code: only.code, stdout: only.stdout }).toEqual({ extra, code: 3, stdout: "" });
    expect(only.stderr).toContain("no body frame for #2");
  }
  const shown = await run(["show", framed.path, "2"]);
  expect(shown.stdout).not.toContain("可以拖拽");
});
