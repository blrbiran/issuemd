import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writer } from "../kit.js";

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
  expect(warning.message).toContain("issuemd criteria FILE 2 --criteria-file -");
  expect(warning.message).not.toContain("--criteria-labels");
});
