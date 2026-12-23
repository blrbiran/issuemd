// Round 31: `compact --closed-records` also takes a body `close --keep-body`
// left in 附录, so one command finishes migrating an old ledger.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs, zhStarter } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-kept-body-migration-"), "ledger.md", zhStarter);
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (args: string[]) => {
  const result = await run(args);
  expect(result.code, result.stderr).toBe(0);
  return result;
};
const migrate = async (file: string, ...extra: string[]) => {
  const preview = JSON.parse((await ok(["compact", file, "--closed-records", ...extra, "--dry-run", "--json"])).stdout);
  return JSON.parse((await ok(["compact", file, "--closed-records", ...extra, "--if-plan", preview.plan, "--json"])).stdout);
};
const show = async (file: string, id: string) => {
  const { snapshot: _snapshot, diagnostics: _diagnostics, line: _line, body, closeNotes, ...rest } = JSON.parse((await ok(["show", file, id, "--json"])).stdout);
  return { ...rest, content: body?.content, notes: (closeNotes ?? []).map(({ key, text }: any) => ({ key, text })) };
};
async function kept(...bodies: string[]) {
  const file = fixture();
  for (const [index, text] of bodies.entries()) {
    const body = join(dirname(file), `b${index}.md`);
    writeFileSync(body, text);
    await ok(["new", file, "--title", `第${index + 1}条`, "--body-file", body]);
    await ok(["close", file, `${index + 1}`, "--status", "已修", "--keep-body"]);
  }
  return file;
}
const BODY = "**现象**：数字漂移\n\n更多说明\n\n**验收判据**：\n\n1. 连续三轮\n2. 没有告警\n";

test.skipIf(!archiveWrites)("a kept body becomes a member of the record and reads the same", async () => {
  const file = await kept(BODY, BODY);
  await ok(["close", file, "2", "--note", "复核通过"]);
  expect(read(file)).toContain("更多说明");
  const before = [await show(file, "1"), await show(file, "2")];
  const { migrated, skipped } = await migrate(file);
  expect({ migrated, skipped }).toEqual({ migrated: ["1", "2"], skipped: [] });
  expect(read(file)).not.toContain("更多说明");
  expect([await show(file, "1"), await show(file, "2")].map(({ content }) => content)).toEqual(before.map(({ content }) => content));
  expect((await show(file, "2")).notes).toEqual(before[1]!.notes);
  expect(JSON.parse((await run(["check", file, "--json"])).stdout).diagnostics.errors).toEqual([]);
  expect((await ok(["compact", file, "--closed-records", "--dry-run"])).stdout).toBe("(no changes)\n");
  await ok(["reopen", file, "1"]);
  expect(read(file)).toContain("更多说明");
});

test.skipIf(!archiveWrites)("a kept body that alone holds a reference stays and is named; the others go", async () => {
  const file = await kept(BODY.replace("更多说明", "见 #3"), BODY);
  const { migrated, skipped, leftBodies } = await migrate(file);
  expect({ migrated, skipped }).toEqual({ migrated: ["1", "2"], skipped: [] });
  expect(leftBodies.map(({ id }: any) => id)).toEqual(["1"]);
  expect(leftBodies[0].reason).toContain("#3");
  expect(read(file)).toContain("见 #3");
  // Nothing else to do: the reason is said again, not hidden behind (no changes).
  const again = await ok(["compact", file, "--closed-records", "--ids", "1", "--dry-run"]);
  expect(again.stdout).toBe("(no changes)\n");
  expect(again.stderr).toContain("kept bodies left in 附录: #1 (");
});
