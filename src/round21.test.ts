import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { run } from "./cli.js";
import { tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-round21-");

function fixture(name: string, content: string): string {
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}

test("closed keep-body archives are readable by show and list", async () => {
  const ledger = fixture("archive-read-ledger.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const body = fixture("archive-read-body.md", "**现象**：historical evidence\n\n**验收判据**：criterion\n");
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  const expectedPayload = "\n**现象**：historical evidence\n\n**验收判据**：criterion\n\n";
  const normalized = "**现象**：historical evidence\n\n**验收判据**：criterion";
  expect(shown.body).toMatchObject({ archived: true, id: "2", text: expectedPayload, content: normalized });

  const bodyOnly = await run(["show", ledger, "2", "--body-only"]);
  expect(bodyOnly.code).toBe(0);
  expect(bodyOnly.stdout).toBe(normalized + "\n");

  const listed = JSON.parse((await run(["list", ledger, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  expect(listed.issues.find(({ id }: { id: string }) => id === "2")?.body).toEqual(shown.body);
});

test("archive reads refuse duplicate copies across appendix sections", async () => {
  const ledger = fixture("archive-read-duplicates.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
  const source = readFileSync(ledger, "utf8");
  const archiveStart = source.indexOf("### #2 ");
  const endMarker = "<!-- issuemd:kept-body:end -->";
  const archiveEnd = source.indexOf(endMarker, archiveStart) + endMarker.length;
  const archive = archiveStart >= 0 && archiveEnd >= endMarker.length ? source.slice(archiveStart, archiveEnd) : undefined;
  expect(archive).toBeDefined();
  writeFileSync(ledger, `${source.trimEnd()}\n\n## 附录\n\n${archive}\n`);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.body).toBeUndefined();
  const bodyOnly = await run(["show", ledger, "2", "--body-only"]);
  expect(bodyOnly.code).toBe(1);
  expect(bodyOnly.stdout).toBe("");
  const listed = JSON.parse((await run(["list", ledger, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  expect(listed.issues.find(({ id }: { id: string }) => id === "2")?.body).toBeUndefined();
});

test("archive reads withhold malformed v2 payload boundaries", async () => {
  const ledger = fixture("archive-read-malformed-v2.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
  writeFileSync(ledger, readFileSync(ledger, "utf8").replace("<!-- issuemd:kept-body:start -->", "<!-- issuemd:kept-body:start-broken -->"));
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.body).toBeUndefined();
  const listed = JSON.parse((await run(["list", ledger, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  expect(listed.issues.find(({ id }: { id: string }) => id === "2")?.body).toBeUndefined();
});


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


test("criteria ends after its final list before ordinary status prose", async () => {
  const ledger = fixture("criteria-status-boundary.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const body = fixture("criteria-status-body.md", [
    "**现象**：probe",
    "",
    "**验收判据**",
    "",
    "1. 重启后保持上次宽度。",
    "2. 拖拽到 1000px。",
    "",
    "   恢复后的宽度必须保持精确的 1000px。",
    "",
    "当前状态：判据 1 已达标，判据 2 未验证。",
  ].join("\n"));
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  const expectedCriteria = "1. 重启后保持上次宽度。；2. 拖拽到 1000px。；恢复后的宽度必须保持精确的 1000px。";
  expect(shown.criteria).toBe(expectedCriteria);
  expect(shown.body.text).toContain("当前状态：判据 1 已达标");
  const close = await run(["close", ledger, "2", "--criteria-from-body", "--dry-run", "--drop-body"]);
  expect(close.stdout).toContain("拖拽到 1000px");
  expect(close.stdout).toContain(`+| 2 | 已修 | P1 | 侧栏宽度不可调 | ${expectedCriteria} |`);
});

test("criteria keeps bullet-list continuations at their marker content column", async () => {
  const ledger = fixture("criteria-bullet-continuation.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const body = fixture("criteria-bullet-continuation.txt", [
    "**验收判据**",
    "",
    "- Restart succeeds.",
    "",
    "  The restored width must be exactly 900px.",
    "",
    "Current status: still unverified.",
  ].join("\n"));
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.criteria).toBe("Restart succeeds.；The restored width must be exactly 900px.");
  expect(shown.criteria).not.toContain("Current status:");
  const close = await run(["close", ledger, "2", "--criteria-from-body", "--dry-run", "--drop-body"]);
  expect(close.stdout).toContain("The restored width must be exactly 900px.");
  expect(close.stdout).not.toContain("+| 2 | 已修 | P1 | 侧栏宽度不可调 | Restart succeeds.；The restored width must be exactly 900px.；Current status:");
});

test("criteria keeps parent-list continuations after nested list items", async () => {
  const ledger = fixture("criteria-parent-list.md", readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const body = fixture("criteria-parent-list.txt", [
    "**验收判据**",
    "",
    "- Restart succeeds.",
    "  - Check the restored window.",
    "  ```md",
    "  100. example",
    "  ```",
    "",
    "  The restored width must be exactly 900px.",
    "",
    "Current status: still unverified.",
  ].join("\n"));
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.criteria).toBe("Restart succeeds.；Check the restored window.；100. example；The restored width must be exactly 900px.");
  const close = await run(["close", ledger, "2", "--criteria-from-body", "--dry-run", "--drop-body"]);
  expect(close.stdout).toContain("+| 2 | 已修 | P1 | 侧栏宽度不可调 | Restart succeeds.；Check the restored window.；100. example；The restored width must be exactly 900px. |");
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
  const injected = Object.keys(shown.labels).find((key) => /^复测记录（\d{4}-\d{2}-\d{2}）$/u.test(key));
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
  expect(version.stdout).toMatch(new RegExp(`^${pkg.version.replace(/\./g, "\\.")} \\(build: /.*\\)\\n$`));
  expect((await run(["--help"])).stdout).toContain("issuemd --version");
});
