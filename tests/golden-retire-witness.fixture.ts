// Input for the golden-retire witness test in tests/golden-tools.test.ts; bun does not run it.
import { test } from "bun:test";
import { run } from "../src/cli.js";

test("a closes", async () => {
  await run(["close", "x.md", "1"]);
});

test("b closes", async () => {
  await run(["close", "x.md", "1"]);
});
