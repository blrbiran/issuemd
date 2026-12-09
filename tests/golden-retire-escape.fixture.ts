// Input for the golden-retire --list name test in tests/golden-tools.test.ts; bun does not run it.
import { describe, test } from "bun:test";
import { run } from "../src/cli.js";

describe("a \"quoted\" group", () => {
  test("shows \"(archived)\"", async () => {
    await run(["show", "x.md", "1"]);
  });
});
