import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #190: TEMPLATE.md ended without a newline, so a ledger copied from it was
// never POSIX text. Writes preserve the source tail byte-for-byte, so the fix
// belongs in the template, not the write path.

const dir = mkdtempSync(join(tmpdir(), "issuemd-template-newline-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const file = (text: string) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

test("TEMPLATE.md ends with exactly one newline", () => {
  expect(template.endsWith("\n")).toBe(true);
  expect(template.endsWith("\n\n")).toBe(false);
});

test("a ledger copied from TEMPLATE keeps the newline after new/body/close", async () => {
  const body = join(dir, "body.md");
  writeFileSync(body, "**现象**：x\n\n**验收判据**：y\n");
  const path = file(template);
  expect((await run(["new", path, "--title", "甲", "--body-file", body])).code).toBe(0);
  expect(readFileSync(path, "utf8").endsWith("\n")).toBe(true);
  expect((await run(["body", path, "1", "--append", "--body-file", file("note\n")])).code).toBe(0);
  expect(readFileSync(path, "utf8").endsWith("\n")).toBe(true);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "ok", "--drop-body"])).code).toBe(0);
  expect(readFileSync(path, "utf8").endsWith("\n")).toBe(true);
});

test("an existing ledger without a final newline keeps that byte", async () => {
  const path = file(template.replace(/\n$/, ""));
  expect((await run(["new", path, "--title", "甲"])).code).toBe(0);
  expect(readFileSync(path, "utf8").endsWith("\n")).toBe(false);
});