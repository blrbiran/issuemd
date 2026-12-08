import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { built } from "../tests/built.js";
import { tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-section-size-");
let counter = 0;
async function inspect(raw: Buffer) {
  const file = join(dir, `ledger-${counter++}.md`);
  writeFileSync(file, raw);
  const result = await run(["check", file, "--json"]);
  return JSON.parse(result.stdout).size;
}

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
