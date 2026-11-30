import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { built } from "../tests/built.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-section-size-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let counter = 0;
async function inspect(raw: Buffer) {
  const file = join(dir, `ledger-${counter++}.md`);
  writeFileSync(file, raw);
  const result = await run(["check", file, "--json"]);
  return JSON.parse(result.stdout).size;
}

test("section distribution counts original bytes and preserves old decoded bytes", async () => {
  const first = await inspect(Buffer.from("﻿## 中文\r\n"));
  expect(first).toMatchObject({rawBytes: 14, preambleBytes: 3, unsectionedBytes: 0, unattributedBytes: 0, sectionsComplete: true,
    sections: [{title: "中文", lineStart: 1, lineEnd: 1, bytes: 11}]});
  const invalid = await inspect(Buffer.from([0xff, 0x0a]));
  expect(invalid).toMatchObject({rawBytes: 2, bytes: 4, preambleBytes: 2, unsectionedBytes: 0, unattributedBytes: 0, sections: []});
  expect(await inspect(Buffer.alloc(0))).toMatchObject({rawBytes: 0, preambleBytes: 0, sections: [], sectionsComplete: true});
});

test("section offsets honor repeated headings and later H1", async () => {
  const result = await inspect(Buffer.from("intro\r\n## A\r\nx\r\n## A\r\ny\r\n# end\r\nz"));
  expect(result.preambleBytes).toBe(7);
  expect(result.sections).toEqual([
    {title: "A", lineStart: 2, lineEnd: 3, bytes: 9},
    {title: "A", lineStart: 4, lineEnd: 5, bytes: 9},
  ]);
  expect(result.unsectionedBytes).toBe(8);
  expect(result.rawBytes).toBe(33);
});

test("section scanner excludes literal headings and recovers after nested markers", async () => {
  const source = ["# intro", "```", "<pre>", "## hidden fence", "```", "<pre>", "```", "</pre>", "## A", "<!--", "```", "## hidden comment", "-->", "<x-demo>", "## hidden html", "", "- item", "  ```", "  ## hidden nested", "## B", "正文 <!--", "## C", ""].join("\n");
  const size = await inspect(Buffer.from(source));
  expect(size.sections.map((section: {title: string}) => section.title)).toEqual(["A", "B", "C"]);
  expect(size.sectionsComplete).toBe(true);
  expect(size.preambleBytes + size.unsectionedBytes + size.unattributedBytes + size.sections.reduce((n: number, section: {bytes: number}) => n + section.bytes, 0)).toBe(size.rawBytes);
});

test("unclosed next section does not extend the preceding section's line range", async () => {
  const size = await inspect(Buffer.from("## A\n## B\n```\nx\n"));
  expect(size.sectionsComplete).toBe(false);
  expect(size.sections).toEqual([{title: "A", lineStart: 1, lineEnd: 1, bytes: 5}]);
  expect(size.unattributedBytes).toBe(11);
});

test("inline custom HTML does not swallow the next visible section", async () => {
  const size = await inspect(Buffer.from("## A\n<x-demo>inline</x-demo>\n## B\n"));
  expect(size.sections).toEqual([
    {title: "A", lineStart: 1, lineEnd: 2, bytes: 29},
    {title: "B", lineStart: 3, lineEnd: 3, bytes: 5},
  ]);
  expect(size.sectionsComplete).toBe(true);
});

test("unclosed blocks keep uncertain bytes separate and stdin agrees", async () => {
  const raw = Buffer.from("## A\n# B\n<!--\n## C\n");
  const size = await inspect(raw);
  expect(size).toMatchObject({rawBytes: 19, preambleBytes: 0, unsectionedBytes: 4, unattributedBytes: 10, sectionsComplete: false,
    sections: [{title: "A", lineStart: 1, lineEnd: 1, bytes: 5}]});
  const result = spawnSync("node", [built("bin/issuemd.js"), "check", "-", "--json"], { input: raw, encoding: "utf8" });
  expect(result.status).toBe(3);
  expect(JSON.parse(result.stdout).size).toEqual(size);
  const preamble = await inspect(Buffer.from("intro\n<!--\n## hidden\n"));
  expect(preamble).toMatchObject({preambleBytes: 6, unattributedBytes: 15, sections: [], sectionsComplete: false});
  const inSection = await inspect(Buffer.from("## A\nx\n<!--"));
  expect(inSection).toMatchObject({preambleBytes: 0, unattributedBytes: 11, sections: [], sectionsComplete: false});
  const invalid = Buffer.from([0xff, 0x0a]);
  const invalidStdin = spawnSync("node", [built("bin/issuemd.js"), "check", "-", "--json"], { input: invalid, encoding: "utf8" });
  expect(JSON.parse(invalidStdin.stdout).size).toEqual(await inspect(invalid));
});
