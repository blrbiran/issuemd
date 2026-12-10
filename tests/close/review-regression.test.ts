import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const dir = tempDir("issuemd-review-regression-");

function fixture(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

async function bodyLedger(name: string, text: string): Promise<string> {
  const ledger = fixture(`${name}.md`, canonical);
  const body = fixture(`${name}.body`, text);
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  return ledger;
}

test("sync --fix-hashes handles thousands of safe link ranges without quadratic growth", async () => {
  const links = Array.from({ length: 6000 }, (_, index) => `[x${index}](target-${index})`).join(" ");
  const ledger = await bodyLedger("many-safe-links", `**现象**：${links}\n\n**验收判据**：works\n`);
  const start = performance.now();

  const result = await run(["sync", ledger, "--fix-hashes"]);

  expect(result.code).toBe(0);
  expect(result.stdout).toBe("(no changes)\n");
  expect(performance.now() - start).toBeLessThan(1500);
});
