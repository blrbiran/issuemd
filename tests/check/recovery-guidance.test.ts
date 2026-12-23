import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writer } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

const fixture = writer(tempDir("issuemd-readable-recovery-"));

test.skipIf(!archiveWrites)("expunge of an open issue prints a runnable close command, no literal placeholder", async () => {
  const path = fixture(canonical);
  const result = await run(["expunge", path, "2", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("--status S");
  expect(result.stderr).toContain(`issuemd close ${ledgerArgument(path)} 2 --dry-run`);
});

test("a repeated review conclusion suggests a name accepted by the same append path", async () => {
  const path = fixture(canonical);
  const body = fixture("**结论**：first observation\n");
  const argv = ["body", path, "2", "--append", "--body-file"];
  expect((await run([...argv, body])).code).toBe(0);
  const refused = await run([...argv, body, "--dry-run"]);
  expect(refused.code).toBe(2);
  const match = /rename it to \*\*(结论[^*]+)\*\*/u.exec(refused.stderr);
  expect(match).not.toBeNull();
  const qualified = fixture(`**${match![1]}**：second observation\n`);
  expect((await run([...argv, qualified])).code).toBe(0);
});

test("W261 without a candidate label names the criteria input workflow", async () => {
  const path = fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**根因**：暂无判据。"));
  const result = await run(["check", path, "--json"]);
  const warning = JSON.parse(result.stdout).diagnostics.warnings.find((d: { code: string }) => d.code === "W261");
  expect(warning.message).toContain(`issuemd criteria ${ledgerArgument(path)} 2 --criteria 'TEXT' --dry-run`);
  expect(warning.message).toContain("Markdown list such as '- item'");
  expect(warning.message).not.toContain("--criteria-labels");
  const list = fixture("- first\n- second\n");
  expect((await run(["criteria", path, "2", "--criteria-file", list, "--dry-run"])).code).toBe(0);
});

test("narrow on a closed issue redirects to the criteria verb, which corrects the cell", async () => {
  const path = fixture(canonical);
  const refused = await run(["narrow", path, "1", "--criteria", "replacement", "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain(`issuemd criteria ${ledgerArgument(path)} 1 --criteria-file PATH --dry-run`);
  expect(refused.stderr).toContain("a closed issue keeps one table cell");
  expect((await run(["criteria", path, "1", "--criteria", "replacement", "--dry-run"])).code).toBe(0);
});
