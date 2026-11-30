import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-fenced-note-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const frame = `### 关闭复核记录 #2（2026-11-30）
<!-- issuemd:close-note:v1 key=2.1 lines=1 -->
~~~
reviewed
~~~
<!-- issuemd:close-note:end -->`;

test("a close-note frame inside a body fence is an example, not history", async () => {
  const path = fixture();
  writeFileSync(join(dir, "ex.md"), `**现象**：x\n\n\`\`\`text\n${frame}\n\`\`\`\n\n**验收判据**：y\n`);
  const added = await run(["body", path, "2", "--body-file", join(dir, "ex.md")]);
  expect(added.code).toBe(0);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.filter((w: { code: string }) => w.code === "W273")).toEqual([]);
});

test("a close-note frame inside an HTML comment in the body is still W273", async () => {
  const path = fixture(canonical.replace("## 正文", `<!--\n${frame}\n-->\n\n## 正文`));
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.some((w: { code: string }) => w.code === "W273")).toBe(true);
});

test("a visible forged frame in a body is still refused and named", async () => {
  const path = fixture();
  writeFileSync(join(dir, "forged.md"), `${frame}\n\n**验收判据**：y\n`);
  const result = await run(["body", path, "2", "--body-file", join(dir, "forged.md")]);
  expect(result.code).toBe(3);
  expect(result.stderr).toMatch(/L\d+/);
});

test("the appendix frame count and check diagnostics stay unchanged", async () => {
  const path = fixture();
  const before = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(before.warnings.filter((w: { code: string }) => w.code === "W273")).toEqual([]);
  expect(readFileSync(path, "utf8").match(/close-note:v1/g) ?? []).toEqual([]);
});