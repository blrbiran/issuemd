// A 附录 a write creates keeps its auto marker right under the heading, and
// every later block goes below it (one rule: appendixTopAnchor). A block put
// above the marker left the marker as text that belongs to no block (W284).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { tempDir, writerInDirs } from "../kit.js";

const clean = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const noAppendix = clean.slice(0, clean.indexOf("## 附录")).replace(/\n+$/u, "\n");
const fixture = writerInDirs(tempDir("issuemd-anchor-"), "x.md", noAppendix);

for (const flags of [["--keep-body"], ["--status", "已修", "--note", "复核"]]) {
  test(`closes that create 附录 leave no stray auto marker (${flags.join(" ")}, legacy form)`, async () => {
    const file = fixture();
    process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
    try {
      for (const id of ["2", "3", "4"]) {
        const r = await run(["close", file, id, ...flags, "--json"]);
        expect(r.code).toBe(0);
        expect(JSON.parse(r.stdout).warnings.map((w: { code: string }) => w.code)).not.toContain("W284");
      }
    } finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
    const text = readFileSync(file, "utf8");
    expect(text).toContain("## 附录\n<!-- issuemd:appendix:auto -->\n");
    const check = JSON.parse((await run(["check", file, "--json"])).stdout);
    expect(check.warnings.filter((w: { code: string }) => w.code === "W284")).toEqual([]);
  });
}
