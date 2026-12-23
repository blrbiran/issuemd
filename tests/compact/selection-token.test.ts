import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { compactPlanToken, ledgerIdentity, parsePlanToken } from "../../src/body-manifest.js";
import { parseIfUnchanged } from "../../src/cli-token.js";
import { operationDigest } from "../../src/preview-operation.js";
import { archiveWrites, canonical, tempDir, pinnedDate } from "../kit.js";

// #332: the logical-round selection is versioned into the reviewed operation.
// A preview token from a build that counted appends must not apply the new
// choice; the same ledger, options and inputs with the old operation digest
// must exit 4.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-selection-token-");
let n = 0;
function fixture(): string {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, canonical.replace("**验收判据**：重启后保持上次宽度。",
    `**验收判据**：重启后保持上次宽度。\n\n**复测（2026-11-01）** <!-- issuemd:seq 1 2026-12-02 -->：old\n\n**复测（2026-11-04）** <!-- issuemd:seq 2 2026-12-02 -->：new\n`));
  return path;
}

test.skipIf(!archiveWrites).each([false, true])("a previous-policy body token cannot apply single or batch selection (batch %s)", async (all) => {
  const path = fixture();
  const before = readFileSync(path);
  const selector = all ? ["--all-open"] : ["2"];
  const args = ["body", path, ...selector, "--to-archive", "--keep-latest", "1"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const current = parseIfUnchanged(JSON.parse(preview.stdout).ifUnchanged)!;
  const operation = operationDigest("body", all ? [] : ["2"], { "to-archive": true, "keep-latest": "1", pointerLayout: "2", selection: "2", ...(all ? { "all-open": true } : {}) });
  expect(operation).not.toBe(current.operation);
  const old = `${current.ledger}-${current.identity}${current.inputs}${operation}`;
  const applied = await run([...args, "--if-unchanged", old]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("operation or target changed");
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(path.replace(/\.md$/, ".archive.md"))).toBe(false);
});

test("a bare content snapshot from a read stays refused for the selection", async () => {
  const path = fixture();
  const shown = JSON.parse((await run(["show", path, "2", "--json"])).stdout) as { snapshot: string };
  const applied = await run(["body", path, "2", "--to-archive", "--keep-latest", "1", "--if-unchanged", shown.snapshot]);
  expect(applied.code).toBe(4);
});

test.skipIf(!archiveWrites)("the preview's own S-I still applies", async () => {
  const path = fixture();
  const preview = await run(["body", path, "2", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  const envelope = JSON.parse(preview.stdout) as { ifUnchanged: string };
  const applied = await run(["body", path, "2", "--to-archive", "--keep-latest", "1", "--if-unchanged", envelope.ifUnchanged]);
  expect(applied.code).toBe(0);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.errors).toEqual([]);
});

test.skipIf(!archiveWrites)("a compact v3 intent from the previous selection policy does not apply", async () => {
  const { encodeCompactIntent, decodeEvidenceIntent } = await import("../../src/compact-intent.js");
  const path = fixture();
  const before = readFileSync(path);
  const args = ["compact", path, "--bodies", "keep-latest=1"];
  const { plan } = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const { date, snapshot, items } = decodeEvidenceIntent(plan)!;
  const options = { bodies: 1, keep: [], sections: [], criteriaManifest: false, selection: 2 };
  const old = encodeCompactIntent(date, { snapshot, items: items! }, { ledger: ledgerIdentity(path), options });
  expect((await run([...args, "--if-plan", old])).code).toBe(4);
  expect(readFileSync(path)).toEqual(before);
});


test.each(["v1:" + "1".repeat(64), "v2:2026-12-08:" + "1".repeat(64)])(
  "a legacy compact plan does not apply the new selection (%s)", async (tokenFormat) => {
    const path = fixture();
    const before = readFileSync(path);
    const { snapshot } = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
    const options = { bodies: 1, keep: [], sections: [], criteriaManifest: false, selection: 2 };
    const token = compactPlanToken(snapshot, options, undefined, ledgerIdentity(path), "2026-12-08", parsePlanToken(tokenFormat));
    const result = await run(["compact", path, "--bodies", "keep-latest=1", "--if-plan", token]);
    expect(result.code).toBe(4);
    expect(readFileSync(path)).toEqual(before);
    expect(existsSync(path.replace(/\.md$/, ".archive.md"))).toBe(false);
  },
);
