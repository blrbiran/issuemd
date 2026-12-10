import { expect, test } from "bun:test";
import { describeLock } from "../../src/lock.js";

test("the dead-lock hint is one copy-pasteable command with proper quoting", () => {
  const hint = describeLock({ path: "/d/it's.md.lock", kind: "file", pid: 99999, host: "h", ageMs: 120_000, liveness: "dead" }, "/d/it's.md");
  expect(hint).toContain("issuemd unlock '/d/it'\\''s.md' --dry-run");
  expect(hint).toContain("issuemd unlock '/d/it'\\''s.md' --confirm");
  expect(hint).not.toContain("'issuemd unlock");
  expect(hint).not.toContain("'--confirm'");
});
