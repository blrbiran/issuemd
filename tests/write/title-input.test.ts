import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-title-input-"));
for (const verb of ["new", "rename"] as const) {
  const args = (file: string, title: string) => [verb, file, verb === "new" ? "--title" : "2", title];
  test.each(["first\nsecond", "first\rsecond", "first\r\nsecond", "\n", "\nfirst", "first\n"])(`${verb} refuses a non-single-line title %j`, async (title) => {
    const file = fixture(canonical);
    const before = readFileSync(file);
    const result = await run(args(file, title));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("must be one line");
    expect(readFileSync(file)).toEqual(before);
  });
  test(`${verb} preserves ordinary title normalization and symbols`, async () => {
    const file = fixture(canonical);
    expect((await run(args(file, "  中文  C# | detail\tand note  "))).code).toBe(0);
    const json = JSON.parse((await run(["list", file, "--json"])).stdout);
    expect(json.issues.some(({ summary }: {summary: string}) => summary === "中文 C# | detail and note")).toBe(true);
  });
}
