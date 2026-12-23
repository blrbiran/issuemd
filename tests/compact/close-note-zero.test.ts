import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs, archiveWrites } from "../kit.js";
import { legacyNotesMoved } from "../legacy-archive.js";
import { serializeCloseNote } from "../zh.js";

const fixture = writerInDirs(tempDir("issuemd-close-note-zero-"));
const source = (base: string, ...ids: string[]) => `${base.trimEnd()}\n\n${ids.map((id) => serializeCloseNote(id, "2026-12-11", 1, [`Proof for ${id}.`]).join("\n")).join("\n\n")}\n`;

test("an id whose every note moved in the old format can still be superseded and reopened", async () => {
  const file = fixture(source(canonical, "1"));
  legacyNotesMoved(file, "1");
  const show = async () => JSON.parse((await run(["show", file, "1", "--json"])).stdout);
  expect(await show()).toMatchObject({ closeNotesComplete: true, closeNotes: [{ key: "1.1", archived: true }] });
  expect((await run(["close", file, "1", "--note", "Later evidence.", "--supersedes", "1.1"])).code).toBe(0);
  expect((await show()).closeNotes.map(({ key, supersedes }: { key: string; supersedes?: string }) => [key, supersedes])).toEqual([["1.1", undefined], ["1.2", "1.1"]]);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  expect((await show()).closeNotesComplete).toBe(true);
});

const secondTable = "## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | Another owner |\n\n";
for (const [name, text] of [
  ["a duplicate table may compete", canonical.replace("## 已关闭", secondTable + "## 已关闭")],
  ["an invalid header hides a competing open row", canonical.replace("| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", "| ID | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | Hidden owner |\n")],
] as const) test.skipIf(!archiveWrites)(`compact --closed-records does not take a closed owner's notes when ${name}`, async () => {
  const before = source(text, "1");
  const file = fixture(before);
  const result = await run(["compact", file, "--closed-records", "--ids", "1", "--dry-run"]);
  expect(result.code, result.stderr).toBe(3);
  expect(readFileSync(file, "utf8")).toBe(before);
});
