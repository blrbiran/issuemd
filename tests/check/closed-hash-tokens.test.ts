import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const tempDir = mkdtempSync(join(tmpdir(), "issuemd-round24-"));
const repoTempDir = mkdtempSync(join(import.meta.dir, ".round24-git-"));
afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
  rmSync(repoTempDir, { recursive: true, force: true });
});

function fixture(name: string, content: string, dir = tempDir): string {
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}

test("closed criteria and list-relative fences retain W240 tokens without W202", async () => {
  const source = canonical.replace("`a1b2c3d`：连续 3 轮 12/12", "d0adbee：连续 3 轮 12/12");
  const ledger = fixture("hash-verification.md", source, repoTempDir);
  const body = fixture("hash-verification.body", [
    "**现象**：literal `d0adbee` reference",
    "",
    "**复现步骤**",
    "- 示例：",
    "    ```text",
    "    deadbee1",
    "    ```",
    "",
    "**验收判据**：expected behavior",
    "",
  ].join("\n"), repoTempDir);
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);

  const checked = await run(["check", ledger, "--json", "--verify-commits"]);
  const report = JSON.parse(checked.stdout);
  expect(report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W202")).toEqual([]);
  expect(report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W240")).toHaveLength(2);
  const closedCriteriaLine = readFileSync(ledger, "utf8").split("\n").findIndex((line) => line.includes("d0adbee：连续")) + 1;
  const listFenceLine = readFileSync(ledger, "utf8").split("\n").findIndex((line) => line.trim() === "deadbee1") + 1;
  expect(report.diagnostics.warnings.find((warning: { code: string; message: string }) => warning.code === "W240" && warning.message.endsWith("d0adbee"))?.line).toBe(closedCriteriaLine);
  expect(report.diagnostics.warnings.find((warning: { code: string; message: string }) => warning.code === "W240" && warning.message.includes("deadbee1"))?.line).toBe(listFenceLine);
});

async function closeWithArchivedHash(name: string, hash: string, dir = tempDir): Promise<string> {
  const ledger = fixture(`${name}.md`, canonical, dir);
  const body = fixture(`${name}.body`, `**现象**：evidence ${hash}\n\n**验收判据**：expected behavior\n`, dir);
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
  return ledger;
}

test("valid v2 archive payload suppresses W202 but remains eligible for W240", async () => {
  const ledger = await closeWithArchivedHash("archive-hash", "d0adbeea", repoTempDir);
  let report = JSON.parse((await run(["check", ledger, "--json"])).stdout);
  expect(report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W202")).toEqual([]);

  report = JSON.parse((await run(["check", ledger, "--json", "--verify-commits"])).stdout);
  expect(report.diagnostics.warnings.filter((warning: { code: string; message: string }) => warning.code === "W240" && warning.message.includes("d0adbeea"))).toHaveLength(1);
  expect(report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W263")).toEqual([]);

  const afterMarker = fixture("archive-hash-after-marker.md", readFileSync(ledger, "utf8").replace(
    "<!-- issuemd:kept-body:end -->",
    "<!-- issuemd:kept-body:end -->\nordinary appendix reference d0adbeef",
  ));
  report = JSON.parse((await run(["check", afterMarker, "--json"])).stdout);
  expect(report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W202").map((warning: { message: string }) => warning.message)).toEqual([
    "Possible pinned commit hash: d0adbeef",
  ]);
});

test("sync --fix-hashes diff applies byte-for-byte to BOM CRLF without final newline", async () => {
  const lf = canonical.replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：pinned deadbee1");
  const source = `﻿${lf.replaceAll("\n", "\r\n").replace(/\r\n$/, "")}`;
  const ledger = fixture("fix-hashes-bom-crlf.md", source, repoTempDir);
  const preview = await run(["sync", ledger, "--fix-hashes", "--dry-run"]);
  expect(preview.code).toBe(0);
  const patchedPath = join(repoTempDir, "patched.md");
  const patched = spawnSync("patch", ["-s", "-o", patchedPath, ledger], { input: preview.stdout });
  expect(patched.status).toBe(0);
  expect(patched.stderr.toString() + patched.stdout.toString()).toBe("");
  const applied = await run(["sync", ledger, "--fix-hashes"]);
  expect(applied.code).toBe(0);
  expect(readFileSync(patchedPath)).toEqual(readFileSync(ledger));
});
