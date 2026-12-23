import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";

import { canonical, tempDir, writer, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { legacyCloseForm } from "../kit.js";
import { lostRecordLine } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("issuemd-r42-blank-lines-");
const fixture = writer(dir, (n) => `ledger ${n}.md`, () => canonical);

const maxBlankRun = (text: string) => {
  let run = 0;
  let best = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") { run++; best = Math.max(best, run); } else run = 0;
  }
  return best;
};
const w286 = async (path: string) =>
  JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.filter(({ code }: { code: string }) => code === "W286");
const checkJson = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);

async function applyBlankLines(path: string) {
  const preview = await run(["sync", path, "--blank-lines", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const plan = JSON.parse(preview.stdout);
  return run(["sync", path, "--blank-lines", "--if-unchanged", plan.ifUnchanged]);
}

test.skipIf(!archiveWrites)("two different ids closed in a row leave exactly one blank line between frame groups", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "x", "--note", "one"])).code).toBe(0);
  expect((await run(["close", path, "3", "--status", "已修", "--criteria", "y", "--note", "two"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toMatch(/<!-- issuemd:close-note:end -->\n[ \t]*\n### 关闭判据记录 #2（/);
  expect(maxBlankRun(text)).toBe(1);
  expect(await w286(path)).toEqual([]);
});

test.each(["\n", "\r\n"])("38 blank lines between verified close note frames collapse byte-for-byte (%j)", async eol => {
  const path = fixture();
  expect((await run(["close", path, "1", "--note", "one"])).code).toBe(0);
  expect((await run(["close", path, "5", "--note", "two"])).code).toBe(0);
  const clean = readFileSync(path, "utf8");
  const seam = /<!-- issuemd:close-note:end -->\n\n(?=### 关闭复核记录)/;
  expect(clean).toMatch(seam);
  const dirty = clean.replace(seam, "<!-- issuemd:close-note:end -->" + "\n".repeat(39));
  writeFileSync(path, dirty.replaceAll("\n", eol));
  expect(await w286(path)).toEqual([expect.objectContaining({ code: "W286", lines: 38 })]);
  expect((await checkJson(path)).size.blankRunLines).toBe(38);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
  const preview = await run(["sync", path, "--blank-lines", "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  expect(preview.stderr).toContain("38 → 1");
  expect((await applyBlankLines(path)).code).toBe(0);
  expect(readFileSync(path)).toEqual(Buffer.from(clean.replaceAll("\n", eol)));
  expect((await checkJson(path)).size.blankRunLines).toBe(0);
});

test("close-note-like boundaries with a damaged history do not authorize blank cleanup", async () => {
  const path = fixture();
  for (const [id, note] of [["1", "one"], ["5", "two"]]) expect((await run(["close", path, id!, "--note", note!])).code).toBe(0);
  const text = readFileSync(path, "utf8").replace(/<!-- issuemd:close-note:end -->\n\n(?=### 关闭复核记录)/, "<!-- issuemd:close-note:end -->" + "\n".repeat(39));
  for (const malformed of [text.replace(/(<!-- issuemd:close-note:v1 key=\S+ lines=)1 -->/, "$199 -->"),
    text.replace("## 附录\n", "## 附录\n\n### 关闭复核记录 #1（2026-12-04）\n\n缺帧。\n")]) {
    expect(malformed).not.toBe(text);
    writeFileSync(path, malformed);
    const report = await checkJson(path);
    expect(report.diagnostics.warnings.map((warning: { code: string }) => warning.code)).toContain("W273");
    expect(report.size.blankRunLines).toBe(0);
    expect((await run(["sync", path, "--blank-lines", "--dry-run"])).stdout).toBe("(no changes)\n");
    expect(readFileSync(path, "utf8")).toBe(malformed);
  }
});

test("the seam exception excludes hidden, duplicate, and already-lost note keys", async () => {
  const path = fixture();
  for (const [id, note] of [["1", "one"], ["5", "two"]]) expect((await run(["close", path, id!, "--note", note!])).code).toBe(0);
  const framed = readFileSync(path, "utf8");
  const frame = framed.match(/### 关闭复核记录 #1[^\n]*\n[\s\S]*?<!-- issuemd:close-note:end -->/)?.[0];
  expect(frame).toBeDefined();
  const dirty = framed.replace(/<!-- issuemd:close-note:end -->\n\n(?=### 关闭复核记录)/, "<!-- issuemd:close-note:end -->" + "\n".repeat(39));
  const lost = lostRecordLine("close-note", "1.1", "abcd".repeat(4), "archive.md", "2026-12-04");
  for (const [reason, text] of [
    ["duplicate", dirty + "\n" + frame + "\n"], ["lost", dirty + "\n" + lost + "\n"],
    ["hidden", dirty.replace(/(?=### 关闭复核记录)/, "~~~~~~~md\n").replace(/(<!-- issuemd:close-note:end -->)(?![\s\S]*<!-- issuemd:close-note:end -->)/, "$1\n~~~~~~~")],
  ] as const) {
    writeFileSync(path, text);
    expect((await checkJson(path)).size.blankRunLines, reason).toBe(0);
    expect((await run(["sync", path, "--blank-lines", "--dry-run"])).stdout).toBe("(no changes)\n");
  }
});

test("sync --criteria-items leaves no two-blank run in 附录", async () => {
  const ledger = canonical.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n",
    "| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 6 | 已修 | P2 | flat | 1. 甲；2. 乙 |\n| 7 | 已修 | P2 | flat2 | 1. 丙；2. 丁 |\n");
  const path = fixture(ledger);
  const preview = JSON.parse((await run(["sync", path, "--criteria-items", "--confirm", "--dry-run", "--json"])).stdout);
  expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  expect(maxBlankRun(readFileSync(path, "utf8"))).toBe(1);
  expect(await w286(path)).toEqual([]);
});

test("five blanks between plain prose in 附录 report W286, pass --strict, and collapse", async () => {
  const blanks = ["", " ", "", "\t", ""].join("\n");
  const path = fixture(`${canonical}\nFirst prose line\n${blanks}\nSecond prose line\n`);
  const before = await w286(path);
  expect(before).toEqual([expect.objectContaining({ code: "W286", line: expect.any(Number), lines: 5 })]);
  expect(before[0].message).toContain(`collapse it with: issuemd sync ${ledgerArgument(path)} --blank-lines --dry-run`);
  // Advisory: --strict still exits 0.
  expect((await run(["check", path, "--strict"])).code).toBe(0);
  expect((await checkJson(path)).size.blankRunLines).toBe(5);

  const preview = await run(["sync", path, "--blank-lines", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toMatch(/L\d+–L\d+: 5 → 1/);
  expect(preview.stderr.trimEnd().split("\n").at(-1)).toStartWith("next: ");

  const applied = await applyBlankLines(path);
  expect(applied.code).toBe(0);
  expect(await w286(path)).toEqual([]);
  expect((await checkJson(path)).size.blankRunLines).toBe(0);
});

const legacy = "### #5 支持 IE11（已关闭，正文保留）\n\nold payload\n \n\nold tail\n\n \n\n";
const code = "    first line\n\n \n \tlast line";

test("sync preserves legacy kept-body, indented code, fences, raw HTML and comments byte for byte", async () => {
  const literals = `${legacy}### Literals\n\n${code}\n\n~~~html\n\n\n~~~\n\n<pre>\n\n\n</pre>\n\n<!-- comment\n\n\n-->\n`;
  const text = `${canonical}\nFirst prose line\n\n\n\nSecond prose line\n\n${literals}`;
  const path = fixture(text);
  const before = await checkJson(path);
  expect(before.size.blankRunLines).toBe(3);
  const applied = await applyBlankLines(path);
  expect(applied.code, applied.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(text.replace("First prose line\n\n\n\n", "First prose line\n\n"));
  expect((await checkJson(path)).diagnostics.warnings.filter(({ code }: { code: string }) => code !== "W286")).toEqual(
    before.diagnostics.warnings.filter(({ code }: { code: string }) => code !== "W286").map((warning: { line: number; code: string }) =>
      warning.code === "W250" ? { ...warning, line: warning.line - 2 } : warning),
  );
  expect((await run(["sync", path, "--blank-lines", "--dry-run"])).stdout).toBe("(no changes)\n");
});

test("pruning a neighboring kept body preserves the full markerless legacy payload and indented code", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--keep-body", "--status", "已修", "--criteria", "reviewed"])).code).toBe(0);
  const text = readFileSync(path, "utf8").replace("### #2 侧栏", `${legacy}### #2 侧栏`);
  writeFileSync(path, `${text}\n### Literal code\n\n${code}\n`);
  const preview = await run(["prune", path, "2", "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run(["prune", path, "2", "--confirm", "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code, applied.stderr).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).toContain(`${legacy}### Literal code`);
  expect(after).toContain(`${code}\n`);
});

test.skipIf(!archiveWrites)("compact --close-notes collapses the deletion seam and preserves unrelated blanks", async () => {
  const path = fixture();
  for (const note of ["one", "two", "three"]) expect((await run(["close", path, "1", "--note", note])).code).toBe(0);
  const text = readFileSync(path, "utf8").replaceAll("<!-- issuemd:close-note:end -->\n\n", "<!-- issuemd:close-note:end -->\n\n \n\n");
  writeFileSync(path, text);
  const args = ["compact", path, "--close-notes", "keep-latest=1"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run([...args, "--if-plan", JSON.parse(preview.stdout).plan]);
  expect(applied.code, applied.stderr).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).toMatch(/key=1\.2 sha256=[a-f0-9]+ -->\n\n### 关闭复核记录/);
  expect(after).toContain("<!-- issuemd:close-note:end -->\n\n \n\n### 2026-11-20 复核记录");
});

test.each([code, "    first\n\n \tsecond", "    first\n\n    second"])("expunge preserves a neighboring code block byte for byte: %j", async (code) => {
  const path = fixture();
  expect((await run(["close", path, "5", "--note", "reviewed"])).code).toBe(0);
  const before = readFileSync(path, "utf8").replace("## 附录\n\n", `## 附录\n\n${code}\n\n \n\n`);
  writeFileSync(path, before);
  const args = ["expunge", path, "5", "--to", `${path}.moved.md`];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`${code}\n \n### 2026-11-20 复核记录`);
});

test("reopen then close --keep-body preserves a counted archive and its trailing blanks byte for byte", async () => {
  const path = fixture(canonical.replace("\n### Issue 3:", "\n\n \n\n### Issue 3:"));
  expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  const before = readFileSync(path);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  expect(readFileSync(path)).toEqual(before);
});


test("sync leaves unbounded blanks at an unterminated EOF untouched", async () => {
  const text = `${canonical.trimEnd()}\n\n \n \t`;
  const path = fixture(text);
  expect((await checkJson(path)).size.blankRunLines).toBe(0);
  expect((await run(["sync", path, "--blank-lines", "--dry-run"])).stdout).toBe("(no changes)\n");
  expect(readFileSync(path, "utf8")).toBe(text);
});

test.each([" \tsecond", "    second"])("sync preserves the interior blanks of indented code ending with %j", async (second) => {
  const text = `${canonical}\n### Indentation\n\n    first\n\n\n${second}\n\n  prose\n\n\n  continuation\n`;
  const path = fixture(text);
  expect((await checkJson(path)).size.blankRunLines).toBe(0);
  expect((await run(["sync", path, "--blank-lines", "--dry-run"])).stdout).toBe("(no changes)\n");
  expect(readFileSync(path, "utf8")).toBe(text);
});

test.each(["- item", "* item", "+ item", "> quote", "| row |", "### Heading", "  indented"])(
  "sync skips the entire run beside %j even when its other boundary is prose", async (boundary) => {
    for (const [left, right] of [[boundary, "Plain prose"], ["Plain prose", boundary]]) {
      const text = `${canonical}\n${left}${"\n".repeat(39)}${right}\n`;
      const path = fixture(text);
      expect(await w286(path)).toEqual([]);
      expect((await checkJson(path)).size.blankRunLines).toBe(0);
      expect((await run(["sync", path, "--blank-lines", "--dry-run"])).stdout).toBe("(no changes)\n");
      expect(readFileSync(path, "utf8")).toBe(text);
    }
  },
);
