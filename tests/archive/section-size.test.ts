import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { built } from "../built.js";
import { tempDir } from "../kit.js";

const dir = tempDir("issuemd-section-size-");
let counter = 0;
async function inspect(raw: Buffer) {
  const file = join(dir, `ledger-${counter++}.md`);
  writeFileSync(file, raw);
  const result = await run(["check", file, "--json"]);
  return JSON.parse(result.stdout).size;
}

// Heading model (2026-12-19): size sections are the main parse's sections.
// Only an unclosed code fence leaves the rest unattributed; a comment or raw
// HTML block hides no heading.
test("an unclosed fence keeps uncertain bytes separate and stdin agrees", async () => {
  const raw = Buffer.from("## A\n# B\n```\n## C\n");
  const size = await inspect(raw);
  expect(size).toMatchObject({rawBytes: 18, preambleBytes: 0, unsectionedBytes: 4, unattributedBytes: 9, sectionsComplete: false,
    sections: [{title: "A", lineStart: 1, lineEnd: 1, bytes: 5}]});
  const result = spawnSync("node", [built("bin/issuemd.js"), "check", "-", "--json"], { input: raw, encoding: "utf8" });
  expect(result.status).toBe(3);
  expect(JSON.parse(result.stdout).size).toEqual(size);
  const preamble = await inspect(Buffer.from("intro\n```\n## hidden\n"));
  expect(preamble).toMatchObject({preambleBytes: 6, unattributedBytes: 14, sections: [], sectionsComplete: false});
  const inSection = await inspect(Buffer.from("## A\nx\n```"));
  expect(inSection).toMatchObject({preambleBytes: 0, unattributedBytes: 10, sections: [], sectionsComplete: false});
  const comment = await inspect(Buffer.from("## A\n# B\n<!--\n## C\n"));
  expect(comment).toMatchObject({unsectionedBytes: 9, unattributedBytes: 0, sectionsComplete: true,
    sections: [{title: "A", lineStart: 1, lineEnd: 1, bytes: 5}, {title: "C", lineStart: 4, lineEnd: 4, bytes: 5}]});
  const closedLiterals = await inspect(Buffer.from("<pre>\n```\n</pre>\n## A\n<!--\n```\n## B\n-->\n## C\n"));
  expect(closedLiterals).toMatchObject({unattributedBytes: 0, sectionsComplete: true,
    sections: [expect.objectContaining({title: "A"}), expect.objectContaining({title: "B"}), expect.objectContaining({title: "C"})]});
  const invalid = Buffer.from([0xff, 0x0a]);
  const invalidStdin = spawnSync("node", [built("bin/issuemd.js"), "check", "-", "--json"], { input: invalid, encoding: "utf8" });
  expect(JSON.parse(invalidStdin.stdout).size).toEqual(await inspect(invalid));
});
