import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-round21-");

function fixture(name: string, content: string): string {
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}


test("show prints current open criteria once but keeps closed criteria and the JSON field", async () => {
  const path = fixture("show-criteria.md", readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const open = await run(["show", path, "2"]);
  expect(open.code).toBe(0);
  expect(open.stdout.split("重启后保持上次宽度。")).toHaveLength(2);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria).toBe("重启后保持上次宽度。");
  expect((await run(["show", path, "1"])).stdout).toContain("判据: ");
});

test.each(["\n", "\r\n"])("the CLI preserves an unterminated markerless body-only result with %j input", async (eol) => {
  const original = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const beforeAppendix = original.slice(0, original.indexOf("## 附录\n")).trimEnd();
  const sourceLf = `${beforeAppendix}\n\n## 附录\n\n### #1 登录页闪烁（已关闭，正文保留）\nlegacy payload`;
  const source = eol === "\n" ? sourceLf : sourceLf.replaceAll("\n", eol);
  const ledger = fixture(`legacy-executable-${eol === "\n" ? "lf" : "crlf"}.md`, source);
  const child = spawnSync(process.execPath, [join(import.meta.dir, "../../bin/issuemd.ts"), "show", ledger, "1", "--body-only"], { encoding: "utf8" });
  expect(child.status).toBe(0);
  expect(child.stdout).toBe("legacy payload" + eol);         // normalized view always ends with one EOL
  expect(child.stderr).toBe("");
});

test("open body-only output now ends with one EOL at EOF", async () => {
  const canonical = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const ledger = fixture("open-body-only-eof.md", canonical.slice(0, canonical.indexOf("\n## 附录\n")).replace(/\n+$/, ""));
  const expected = await run(["show", ledger, "4", "--body-only"]);
  expect(expected.code).toBe(0);
  expect(expected.stdout.endsWith("\n")).toBe(true);
  const child = spawnSync(process.execPath, [join(import.meta.dir, "../../bin/issuemd.ts"), "show", ledger, "4", "--body-only"], { encoding: "utf8" });
  expect(child.status).toBe(0);
  expect(child.stdout).toBe(expected.stdout);
  expect(child.stderr).toBe("");
});


test("version flag reports the package version and appears in help", async () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const version = await run(["--version"]);
  expect(version.code).toBe(0);
  expect(version.stderr).toBe("");
  // The build path is absolute: "/…" on POSIX, "D:\…" on Windows.
  expect(version.stdout).toMatch(new RegExp(`^${pkg.version.replace(/\./g, "\\.")} \\(build: (?:/|[A-Za-z]:\\\\).*\\)\\n$`));
  expect((await run(["--help"])).stdout).toContain("issuemd --version");
});
