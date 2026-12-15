import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ARCHIVE_HEADER, archiveWritesSupported, payloadSha, serializeArchiveFrame } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { closedCatalogWitness } from "../../src/closed-issue-catalog.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-closed-catalog-guard-"));
const rootless = closedCatalogWitness([]);
if ("problem" in rootless) throw new Error(rootless.problem);
const marker = `<!-- issuemd:closed-catalog-witness:v1 count=0 sha256=${rootless.sha256} -->`;
const managed = canonical.replace("## 怎么用", `${marker}\n\n## 怎么用`);
const heading = "### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->";
const activated = `${managed.trimEnd()}\n\n${heading}\n`;

for (const mode of ["apply", "preview"] as const) {
  test(`available catalogs cannot pass an unsupported ordinary writer (${mode})`, async () => {
    const path = fixture(activated);
    const result = await run(["priority", path, "2", "P0", ...(mode === "preview" ? ["--dry-run"] : []), "--json"]);
    expect(result.code).toBe(3);
    expect(JSON.parse(result.stdout).error).toContain("closed-issue archive catalog");
    expect(readFileSync(path, "utf8")).toBe(activated);
  });
}

test("load-only adopt cannot rewrite a catalog ledger", async () => {
  const path = fixture(activated);
  const result = await run(["adopt", path, "--dry-run", "--json"]);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout).error).toContain("closed-issue archive catalog");
  expect(readFileSync(path, "utf8")).toBe(activated);
});

test.skipIf(!archiveWritesSupported())("archive adoption cannot publish a companion that only satisfies legacy slots", async () => {
  const payload = ["### Issue 1: 登录页闪烁", "", "Legacy backup."];
  const pointer = `<!-- issuemd:archived kind=body key=1 sha256=${payloadSha(payload).slice(0, 16)} -->`;
  const original = activated.replace(heading, `${pointer}\n\n${heading}`);
  const path = fixture(original);
  const source = join(dirname(path), "source.archive.md");
  const frames = serializeArchiveFrame({ kind: "body", key: "1", date: "2026-12-15", payload });
  writeFileSync(source, [...ARCHIVE_HEADER("source.md"), "", ...frames, ""].join("\n"));
  const result = await run(["archive", path, "--adopt", source, "--dry-run", "--json"]);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout).error).toContain("closed-issue archive catalog");
  expect(existsSync(path.replace(/\.md$/, ".archive.md"))).toBe(false);
  expect(readFileSync(path, "utf8")).toBe(original);
});

test("a quoted catalog example does not disable ordinary writes", async () => {
  const input = canonical.replace("### Issue 3:", `~~~\n${marker}\n${heading}\n~~~\n\n### Issue 3:`);
  const path = fixture(input);
  expect((await run(["priority", path, "2", "P0"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`~~~\n${marker}\n${heading}\n~~~`);
});
