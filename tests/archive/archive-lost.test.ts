import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { tempDir, archiveWrites, pinnedDate, printedToken } from "../kit.js";
import { legacyNotesMoved } from "../legacy-archive.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 41 B3/E3: `sync FILE --archive-lost` turns every pointer into a
// missing <stem>.archive.md into a visible lost-record line, so archive
// writes work again and W278 stops reporting what is gone for good.

const root = tempDir("issuemd-r41-lost-");
// Round 74 (spec §6): the date the lost-record lines carry is pinned, so a
// golden harvest on any day records the same cases.
pinnedDate("2026-12-08");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;
const rounds = [1, 2, 3].map((n) => `**复测记录（2026-11-0${n}）**${stamp(n)}\n第${n}轮\n`).join("\n");
const LOST = "> 外移内容已丢失：";

async function must(args: string[]) {
  const result = await run(args);
  if (result.code !== 0) throw new Error(`${args.join(" ")} → ${result.code}\n${result.stderr}${result.stdout}`);
  return result;
}
async function applied(args: string[]) {
  const preview = await must([...args, "--dry-run"]);
  const snapshot = printedToken(preview.stderr);
  return must([...args, "--if-unchanged", snapshot]);
}

let dirs = 0;
/**
 * ① #1 default close (body pointer) ② #2 evidence pointer in its open body
 * ③ #3 criteria moved to the archive ④ #4 close notes moved (4.1 out, 4.2
 * stays) ⑤ a custom section moved ⑥ #6 closed --keep-body with an evidence
 * marker in its frozen payload. #5 and #7 stay open with bodies.
 */
async function fixture(): Promise<{ dir: string; path: string; archive: string }> {
  const dir = join(root, `d${++dirs}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  writeFileSync(path, template);
  for (let id = 1; id <= 7; id++) {
    const body = join(dir, `b${id}.md`);
    writeFileSync(body, `正文 ${id} 的描述\n\n**验收判据**\n1. 甲${id}\n2. 乙${id}\n\n${rounds}`);
    await must(["new", path, "--title", `t${id}`, "--body-file", body]);
  }
  await must(["close", path, "1", "--status", "已修"]);
  await applied(["body", path, "2", "--to-archive", "--keep-latest", "1"]);
  await must(["close", path, "3", "--status", "已修", "--drop-body"]);
  await applied(["close", path, "3", "--criteria-to-archive"]);
  await must(["close", path, "4", "--status", "已修", "--drop-body", "--note", "n1"]);
  await must(["close", path, "4", "--note", "n2"]);
  legacyNotesMoved(path, "4", 1);
  writeFileSync(path, readFileSync(path, "utf8").trimEnd() + "\n\n## 自定义\n\n很多内容\n更多内容\n");
  await applied(["section", path, "自定义", "--to-archive"]);
  await applied(["body", path, "6", "--to-archive", "--keep-latest", "1"]);
  await must(["close", path, "6", "--status", "已修", "--keep-body"]);
  return { dir, path, archive: join(dir, "ledger.archive.md") };
}

async function lostFixture() {
  const made = await fixture();
  unlinkSync(made.archive);
  return made;
}

const keptReason = (path: string) =>
  `inside kept body #6 (reopen it first: issuemd reopen ${ledgerArgument(path)} 6, rerun --archive-lost, then close 6 --keep-body again if you still want it kept)`;
const markerLine = (text: string) => text.startsWith("<!-- issuemd:archived ");
const keptBodyLines = (lines: string[]) => {
  const start = lines.findIndex((line) => line.startsWith("### #6 t6"));
  const end = lines.findIndex((line, index) => index > start && line === "<!-- issuemd:kept-body:end -->");
  return { start, end };
};

test("archive-lost records every stacked evidence marker", async () => {
  const dir = join(root, `stack-${++dirs}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  const source = join(dir, "body.txt");
  writeFileSync(path, template);
  writeFileSync(source, "**验收判据**：保存证据。\n\n证据正文。\n");
  await must(["new", path, "--title", "Stacked recovery", "--body-file", source]);
  writeFileSync(path, readFileSync(path, "utf8").replace("证据正文。", [
    "**外移记录**：两帧内容。",
    "<!-- issuemd:archived kind=evidence key=1 sha256=1111111111111111 -->",
    "<!-- issuemd:archived kind=evidence key=1 sha256=2222222222222222 -->",
  ].join("\n")));
  const args = ["sync", path, "--archive-lost"];
  const preview = JSON.parse((await must([...args, "--dry-run", "--json"])).stdout);
  expect(preview.lost.map(({ sha256 }: { sha256: string }) => sha256)).toEqual(["1111111111111111", "2222222222222222"]);
  await applied(args);
  const saved = readFileSync(path, "utf8");
  expect(saved.match(/^> 外移内容已丢失：kind=evidence /gm)).toHaveLength(2);
  expect(saved).not.toContain("**外移记录**");
});

test.skipIf(!archiveWrites)("dry-run lists every pointer as lost, the kept-body marker as left, and says it is irreversible", async () => {
  const { path } = await lostFixture();
  const before = readFileSync(path, "utf8");
  const preview = await run(["sync", path, "--archive-lost", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
  const lostLines = preview.stderr.split("\n").filter((line) => line.endsWith("→ recorded as lost"));
  expect(lostLines).toHaveLength(5);
  expect(lostLines).toContainEqual(expect.stringMatching(/^#1 body 1 sha256=[0-9a-f]{16} → recorded as lost$/));
  expect(lostLines).toContainEqual(expect.stringMatching(/^#2 evidence 2 sha256=[0-9a-f]{16} → recorded as lost$/));
  expect(lostLines).toContainEqual(expect.stringMatching(/^#3 criteria 3 sha256=[0-9a-f]{16} → recorded as lost$/));
  expect(lostLines).toContainEqual(expect.stringMatching(/^#4 close-note 4\.1 sha256=[0-9a-f]{16} → recorded as lost$/));
  expect(lostLines).toContainEqual(expect.stringMatching(/^section s-[0-9a-f]{12} sha256=[0-9a-f]{16} → recorded as lost$/));
  expect(preview.stderr).toContain(`left: ${keptReason(path)}: L`);
  expect(preview.stderr).toContain("note: irreversible — if ledger.archive.md is found later, put it back with git instead of reusing it; its frames would be orphans (W279)");
  expect(preview.stderr).toContain("preview: ");
  const next = /^next: (.*)$/m.exec(preview.stderr)![1]!;
  expect(next).toContain("--archive-lost --if-unchanged ");
  expect(preview.stdout).toContain(`+${LOST}kind=body key=1 sha256=`);
  expect(preview.stdout).toContain("（全文已丢失）");

  const json = JSON.parse((await run(["sync", path, "--archive-lost", "--dry-run", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.lost).toHaveLength(5);
  expect(json.lost).toContainEqual(expect.objectContaining({ id: "4", kind: "close-note", key: "4.1", sha256: expect.stringMatching(/^[0-9a-f]{16}$/) }));
  expect(json.lost.find((entry: { kind: string }) => entry.kind === "section").id).toBeUndefined();
  expect(json.left).toEqual([expect.objectContaining({ reason: keptReason(path) })]);
});

test.skipIf(!archiveWrites)("applied: no missing-archive W278 but the kept body's, no new codes, idempotent, other bytes unchanged", async () => {
  const { path } = await lostFixture();
  const before = readFileSync(path, "utf8").split("\n");
  const beforeCodes = new Set(JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.map(({ code }: { code: string }) => code));
  await applied(["sync", path, "--archive-lost"]);
  const after = readFileSync(path, "utf8").split("\n");
  const today = "2026-12-08";
  const lostLines = after.filter((line) => line.startsWith(LOST));
  expect(lostLines).toHaveLength(5);
  for (const line of lostLines) {
    expect(line).toMatch(new RegExp(`^> 外移内容已丢失：kind=\\S+ key=\\S+ sha256=[0-9a-f]{16}（ledger\\.archive\\.md 缺失，${today} 由 issuemd sync --archive-lost 记录）$`));
  }
  expect(after.find((line) => line.startsWith("| 3 |"))).toContain("2 条判据（全文已丢失）");

  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  const kept = keptBodyLines(after);
  const w278 = check.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W278");
  expect(w278).toHaveLength(1);
  expect(w278[0].line).toBeGreaterThan(kept.start + 1);
  expect(w278[0].line).toBeLessThan(kept.end + 1);
  for (const { code } of check.diagnostics.warnings) expect(beforeCodes.has(code)).toBe(true);
  expect(check.diagnostics.warnings.some(({ code }: { code: string }) => code === "W284")).toBe(false);
  expect(check.diagnostics.errors).toEqual([]);

  const again = await run(["sync", path, "--archive-lost", "--dry-run"]);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  expect(again.stderr).toContain(`left: ${keptReason(path)}: L`);
  expect(again.stderr.trimEnd().split("\n").at(-1)).toBe(`next: issuemd reopen ${ledgerArgument(path)} 6`);

  // Everything but the rewritten lines is byte-identical.
  const outsideKept = (lines: string[]) => {
    const { start, end } = keptBodyLines(lines);
    return lines.filter((line, index) => (index >= start && index <= end) ||
      !(markerLine(line) || line.startsWith("**外移记录") || line.startsWith(LOST) || line.startsWith("| 3 |")));
  };
  expect(outsideKept(after)).toEqual(outsideKept(before));
});

test.skipIf(!archiveWrites)("after the loss: archive writes create a new archive, note keys do not reuse a lost key, reopen gets a skeleton", async () => {
  const { dir, path, archive } = await lostFixture();
  await applied(["sync", path, "--archive-lost"]);
  // The kept body still relies on the missing archive: reopen it, record its marker too.
  expect((await run(["close", path, "5", "--status", "已修"])).code).toBe(3);
  await must(["reopen", path, "6"]);
  await applied(["sync", path, "--archive-lost"]);
  const closed = await run(["close", path, "5", "--status", "已修"]);
  expect(closed.code).toBe(0);
  expect(existsSync(archive)).toBe(true);
  expect(closed.stderr).toContain("note: created ledger.archive.md");

  // #4: drop the in-ledger 4.2 frame by hand, so the lost 4.1 is the newest key.
  const text = readFileSync(path, "utf8");
  const frame = /\n### 关闭复核记录 #4（\d{4}-\d{2}-\d{2}）\n<!-- issuemd:close-note:v1 key=4\.2 lines=1 -->\n~~~\nn2\n~~~\n<!-- issuemd:close-note:end -->\n/.exec(text)!;
  writeFileSync(path, text.replace(frame[0], "\n"));
  await must(["close", path, "4", "--note", "x"]);
  const keys = [...readFileSync(path, "utf8").matchAll(/close-note:v1 key=(4\.\d+)/g)].map((match) => match[1]);
  expect(keys).toEqual(["4.2"]);

  for (const skeleton of [false, true]) {
    const copy = join(dir, `reopen-${skeleton}.md`);
    copyFileSync(path, copy);
    const reopened = await run(["reopen", copy, "1", ...(skeleton ? ["--skeleton"] : [])]);
    expect(reopened.code).toBe(0);
    const shown = JSON.parse((await run(["show", copy, "1", "--json"])).stdout);
    expect(shown.table).toBe("open");
    expect(shown.body.text).toContain("### Issue 1: t1");
  }
  expect((await run(["show", path, "1"])).stderr).toMatch(/^note: L\d+ > 外移内容已丢失：kind=body key=1 /m);
  const refused = await run(["reopen", path, "3"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("--criteria");
  const shown = JSON.parse((await run(["show", path, "3", "--json"])).stdout);
  expect(shown.criteriaLost).toBe(true);
  expect(shown.criteriaItems).toEqual([]);
  const move = await run(["close", path, "3", "--criteria-to-archive", "--dry-run"]);
  expect(move.code).toBe(2);
  expect(move.stderr).toContain("--criteria");
});

test.skipIf(!archiveWrites)("refusals: archive present exit 3, a sibling copy exit 2, no pointers no changes", async () => {
  const { dir, path, archive } = await fixture();
  const present = await run(["sync", path, "--archive-lost", "--dry-run"]);
  expect(present.code).toBe(3);
  expect(present.stderr).toContain("ledger.archive.md");

  copyFileSync(archive, join(dir, "old.archive.md"));
  unlinkSync(archive);
  const sibling = await run(["sync", path, "--archive-lost", "--dry-run"]);
  expect(sibling.code).toBe(2);
  expect(sibling.stderr).toContain("'old.archive.md' beside it holds every frame");
  // Its header names ledger.md, not old.md: still block loss, but don't
  // offer that specific file as an eligible adoption source.
  expect(sibling.stderr).not.toContain("preview recovery:");
  expect(sibling.stderr).not.toContain("edit its first two lines");

  const bare = join(root, "bare.md");
  writeFileSync(bare, template);
  const none = await run(["sync", bare, "--archive-lost", "--dry-run"]);
  expect(none.code).toBe(0);
  expect(none.stdout).toBe("(no changes)\n");
  const apply = await run(["sync", path, "--archive-lost"]);
  expect(apply.code).toBe(2);
});

test.skipIf(!archiveWrites)("W278 and compaction.blocked name the --archive-lost exit", async () => {
  const { path } = await lostFixture();
  const text = (await run(["check", path])).stdout;
  expect(text).toContain(`issuemd sync ${ledgerArgument(path)} --archive-lost --dry-run`);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W278").every(({ message }: { message: string }) =>
    message.includes(`issuemd sync ${ledgerArgument(path)} --archive-lost --dry-run`))).toBe(true);
  expect(json.compaction.blocked).toContain(`issuemd sync ${ledgerArgument(path)} --archive-lost --dry-run`);
  expect(json.compaction.blocked).toContain("6 frame(s)");
});

test.skipIf(!archiveWrites)("a damaged archive header is blocked but not 'missing': the size line does not offer --archive-lost", async () => {
  const { path, archive } = await fixture();
  writeFileSync(archive, "garbage\n");
  const filler = Array.from({ length: 140 * 16 }, (_, i) => `x line ${i} ${"x".repeat(50)}`).join("\n");
  writeFileSync(path, readFileSync(path, "utf8").replace("正文 5 的描述", `正文 5 的描述\n${filler}`));
  const size = (await run(["check", path])).stdout.split("\n").find((line) => line.startsWith("size:"))!;
  expect(size).toContain("archive writes are blocked");
  expect(size).not.toContain("--archive-lost");
});

test.skipIf(!archiveWrites)("kept-body leftovers: check advises reopen, not --archive-lost; following it clears W278 (J1)", async () => {
  const { path } = await lostFixture();
  await applied(["sync", path, "--archive-lost"]);
  const text = (await run(["check", path])).stdout;
  const w278 = text.split("\n").find((line) => line.includes("which is missing"))!;
  expect(w278).toContain(`issuemd reopen ${ledgerArgument(path)} 6`);
  expect(w278).not.toContain("--archive-lost");
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.compaction.blocked).toContain(`issuemd reopen ${ledgerArgument(path)} 6`);
  expect(json.compaction.blocked).not.toContain("--archive-lost");
  const dry = JSON.parse((await run(["sync", path, "--archive-lost", "--dry-run", "--json"])).stdout);
  expect(dry.noChanges).toBe(true);
  expect(dry.nextCommand).toBe(`issuemd reopen ${ledgerArgument(path)} 6`);

  await must(["reopen", path, "6"]);
  await applied(["sync", path, "--archive-lost"]);
  await must(["close", path, "6", "--status", "已修", "--keep-body"]);
  const after = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(after.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W278")).toEqual([]);
  expect(after.compaction.blocked).toBeUndefined();
});

test.skipIf(!archiveWrites)("v2 expunge preserves the row and recorded loss when original evidence is unavailable", async () => {
  const { dir, path } = await lostFixture();
  await applied(["sync", path, "--archive-lost"]);
  const target = join(dir, "expunged.md");
  const before = readFileSync(path, "utf8");
  for (const id of ["4", "1"]) {
    const preview = await run(["expunge", path, id, "--to", target, "--dry-run"]);
    expect(preview.code).toBe(3);
    expect(preview.stderr).toContain("archive loss");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(existsSync(target)).toBe(false);
  }
});
