import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-preamble-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
async function issueWithBody(text: string): Promise<string> {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, canonical);
  const body = join(dir, `${seq}-body.md`);
  writeFileSync(body, text);
  expect((await run(["new", path, "--title", `preamble ${seq}`, "--body-file", body])).code).toBe(0);
  return path;
}

test("show --json exposes text before the first label, without the heading", async () => {
  const path = await issueWithBody("preface one\n\nsecond paragraph\n\n**现象**：x\n\n**验收判据**：y\n");
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preambleLines).toEqual(["preface one", "", "second paragraph"]);
  expect(view.preamble).toBe("preface one\n\nsecond paragraph");
});

test("no preamble field when the body opens with a label", async () => {
  const path = await issueWithBody("**现象**：x\n\n**验收判据**：y\n");
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preamble).toBeUndefined();
  expect(view.preambleLines).toBeUndefined();
});

test("list --json --with-body reports the same preamble", async () => {
  const path = await issueWithBody("only preface\n\n**验收判据**：y\n");
  const listed = JSON.parse((await run(["list", path, "--json", "--with-body", "--fields", "all"])).stdout);
  const row = listed.issues.find((issue: { ids: string[] }) => issue.ids.includes("21"));
  expect(row.preamble).toBe("only preface");
});

test("a kept-body archive still exposes its preamble after close", async () => {
  const path = await issueWithBody("archived preface\n\n**验收判据**：y\n");
  expect((await run(["close", path, "21", "--status", "已修", "--keep-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preamble).toBe("archived preface");
});