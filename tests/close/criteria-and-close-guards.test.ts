import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { parseArchive } from "../../src/archive-file.js";
import { printedToken, canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCriteriaMoved } from "../legacy-archive.js";

// Round 37 final whole-branch review: fixes for the items it raised.

const root = tempDir("issuemd-round37-final-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = printedToken;
const checkJson = async (path: string, ...args: string[]) => JSON.parse((await run(["check", path, "--json", ...args])).stdout) as
  { diagnostics: { errors: { code: string; message: string }[]; warnings: { code: string; message: string; line?: number }[] } };

const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const withRounds = (rounds: string[], text = canonical) => text.replace(CRITERIA2, `${CRITERIA2}\n${rounds.join("\n")}\n`);

async function applied(args: string[]) {
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const result = await run([...args, "--if-unchanged", snapshot(preview.stderr)]);
  expect(result.code).toBe(0);
  return { preview, result };
}

/** #2 with one moved evidence run; returns the ledger, the marker and its label line. */
async function movedLedger() {
  const f = fresh(withRounds([
    "**第一轮复核（2026-11-01）**：仍可复现。",
    "",
    "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  ]));
  await applied(["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  const text = read(f.path);
  const lines = text.split("\n");
  const marker = lines.find((line) => line.startsWith("<!-- issuemd:archived kind=evidence key=2 "))!;
  const label = lines[lines.indexOf(marker) - 1]!;
  return { ...f, text, marker, label };
}

// ---- item 1: identical runs ------------------------------------------------

test.skipIf(!archiveWrites)("item 1: two identical runs of one id move once; the later copy is kept and named", async () => {
  const f = fresh(withRounds([
    "**第一轮复核（2026-11-01）**：同上。",
    "",
    "**结论**：仍然成立。",
    "",
    "**第一轮复核（2026-11-01）**：同上。",
    "",
    "**结论二**：补一句。",
    "",
    "**第二轮复核（2026-11-10）**：最新一轮。",
  ]));
  const { preview } = await applied(["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  expect(preview.stderr).toContain("identical to another run moved in this write");
  const after = read(f.path);
  const markers = after.split("\n").filter((line) => line.startsWith("<!-- issuemd:archived kind=evidence key=2 "));
  expect(markers.length).toBe(1);
  expect(after.split("\n").filter((line) => line === "**第一轮复核（2026-11-01）**：同上。").length).toBe(1);
  const strict = await run(["check", f.path, "--strict"]);
  expect(strict.stdout + strict.stderr).not.toContain("W278");
  expect(strict.code).toBe(0);
  expect(parseArchive(Buffer.from(read(f.archive))).frames.filter((frame) => frame.kind === "evidence").length).toBe(1);
});

test.skipIf(!archiveWrites)("item 1: a run identical to one moved earlier stays in place", async () => {
  const f = fresh(withRounds([
    "**第一轮复核（2026-11-01）**：同上。",
    "",
    "**结论**：仍然成立。",
    "",
    "**第二轮复核（2026-11-10）**：最新一轮。",
  ]));
  await applied(["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  // The same text comes back by hand, and the next write would move it again.
  const again = read(f.path).replace("**结论**：仍然成立。", "**结论**：仍然成立。\n\n**第一轮复核（2026-11-01）**：同上。");
  writeFileSync(f.path, again);
  const { preview } = await applied(["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  expect(preview.stderr).toMatch(/identical to/);
  expect(read(f.path)).toBe(again);
  expect((await run(["check", f.path, "--strict"])).code).toBe(0);
});

// ---- item 2: a marker without its **外移记录** line -------------------------

test.skipIf(!archiveWrites)("item 2: body --body-file that keeps the marker but drops its label line exits 2", async () => {
  const f = await movedLedger();
  const body = join(f.dir, "body.md");
  writeFileSync(body, `**现象**：改写过。\n\n${CRITERIA2}\n${f.marker}\n`);
  for (const mode of [["--dry-run"], []]) {
    const result = await run(["body", f.path, "2", "--body-file", body, ...mode]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("#2 evidence");
    expect(result.stderr).toContain("--from-archive");
    expect(read(f.path)).toBe(f.text);
  }
  // Allowing the drop does not allow a marker without its label (W278, refused since Q2′).
  const allowed = await run(["body", f.path, "2", "--body-file", body, "--allow-archived-drop"]);
  expect(allowed.code).toBe(3);
  expect(allowed.stderr).toContain("W278");
  expect(read(f.path)).toBe(f.text);
});

test.skipIf(!archiveWrites)("item 2: check reports W278 for an evidence marker whose label line is gone", async () => {
  const f = await movedLedger();
  const broken = f.text.replace(`${f.label}\n`, "");
  writeFileSync(f.path, broken);
  const report = await checkJson(f.path);
  const w278 = report.diagnostics.warnings.filter((warning) => warning.code === "W278");
  expect(w278.length).toBe(1);
  expect(w278[0]!.line).toBe(broken.split("\n").indexOf(f.marker) + 1);
  expect(w278[0]!.message).toContain("**外移记录**");
  expect(w278[0]!.message).toMatch(/label line back/);
  // A ledger already in that state still takes unrelated writes.
  const added = await run(["new", f.path, "--title", "新问题"]);
  expect(added.code).toBe(0);
  // Putting the label back clears the warning.
  writeFileSync(f.path, read(f.path).replace(`${f.marker}\n`, `${f.label}\n${f.marker}\n`));
  expect((await checkJson(f.path)).diagnostics.warnings.some((warning) => warning.code === "W278")).toBe(false);
});

test.skipIf(!archiveWrites)("item 2: a section marker without its label line is W278 and its loss is refused", async () => {
  const text = canonical.replace("## 附录\n", "## 复核记录\n\n第一段。\n\n第二段。\n\n## 附录\n");
  const f = fresh(text);
  await applied(["section", f.path, "复核记录", "--to-archive"]);
  const moved = read(f.path);
  const lines = moved.split("\n");
  const marker = lines.find((line) => line.startsWith("<!-- issuemd:archived kind=section "))!;
  const label = lines[lines.indexOf(marker) - 1]!;
  expect(label.startsWith("**外移记录**")).toBe(true);
  // A write that drops the label line is refused like any other marker loss.
  const { __commitWithArchiveForTest } = await import("../commit-seam.js");
  const { result } = await __commitWithArchiveForTest(f.path, (_ledger, current) => ({
    candidate: current.filter((line) => line !== label), frames: [],
  }), false);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("section");
  expect(read(f.path)).toBe(moved);
  // By hand: check names it.
  writeFileSync(f.path, moved.replace(`${label}\n`, ""));
  const w278 = (await checkJson(f.path)).diagnostics.warnings.filter((warning) => warning.code === "W278");
  expect(w278.length).toBe(1);
  expect(w278[0]!.message).toContain("section marker");
  expect(w278[0]!.message).toContain("**外移记录**");
});

// ---- item 3: a moved-criteria summary whose pointer is gone ----------------

test.skipIf(!archiveWrites)("item 3: a 全文已外移 cell without its criteria pointer is unavailable, not criteria", async () => {
  const f = fresh(canonical);
  legacyCriteriaMoved(f.path, "1");
  const moved = read(f.path);
  const pointer = moved.split("\n").find((line) => line.startsWith("<!-- issuemd:archived kind=criteria key=1 "))!;
  expect(pointer).toBeDefined();
  const broken = moved.replace(`${pointer}\n`, "");
  writeFileSync(f.path, broken);

  const shown = JSON.parse((await run(["show", f.path, "1", "--json"])).stdout);
  expect(shown.criteriaItems).toEqual([]);
  expect(shown.criteriaUnavailable).toContain("全文已外移");

  const reopened = await run(["reopen", f.path, "1", "--dry-run"]);
  expect(reopened.code).toBe(3);
  expect(reopened.stderr).toContain("--criteria");
  expect(read(f.path)).toBe(broken);

  const w278 = (await checkJson(f.path)).diagnostics.warnings.filter((warning) => warning.code === "W278");
  expect(w278.length).toBe(1);
  expect(w278[0]!.message).toContain("全文已外移");
  expect(w278[0]!.message).toContain("criteria pointer");
});

// ---- item 4: new with archive markers and no archive file -------------------

test.skipIf(!archiveWrites)("item 4: new warns when the ledger has archive markers but the archive file is missing", async () => {
  const f = await movedLedger();
  rmSync(f.archive);
  const added = await run(["new", f.path, "--title", "新问题"]);
  expect(added.code).toBe(0);
  expect(added.stderr).toMatch(/warning: .*not beside the ledger.*not reserved/);
  // No markers, no archive: nothing to warn about.
  const plain = fresh(canonical);
  const quiet = await run(["new", plain.path, "--title", "新问题"]);
  expect(quiet.code).toBe(0);
  expect(quiet.stderr).not.toContain("not reserved");
});

// ---- item 5: the guard scores markers per owning body / section -------------

/** `lines` with the two-line pointer block ending at `marker` moved to just after the line `anchor`. */
const movePointer = (lines: string[], marker: string, anchor: string) => {
  const at = lines.indexOf(marker);
  const block = lines.slice(at - 1, at + 1);
  const rest = [...lines.slice(0, at - 1), ...lines.slice(at + 1)];
  const to = rest.indexOf(anchor) + 1;
  return [...rest.slice(0, to), ...block, ...rest.slice(to)];
};

test.skipIf(!archiveWrites)("item 5: moving #2's pointer block into #3's body counts as lost for #2", async () => {
  const f = await movedLedger();
  const { __commitWithArchiveForTest } = await import("../commit-seam.js");
  const { result } = await __commitWithArchiveForTest(f.path, (_ledger, current) => ({
    candidate: movePointer(current, f.marker, "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。"), frames: [],
  }), false);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#2 evidence");
  expect(read(f.path)).toBe(f.text);
});

test.skipIf(!archiveWrites)("item 5: a manifest that moves the pointer block into another body is refused", async () => {
  const f = await movedLedger();
  const lines = f.text.split("\n");
  const bodyOf = (heading: string) => {
    const start = lines.indexOf(heading) + 1;
    let end = start;
    while (end < lines.length && !/^#{2,3} /.test(lines[end]!)) end++;
    return lines.slice(start, end);
  };
  const two = bodyOf("### Issue 2: 侧栏宽度不可调").filter((line) => line !== f.label && line !== f.marker);
  const three = [...bodyOf("### Issue 3: 导出 CSV 丢空行"), f.label, f.marker, ""];
  writeFileSync(join(f.dir, "2.md"), two.join("\n"));
  writeFileSync(join(f.dir, "3.md"), three.join("\n"));
  writeFileSync(join(f.dir, "m.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: "2.md", allowRemove: ["外移记录"] }, { id: "3", file: "3.md" }] }));
  const result = await run(["body", f.path, "--from-manifest", join(f.dir, "m.json"), "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#2 evidence");
  expect(read(f.path)).toBe(f.text);
});

test.skipIf(!archiveWrites)("item 5: moving a section's pointer block under another section counts as lost", async () => {
  const text = canonical.replace("## 附录\n", "## 复核记录\n\n第一段。\n\n## 备忘\n\n别的内容。\n\n## 附录\n");
  const f = fresh(text);
  await applied(["section", f.path, "复核记录", "--to-archive"]);
  const moved = read(f.path);
  const marker = moved.split("\n").find((line) => line.startsWith("<!-- issuemd:archived kind=section "))!;
  const { __commitWithArchiveForTest } = await import("../commit-seam.js");
  const { result } = await __commitWithArchiveForTest(f.path, (_ledger, current) => ({
    candidate: movePointer(current, marker, "别的内容。"), frames: [],
  }), false);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("section");
  expect(read(f.path)).toBe(moved);
});

// ---- item 7: the archive inventory cache survives a shallow copy -------------

test("item 7: archiveInventory is computed once per parse, even through { ...parsed }", async () => {
  const { archiveInventory, parseLedger } = await import("../../src/ledger.js");
  const parsed = parseLedger(canonical);
  const first = archiveInventory(parsed);
  expect(archiveInventory({ ...parsed, warnings: [] })).toBe(first);
  // A ledger whose lines were replaced is inventoried again.
  expect(archiveInventory({ ...parsed, lines: [...parsed.lines] })).not.toBe(first);
});

// ---- item 8: long receipts list the first 10 ids ---------------------------

/** canonical plus open issues #21–#32, each with two dated rounds. */
function manyRounds(): string {
  const ids = Array.from({ length: 12 }, (_, at) => 21 + at);
  let text = canonical.replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", `| 4 | 观察 | P3 | 长列表滚动掉帧 |\n${ids.map((id) => `| ${id} | 未决 | P2 | 问题 ${id} |`).join("\n")}\n`);
  const bodies = ids.map((id) => [
    `### Issue ${id}: 问题 ${id}`, "", "**现象**：x。", "**验收判据**：y。", "",
    `**第一轮复核（2026-11-01）**：旧的 ${id}。`, "", `**第二轮复核（2026-11-10）**：新的 ${id}。`, "",
  ].join("\n")).join("\n");
  text = text.replace("## 附录\n", `${bodies}\n## 附录\n`);
  return text;
}

test.skipIf(!archiveWrites)("item 8: body --all-open and compact receipts cap the id list at 10; --json keeps them all", async () => {
  for (const verb of [["body", "--all-open", "--to-archive", "--keep-latest", "1"], ["compact", "--bodies", "keep-latest=1"]]) {
    for (const json of [false, true]) {
      const f = fresh(manyRounds());
      const args = verb[0] === "body" ? ["body", f.path, ...verb.slice(1)] : ["compact", f.path, ...verb.slice(1)];
      const preview = await run([...args, "--dry-run"]);
      expect(preview.code).toBe(0);
      const bind = verb[0] === "body" ? ["--if-unchanged", snapshot(preview.stderr)] : ["--if-plan", /plan: (e1:\S+)/.exec(preview.stderr)![1]!];
      const result = await run([...args, ...bind, ...(json ? ["--json"] : [])]);
      expect(result.code).toBe(0);
      if (json) {
        const receipt = JSON.parse(result.stdout).receipt as string;
        expect(receipt).toContain("#32");
        expect(receipt).not.toContain("more");
      } else {
        const out = (result.stdout + result.stderr).split("\n").find((line) => line.startsWith("wrote "))!;
        expect(out).toContain("#30");
        expect(out).not.toContain("#31,");
        expect(out).toContain("… and 2 more");
      }
    }
  }
});
