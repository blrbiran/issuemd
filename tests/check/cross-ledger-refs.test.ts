import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const dir = tempDir("issuemd-cross-ledger-");
let sequence = 0;
function fixture(content: string): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, content);
  return path;
}
function highLedger(): string {
  return fixture(canonical.replace("## 正文", "| 557 | 已修 | P2 | old issue | works |\n\n## 正文"));
}

 test("self-ledger references remain warnings and reserve their ids", async () => {
  const path = highLedger();
  const body = fixture("**现象**：本台账 #558 记录了先前的事项。\n\n**验收判据**：works\n");
  expect((await run(["body", path, "2", "--body-file", body])).code).toBe(0);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "558" }));
  const created = await run(["new", path, "--title", "next issue"]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("559");
  // Round 35 (#171): explicit --id registers the referenced id (with a note).
  const explicit = await run(["new", path, "--id", "558", "--title", "reused reference"]);
  expect(explicit.code).toBe(0);
  expect(explicit.stderr).toContain("registers #558");
});

