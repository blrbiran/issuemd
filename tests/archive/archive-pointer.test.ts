import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli.js";

import { APPENDIX_AUTO, archivedPointers, ARCHIVED_POINTER, parseLedger } from "../../src/ledger.js";
import { removeArchivedPointer, setArchivedPointer } from "../../src/ledger-edit.js";
import { canonical } from "../kit.js";
import { serializeCloseNote, serializeKeptBodyV3 } from "../zh.js";

// Round 36 T2: the one-line pointers a default close leaves in 附录 (spec §3).
// They form one sorted block at the top of 附录 and never move other bytes.

const linesOf = (text: string) => parseLedger(text).lines;
const set = (lines: string[], id: string, sha16: string) => setArchivedPointer(lines, parseLedger(lines.join("\n") + "\n"), id, sha16);
const remove = (lines: string[], id: string) => removeArchivedPointer(lines, parseLedger(lines.join("\n") + "\n"), id);
const pointer = (id: string, sha16: string) => `<!-- issuemd:archived kind=body key=${id} sha256=${sha16} -->`;
const A = "a".repeat(16);
const B = "b".repeat(16);
const C = "c".repeat(16);
const appendixOf = (lines: string[]) => lines.slice(lines.indexOf("## 附录"));

test("the pointer regex accepts the canonical line only", () => {
  expect(ARCHIVED_POINTER.exec(pointer("191", A))?.slice(1)).toEqual(["body", "191", A]);
  expect(ARCHIVED_POINTER.test(pointer("0", A))).toBe(false);
  expect(ARCHIVED_POINTER.test(pointer("1", "A".repeat(16)))).toBe(false);
  expect(ARCHIVED_POINTER.test(` ${pointer("1", A)}`)).toBe(false);
  expect(pointer("191", A).length).toBeLessThanOrEqual(80);
});

test("insert: the first pointer opens a block at the top of 附录 with one blank line each side", () => {
  const before = linesOf(canonical);
  const after = set(before, "2", A);
  expect(appendixOf(after).slice(0, 5)).toEqual(["## 附录", "", pointer("2", A), "", "### 2026-11-20 复核记录"]);
  expect(after.length).toBe(before.length + 2);
  expect(archivedPointers(parseLedger(after.join("\n") + "\n"))).toEqual([{ kind: "body", id: "2", sha16: A, line: after.indexOf(pointer("2", A)) + 1 }]);
});

test("sort, replace and remove: 2 < 2a < 10, one pointer per id", () => {
  let lines = linesOf(canonical);
  lines = set(lines, "10", A);
  lines = set(lines, "2", B);
  lines = set(lines, "2a", C);
  expect(appendixOf(lines).slice(0, 6)).toEqual(["## 附录", "", pointer("2", B), pointer("2a", C), pointer("10", A), ""]);
  lines = set(lines, "2", A);
  expect(appendixOf(lines).slice(2, 5)).toEqual([pointer("2", A), pointer("2a", C), pointer("10", A)]);
  lines = remove(lines, "2a");
  expect(appendixOf(lines).slice(0, 6)).toEqual(["## 附录", "", pointer("2", A), pointer("10", A), "", "### 2026-11-20 复核记录"]);
  lines = remove(lines, "2");
  lines = remove(lines, "10");
  // Removing every pointer restores the original bytes.
  expect(lines).toEqual(linesOf(canonical));
  // Removing an id without a pointer changes nothing.
  expect(remove(lines, "3")).toEqual(lines);
});

test("with APPENDIX_AUTO, a kept body and a close note, only the pointer block changes", () => {
  const kept = serializeKeptBodyV3("1", "登录页闪烁", ["", "**现象**：闪烁", "", "**验收判据**：不闪"]);
  const note = serializeCloseNote("5", "2026-11-20", 1, ["复核：通过"]);
  const appendix = ["## 附录", APPENDIX_AUTO, "", ...kept, "", ...note];
  const text = canonical.slice(0, canonical.indexOf("## 附录")) + appendix.join("\n") + "\n";
  const before = linesOf(text);
  const after = set(set(before, "3", B), "2", A);
  const at = before.indexOf("## 附录");
  expect(after.slice(0, at + 2)).toEqual(before.slice(0, at + 2));
  expect(after.slice(at + 2, at + 6)).toEqual(["", pointer("2", A), pointer("3", B), ""]);
  expect(after.slice(at + 6)).toEqual(before.slice(at + 3));
  expect(remove(remove(after, "2"), "3")).toEqual(before);
});

test("without 附录, a new 附录 with APPENDIX_AUTO is appended the way --keep-body does", () => {
  const text = canonical.slice(0, canonical.indexOf("## 附录")).replace(/\n+$/, "\n");
  const before = linesOf(text);
  const after = set(before, "3", A);
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after.slice(before.length)).toEqual(["", "## 附录", APPENDIX_AUTO, "", pointer("3", A)]);
});

test("a pointer inside a fence or a comment in 附录 is not a pointer", () => {
  const fenced = canonical.replace("## 附录\n", `## 附录\n\n\`\`\`\n${pointer("2", A)}\n\`\`\`\n\n<!--\n${pointer("3", A)}\n-->\n`);
  const before = linesOf(fenced);
  expect(archivedPointers(parseLedger(fenced))).toEqual([]);
  const after = set(before, "2", B);
  expect(archivedPointers(parseLedger(after.join("\n") + "\n")).map(({ id, sha16 }) => [id, sha16])).toEqual([["2", B]]);
  // The fenced example is still there, untouched.
  expect(after.filter((line) => line === pointer("2", A))).toHaveLength(1);
  expect(remove(after, "2")).toEqual(before);
});

test("a stale pointer away from the block is replaced, not duplicated", () => {
  const stale = canonical + `\n${pointer("2", C)}\n`;
  const after = set(linesOf(stale), "2", A);
  const found = archivedPointers(parseLedger(after.join("\n") + "\n"));
  expect(found.map(({ id, sha16 }) => [id, sha16])).toEqual([["2", A]]);
  expect(appendixOf(after).slice(0, 4)).toEqual(["## 附录", "", pointer("2", A), ""]);
});

test("removing a pointer that is not there is a no-op even with odd spacing", () => {
  const tight = linesOf(canonical.replace("## 附录\n\n", "## 附录\n"));
  expect(remove(tight, "2")).toEqual(tight);
  const loose = linesOf(canonical.replace("## 附录\n\n", "## 附录\n\n\n\n"));
  expect(remove(loose, "2")).toEqual(loose);
});

test("bad ids or sha prefixes are refused", () => {
  const lines = linesOf(canonical);
  expect(() => set(lines, "02", A)).toThrow();
  expect(() => set(lines, "2", "abc")).toThrow();
});

// Since T7, check reads the archive file: these pointers lead nowhere (there
// is no archive file, and #2 is open), so W278 (the open id) and W294 are the only new diagnostics.
test("pointers without their archive add only W278 and W294", async () => {
  const dir = mkdtempSync(join(tmpdir(), "issuemd-archive-pointer-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const plain = join(dir, "plain.md");
  const pointed = join(dir, "pointed.md");
  writeFileSync(plain, canonical);
  writeFileSync(pointed, set(set(linesOf(canonical), "2", A), "10", B).join("\n") + "\n");
  const report = async (path: string) => {
    const { code, stdout } = await run(["check", path, "--json"]);
    const json = JSON.parse(stdout);
    return { code, errors: json.diagnostics.errors, warnings: json.diagnostics.warnings.map(({ code: c }: { code: string }) => c) };
  };
  const withPointers = await report(pointed);
  expect({ ...withPointers, warnings: withPointers.warnings.filter((c: string) => c !== "W294" && c !== "W278") }).toEqual(await report(plain));
  expect(withPointers.warnings.filter((c: string) => c === "W294" || c === "W278")).toEqual(["W278", "W294"]);
});
