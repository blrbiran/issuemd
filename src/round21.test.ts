import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { run } from "./cli.js";
import { tempDir, pinnedDate } from "../tests/kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-round21-");

function fixture(name: string, content: string): string {
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}


test.each(["\n", "\r\n"])("the CLI preserves an unterminated markerless body-only result with %j input", async (eol) => {
  const original = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const beforeAppendix = original.slice(0, original.indexOf("## 附录\n")).trimEnd();
  const sourceLf = `${beforeAppendix}\n\n## 附录\n\n### #1 登录页闪烁（已关闭，正文保留）\nlegacy payload`;
  const source = eol === "\n" ? sourceLf : sourceLf.replaceAll("\n", eol);
  const ledger = fixture(`legacy-executable-${eol === "\n" ? "lf" : "crlf"}.md`, source);
  const child = spawnSync(process.execPath, [join(import.meta.dir, "../bin/issuemd.ts"), "show", ledger, "1", "--body-only"], { encoding: "utf8" });
  expect(child.status).toBe(0);
  expect(child.stdout).toBe("legacy payload" + eol);         // normalized view always ends with one EOL
  expect(child.stderr).toBe("");
});

test("open body-only output now ends with one EOL at EOF", async () => {
  const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const ledger = fixture("open-body-only-eof.md", canonical.slice(0, canonical.indexOf("\n## 附录\n")).replace(/\n+$/, ""));
  const expected = await run(["show", ledger, "4", "--body-only"]);
  expect(expected.code).toBe(0);
  expect(expected.stdout.endsWith("\n")).toBe(true);
  const child = spawnSync(process.execPath, [join(import.meta.dir, "../bin/issuemd.ts"), "show", ledger, "4", "--body-only"], { encoding: "utf8" });
  expect(child.status).toBe(0);
  expect(child.stdout).toBe(expected.stdout);
  expect(child.stderr).toBe("");
});


test("body append moves unlabelled retest notes outside the criteria block", async () => {
  const ledger = fixture("append-criteria-note.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const body = fixture("append-criteria-body.md", "**现象**：probe\n\n**验收判据**\n\n1. 重新启动成功。\n");
  const retest = fixture("append-criteria-note.txt", "复测：重新启动仍然失败。\n");
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);

  const appended = await run(["body", ledger, "2", "--append", "--body-file", retest]);
  expect(appended.code).toBe(0);
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.criteria).toBe("1. 重新启动成功。");
  const injected = Object.keys(shown.labels).find((key) => /^复测记录（2026-12-08）$/u.test(key));
  expect(shown.labels[injected!]).toContain("复测：重新启动仍然失败。");

  const skeleton = fixture("append-empty-criteria.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  expect((await run(["new", skeleton, "--title", "empty criteria append"])).code).toBe(0);
  const emptyRetest = fixture("append-empty-criteria.txt", "复测：仍然失败。\n");
  expect((await run(["body", skeleton, "21", "--append", "--body-file", emptyRetest])).code).toBe(0);
  const report = JSON.parse((await run(["check", skeleton, "--json"])).stdout);
  expect(report.warnings).toContainEqual(expect.objectContaining({ code: "W261", id: "21" }));
});

test("version flag reports the package version and appears in help", async () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const version = await run(["--version"]);
  expect(version.code).toBe(0);
  expect(version.stderr).toBe("");
  // The build path is absolute: "/…" on POSIX, "D:\…" on Windows.
  expect(version.stdout).toMatch(new RegExp(`^${pkg.version.replace(/\./g, "\\.")} \\(build: (?:/|[A-Za-z]:\\\\).*\\)\\n$`));
  expect((await run(["--help"])).stdout).toContain("issuemd --version");
});
