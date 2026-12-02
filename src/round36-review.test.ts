import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 36 batch 1, independent review findings: each fix has a regression.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r36-review-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, `${++seq}-${name}`); writeFileSync(p, text); return p; };
const warningsOf = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string }[];

test("a damaged note frame behind an unclosed body fence still reports W273", async () => {
  const path = write("L.md", template);
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["new", path, "--title", "t2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria-from-body", "--drop-body", "--note", "n"])).code).toBe(0);
  let text = readFileSync(path, "utf8");
  text = text.replace(/<!-- issuemd:close-note:v1 [^\n]*-->\n/, "");
  text = text.replace("### Issue 2: t2\n\n", "### Issue 2: t2\n\n```text\n");
  writeFileSync(path, text);
  const codes = (await warningsOf(path)).map(({ code }) => code);
  expect(codes).toContain("W273");
});

test("a manifest that drops a body's opening paragraph must list (preamble); one body warns", async () => {
  const path = write("L.md", template);
  const body = write("b.md", "Important preamble context paragraph.\n\n**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  const next = write("n.md", "**背景**：p\n\n**验收判据**\n- a\n");
  const m = write("m.json", JSON.stringify({ version: 1, items: [{ id: "1", file: next }] }));
  const refused = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("(preamble)");
  const ok = write("ok.json", JSON.stringify({ version: 1, items: [{ id: "1", file: next, allowRemove: ["(preamble)"] }] }));
  const dry = JSON.parse((await run(["body", path, "--from-manifest", ok, "--dry-run", "--json"])).stdout);
  expect(dry.items[0].blocks.removed.map((b: { label: string }) => b.label)).toEqual(["(preamble)"]);
  const single = await run(["body", path, "1", "--body-file", next, "--dry-run"]);
  expect(single.stderr).toContain("#1 loses text in (preamble)");
});

test("an emptied block is named in the manifest text report with its id", async () => {
  const path = write("L.md", template);
  const body = write("b.md", "**背景**：p\n\n**根因**：一\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  const next = write("n.md", "**背景**：p\n\n**根因**：\n\n**验收判据**\n- a\n");
  const m = write("m.json", JSON.stringify({ version: 1, items: [{ id: "1", file: next, allowRemove: ["根因"] }] }));
  const dry = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("#1 loses text in **根因** (emptied)");
});

test("an H3 that ends 附录 stops before the trailing issuemd marker", async () => {
  const path = write("L.md", template.trimEnd() + "\n\n### 自定义\n\n内容\n\n<!-- issuemd:appendix:auto -->\n");
  const dry = await run(["section", path, "### 自定义", "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(dry.stderr)![1]!;
  expect((await run(["section", path, "### 自定义", "--drop", "--if-unchanged", snapshot])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("<!-- issuemd:appendix:auto -->");
});

test("sync preview JSON keeps error short; the dry-run carries nextCommand", async () => {
  const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const path = write("C.md", canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  const preview = JSON.parse((await run(["sync", path, "--criteria-items", "--json"])).stdout);
  // #212/#233: the bare preview is an ok:true envelope with no error field.
  expect(preview.ok).toBe(true);
  expect(preview.error).toBeUndefined();
  expect(preview.report).toContain("record #2");
  const dry = JSON.parse((await run(["sync", path, "--criteria-items", "--dry-run", "--json"])).stdout);
  expect(dry.nextCommand).toContain(`--if-unchanged ${dry.snapshot}`);
});

test("find counts a damaged close-note frame as skipped", async () => {
  const path = write("L.md", template);
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria-from-body", "--drop-body", "--note", "ZZ"])).code).toBe(0);
  writeFileSync(path, readFileSync(path, "utf8").replace("<!-- issuemd:close-note:end -->", ""));
  const scope = JSON.parse((await run(["find", path, "ZZ", "--json"])).stdout).scope;
  expect(scope.framesSkipped).toBeGreaterThan(0);
  expect(scope.complete).toBe(false);
});
