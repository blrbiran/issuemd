import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../kit.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const node = Bun.which("node")!;
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
function probe(path: string) {
  expect(manifest.scripts.pretest).toBe("node scripts/check-test-runner.mjs");
  return spawnSync(node, [join(root, "scripts/check-test-runner.mjs")], {
    cwd: root, encoding: "utf8", env: { ...process.env, PATH: path },
  });
}

test("npm test names the missing Bun prerequisite before the build", () => {
  const result = probe(tempDir("issuemd-no-test-runner-"));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Install Bun");
  expect(result.stderr).toContain("https://bun.sh");
});

test.each([1, 7])("a Bun version failure (exit %i) is not reported as an absent runner", (code) => {
  const path = tempDir("issuemd-broken-test-runner-");
  if (process.platform === "win32") writeFileSync(join(path, "bun.cmd"), `@echo off\r\necho version probe failed 1>&2\r\nexit /b ${code}\r\n`);
  else writeFileSync(join(path, "bun"), `#!/bin/sh\nprintf 'version probe failed\\n' >&2\nexit ${code}\n`, { mode: 0o755 });
  const result = probe(path);
  expect(result.status).toBe(code);
  expect(result.stderr).toContain("version probe failed");
  expect(result.stderr).not.toContain("Install Bun");
});

test("a working Bun preflight is silent, including a Windows npm shim", () => {
  const path = tempDir("issuemd-test-runner-");
  if (process.platform === "win32") writeFileSync(join(path, "bun.cmd"), "@echo off\r\necho 1.3.14\r\nexit /b 0\r\n");
  else symlinkSync(process.execPath, join(path, "bun"));
  const result = probe(path);
  expect(result.status).toBe(0);
  expect(result.stdout + result.stderr).toBe("");
});
