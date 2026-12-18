import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writer } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

const fixture = writer(tempDir("issuemd-readable-recovery-"));

test.skipIf(!archiveWrites)("expunge asks the user to choose a closed status, not to copy a literal placeholder", async () => {
  const path = fixture(canonical);
  const result = await run(["expunge", path, "2", "--to", `${path}.export.md`, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("--status S");
  expect(result.stderr).toContain("close --help");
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
  const warning = JSON.parse(result.stdout).warnings.find((d: { code: string }) => d.code === "W261");
  expect(warning.message).toContain(`issuemd criteria ${ledgerArgument(path)} 2 --criteria-file PATH --dry-run`);
  expect(warning.message).toContain("Markdown list such as '- item'");
  expect(warning.message).not.toContain("--criteria-labels");
  const list = fixture("- first\n- second\n");
  expect((await run(["criteria", path, "2", "--criteria-file", list, "--dry-run"])).code).toBe(0);
});

test("closed criteria redirections describe the one-line correction input", async () => {
  const path = fixture(canonical);
  const one = fixture("reviewed cell\n");
  for (const verb of ["criteria", "narrow"]) {
    const refused = await run([verb, path, "1", "--criteria", "replacement", "--dry-run"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain(`issuemd close ${ledgerArgument(path)} 1 --criteria-file PATH --dry-run`);
    expect(refused.stderr).toContain("one-line file: close stores one table cell");
    expect(refused.stderr).not.toContain("Markdown list");
  }
  expect((await run(["close", path, "1", "--criteria-file", one, "--dry-run"])).code).toBe(0);
});
