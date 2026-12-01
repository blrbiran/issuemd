import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-read-contract-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
function fixture(content: string): string {
  const p = join(dir, `${++n}.md`);
  writeFileSync(p, content);
  return p;
}
// 把 #2 的正文换成 body（保留标题行）
function withBody2(body: string): string {
  return canonical.replace(/(### Issue 2: [^\n]*\n)[\s\S]*?(?=\n### Issue 3:)/, (_m, head) => `${head}\n${body}`);
}

test("#144 开放与归档 --body-only 逐字节相同", async () => {
  const f = fixture(withBody2("**现象**：甲。\n\n**验收判据**\n\n1. A。"));
  const open = (await run(["show", f, "2", "--body-only"])).stdout;
  expect((await run(["close", f, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const closed = (await run(["show", f, "2", "--body-only"])).stdout;
  expect(closed).toBe(open);
  expect(open).toBe("**现象**：甲。\n\n**验收判据**\n\n1. A。\n");
});

test("#108 body.content 开放/归档一致且 content + EOL == --body-only", async () => {
  const f = fixture(withBody2("**现象**：甲。\n\n**验收判据**\n\n1. A。"));
  const openJson = JSON.parse((await run(["show", f, "2", "--json"])).stdout);
  const bodyOnlyOpen = (await run(["show", f, "2", "--body-only"])).stdout;
  expect(bodyOnlyOpen).toBe(openJson.body.content + "\n");
  expect((await run(["close", f, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const closedJson = JSON.parse((await run(["show", f, "2", "--json"])).stdout);
  expect(closedJson.body.content).toBe(openJson.body.content);
  expect((await run(["show", f, "2", "--body-only"])).stdout).toBe(closedJson.body.content + "\n");
  const listed = JSON.parse((await run(["list", f, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  const item = listed.issues.find((x: { id: string }) => x.id === "2");
  expect(item.body.content).toBe(closedJson.body.content);
});

test("#144 空正文 --body-only 为空串、body.content 为 \"\"", async () => {
  const f = fixture(withBody2(""));
  expect((await run(["show", f, "2", "--body-only"])).stdout).toBe("");
  expect(JSON.parse((await run(["show", f, "2", "--json"])).stdout).body.content).toBe("");
});

test("#108 CRLF 台账：--body-only 用 CRLF，body.content 用 LF", async () => {
  const f = fixture(withBody2("**现象**：甲。\n\n**验收判据**\n\n1. A。").replace(/\n/g, "\r\n"));
  const bodyOnly = (await run(["show", f, "2", "--body-only"])).stdout;
  const content = JSON.parse((await run(["show", f, "2", "--json"])).stdout).body.content;
  expect(bodyOnly.endsWith("\r\n")).toBe(true);
  expect(bodyOnly.includes("\r\n")).toBe(true);
  expect(content.includes("\r")).toBe(false);
  // 把 --body-only 的 CRLF 折叠成 LF 后，与 content+LF 相等
  expect(bodyOnly.replace(/\r\n/g, "\n")).toBe(content + "\n");
});