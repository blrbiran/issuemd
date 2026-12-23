import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { reuseSnapshot } from "../../src/write/archive-reads.js";
import { parseArchive, payloadSha, type Frame, type FrameInput } from "../../src/archive-file.js";
import { planEvidenceMove, reuseEvidenceRuns } from "../../src/compaction.js";
import { parseLedger } from "../../src/ledger.js";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { ARCHIVE_HEADER, reuseAfter, serializeArchiveFrame } from "../zh.js";

const root = tempDir("issuemd-round43-reuse-");
afterEach(() => { delete process.env.ISSUEMD_TEST_HOOKS; delete process.env.ISSUEMD_TEST_DATE; __setTestHook(undefined); });
const date = "2026-12-04";
let next = 0;
function fixture(text: string, frames: readonly FrameInput[] = []) {
  const dir = join(root, String(++next));
  mkdirSync(dir);
  const path = join(dir, "x.md"), archive = join(dir, "x.archive.md");
  writeFileSync(path, text);
  if (frames.length) writeFileSync(archive, [ARCHIVE_HEADER("x.md"), ...frames.map(serializeArchiveFrame)]
    .map(lines => lines.join("\n")).join("\n\n") + "\n");
  return { dir, path, archive };
}
const anchor = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n";
const numbered = (n: number) => `**第${n}轮复核（${new Date(Date.UTC(2026, 10, n)).toISOString().slice(0, 10)}）**：复核内容 ${n}。`;
const ledgerWith = (lines: readonly string[]) => canonical.replace(anchor, anchor + "\n" + lines.join("\n\n") + "\n");
const plainRounds = (n: number) => Array.from({ length: n }, (_, at) => numbered(at + 1));
const evidence = (lines: string[]): FrameInput => ({ kind: "evidence", key: "3", date, label: lines[0]!.split("**")[1]!, blocks: lines.length, payload: lines.join("\n\n").split("\n") });
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const bodies = ["--bodies", "keep-latest=1"];
const archiveFrames = (path: string) => parseArchive(readFileSync(path)).frames;
const cli = async (args: string[]) => {
  const res = await run([...args, "--json"]);
  return { ...res, report: JSON.parse(res.stdout) };
};
async function apply(args: string[], compact = true) {
  const preview = await cli([...args, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  const token = compact ? preview.report.plan : preview.report.ifUnchanged;
  expect(typeof token).toBe("string");
  const result = await cli([...args, compact ? "--if-plan" : "--if-unchanged", token]);
  return { preview, result };
}

// A real late ledger-write conflict leaves the archive committed, the ledger
// still intact, and releases the lock without needing to wait 60 seconds.
async function interruptAfterPublish(path: string, args: string[]) {
  const command = ["compact", path, ...args];
  const preview = await cli([...command, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== "ledger-write") return;
    const twin = path + ".same";
    writeFileSync(twin, readFileSync(path));
    renameSync(twin, path);
  });
  try {
    const conflict = await cli([...command, "--if-plan", preview.report.plan]);
    expect(conflict.code, conflict.stderr).toBe(4);
    expect(conflict.report.reason).toBe("ledger-changed");
  } finally { __setTestHook(undefined); }
}

test("reuse selection claims accepted payload markers without retaining unrelated history", () => {
  const candidate = evidence(plainRounds(1));
  const prefix = payloadSha(candidate.payload).slice(0, 16);
  const marker = `<!-- issuemd:archived kind=evidence key=3 sha256=${prefix} -->`;
  const section: FrameInput = { kind: "section", key: "s-0123456789ab", title: "First", date, payload: ["界".repeat(90_000), ""] };
  const f = fixture(canonical, [
    { kind: "body", key: "1000", date, payload: [marker] }, candidate, section, { ...section, title: "Duplicate" },
    { ...section, title: "Separate key", key: "s-0123456789ac" },
  ]);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook(stage => stages.push(stage));
  const snapshot = reuseSnapshot(f.path, parseLedger(canonical), true)!;
  expect(snapshot.claimed).toEqual(new Set([`evidence\0${candidate.key}\0${prefix}`]));
  expect(snapshot.frames.map(frame => [frame.key, frame.heading])).toEqual([
    ["1000", expect.stringContaining("#1000")], ["3", expect.stringContaining("#3")],
    [section.key, expect.stringContaining("First")], ["s-0123456789ac", expect.stringContaining("Separate key")],
  ]);
  expect(stages).not.toContain("archive-buffered-scan");
  expect(stages).not.toContain("archive-selection-payload");
  const frames = reuseAfter(snapshot, [{ kind: "body", key: "1001", date, payload: ["added"] }]);
  const selected = frames.find(frame => frame.key === section.key)!;
  expect(selected.payload).toEqual(section.payload);
  expect(selected.payload).toBe(snapshot.frames[2]!.payload);
  expect(stages.filter(stage => stage === "archive-selection-payload")).toHaveLength(1);
});

test("indexed selection recovery excludes the failed frame from claim folding", () => {
  const candidate = evidence(plainRounds(1));
  const marker = `<!-- issuemd:archived kind=evidence key=3 sha256=${payloadSha(candidate.payload).slice(0, 16)} -->`;
  const f = fixture(canonical, [{ kind: "body", key: "1000", date, payload: [marker, "corrupt me"] }, candidate]);
  writeFileSync(f.archive, readFileSync(f.archive, "utf8").replace("corrupt me", "invalid frame"));
  const snapshot = reuseSnapshot(f.path, parseLedger(canonical), true)!;
  expect(snapshot.frames.map(frame => frame.key)).toEqual(["3"]);
  expect(snapshot.claimed.size).toBe(0);
});

test.skipIf(!archiveWrites)("compact reuses the published prefix after another review round and restores exact source", async () => {
  const f = fixture(ledgerWith(plainRounds(40)));
  await interruptAfterPublish(f.path, bodies);
  const interrupted = archiveFrames(f.archive);
  expect(interrupted.map(frame => frame.payload)).toEqual([evidence(plainRounds(39)).payload]);
  expect((await cli(["check", f.path])).report.archive.unclaimedFrames).toHaveLength(1);
  const input = join(f.dir, "append.md");
  writeFileSync(input, numbered(41) + "\n");
  process.env.ISSUEMD_TEST_DATE = "2026-12-20";
  expect((await run(["body", f.path, "3", "--append", "--body-file", input])).code).toBe(0);
  const original = readFileSync(f.path);
  const { result } = await apply(["compact", f.path, ...bodies]);
  expect(result.code, result.stderr).toBe(0);
  expect(archiveFrames(f.archive).map(frame => frame.payload)).toEqual([
    interrupted[0]!.payload, [numbered(40)],
  ]);
  expect(result.report.report).toContain(`reused unclaimed frame sha256 ${interrupted[0]!.sha256}`);
  expect((await cli(["check", f.path])).report.diagnostics.warnings).toEqual([]);
  expect((await run(["show", f.path, "3", "--archived"])).stdout).toContain(numbered(40));
  expect((await apply(["body", f.path, "3", "--from-archive"], false)).result.code).toBe(0);
  expect(readFileSync(f.path)).toEqual(original);
});

test.skipIf(!archiveWrites)("a middle unclaimed evidence frame yields three pointers, survives a second compact, and is byte-restorable", async () => {
  const old = plainRounds(6);
  const reusable = evidence(old.slice(1, 4));
  const f = fixture(ledgerWith(old), [reusable]);
  const original = readFileSync(f.path);
  const preview = await cli(["body", f.path, "3", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  const check = await cli(["check", f.path]);
  expect(preview.code).toBe(0);
  const item = preview.report.items[0];
  expect(item.runs).toHaveLength(3);
  expect(item.selectedBytes).toBe(check.report.compaction.bytes);
  expect(item.selectedBytes).toBeGreaterThan(item.runs.reduce((sum: number, run: { bytes: number }) => sum + run.bytes, 0));
  const command = ["compact", f.path, ...bodies];
  const compact = await apply(command);
  expect(compact.result.code).toBe(0);
  const text = readFileSync(f.path, "utf8");
  expect(text.match(/\*\*外移记录(?: [23])?\*\*/g)).toEqual(["**外移记录**", "**外移记录 2**", "**外移记录 3**"]);
  const lines = text.split("\n");
  for (const report of [preview.report, compact.preview.report]) {
    expect(report.pointers.map(({ k }: { k: number }) => k)).toEqual([1, 2, 3]);
    for (const { id, k, line, key, sha16 } of report.pointers) {
      expect({ id, key }).toEqual({ id: "3", key: "3" });
      expect(lines[line - 1]).toBe(`<!-- issuemd:archived kind=evidence key=3 sha256=${sha16} -->`);
      expect(lines[line - 2]).toStartWith(`**外移记录${k === 1 ? "" : ` ${k}`}**`);
    }
  }
  const archive = readFileSync(f.archive);
  expect(archiveFrames(f.archive).map(frame => frame.payload)).toEqual([reusable.payload, [old[0]!], [old[4]!]]);
  expect((await apply(["body", f.path, "3", "--from-archive"], false)).result.code).toBe(0);
  expect(readFileSync(f.path)).toEqual(original);
  expect((await apply(command)).result.code).toBe(0);
  expect(readFileSync(f.archive)).toEqual(archive);
});

test.skipIf(!archiveWrites)("competing overlapping frames pick the longest, while unfit supersets stay orphaned", async () => {
  const old = plainRounds(6);
  const shorter = evidence(old.slice(0, 2)), longer = evidence(old.slice(0, 4));
  const superFrame = evidence([...old.slice(0, 5), numbered(7)]);
  const f = fixture(ledgerWith(old), [shorter, longer, superFrame]);
  expect((await apply(["compact", f.path, ...bodies])).result.code).toBe(0);
  const archive = archiveFrames(f.archive);
  expect(archive.map(frame => frame.payload)).toEqual([shorter.payload, longer.payload, superFrame.payload, [old[4]!]]);
  const check = await cli(["check", f.path]);
  expect(check.report.archive.orphanFrames.map((frame: { sha16: string }) => frame.sha16)).toEqual([payloadSha(shorter.payload).slice(0, 16), payloadSha(superFrame.payload).slice(0, 16)]);
  expect(check.report.diagnostics.warnings.find((warning: { code: string }) => warning.code === "W279").message).toContain(payloadSha(shorter.payload).slice(0, 16));
});

test.skipIf(!archiveWrites)("first section move reuses the previous key for a prefix and only publishes its suffix", async () => {
  const base = canonical.replace("## 附录\n", "## 试验\n\n一段旧记录。\n\n## 附录\n");
  const f = fixture(base);
  await interruptAfterPublish(f.path, ["--section", "试验"]);
  const old = archiveFrames(f.archive)[0]!;
  const next = base.replace("一段旧记录。\n", "一段旧记录。\n\n手动新添的另一段。\n");
  writeFileSync(f.path, next);
  expect((await apply(["compact", f.path, "--section", "试验"])).result.code).toBe(0);
  expect(archiveFrames(f.archive).map(frame => [frame.key, frame.payload])).toEqual([[old.key, old.payload], [old.key, ["手动新添的另一段。"]]]);
  expect((await run(["read", f.path, "试验", "--archived"])).stdout).toContain("手动新添的另一段。");
  expect((await apply(["section", f.path, "试验", "--from-archive"], false)).result.code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toBe(next);
});

test.skipIf(!archiveWrites).each([false, true])("an archive replaced after reuse selection is not reinterpreted as a fresh append (append=%p)", async (append) => {
  const old = plainRounds(4);
  const f = fixture(ledgerWith(old), [evidence(old.slice(0, 2))]);
  const ledger = readFileSync(f.path);
  const replacement = Buffer.concat([readFileSync(f.archive), Buffer.from(append ? "\n" : "")]);
  const command = ["compact", f.path, ...bodies];
  const preview = await cli([...command, "--dry-run"]);
  expect(preview.code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let changed = false;
  __setTestHook(stage => {
    if (stage !== "archive-reuse-selected") return;
    changed = true;
    const tmp = f.archive + ".replacement";
    writeFileSync(tmp, replacement);
    renameSync(tmp, f.archive);
  });
  const result = await cli([...command, "--if-plan", preview.report.plan]);
  expect(result.code, result.stderr).toBe(4);
  expect(changed).toBe(true);
  expect(result.report.reason).toBe("plan-changed");
  expect(readFileSync(f.path)).toEqual(ledger);
  expect(readFileSync(f.archive)).toEqual(replacement);
});

test("two possible frames with the same lookup prefix are never chosen for a split", () => {
  const old = plainRounds(4);
  const ledger = parseLedger(ledgerWith(old));
  const plan = planEvidenceMove(ledger, "3", { keepLatest: 1, keep: [] });
  if ("error" in plan) throw new Error(plan.error);
  const prefix = evidence(old.slice(0, 2));
  const hash = payloadSha(prefix.payload);
  const frame: Frame = { ...prefix, sha256: hash, line: 3, end: 9 };
  // An actual 64-bit prefix collision is impractical to construct on disk.
  const collision: Frame = { ...frame, sha256: hash.slice(0, 16) + (hash[16] === "0" ? "1" : "0").repeat(48), payload: ["other text"] };
  expect(reuseEvidenceRuns(ledger, [plan], [frame, collision], new Set())).toEqual([plan]);
});

test.skipIf(!archiveWrites)("same-title headings do not steal another level's interrupted section frame", async () => {
  const between = "同名正文。";
  const base = canonical.replace("## 附录\n", `## 试验\n\n${between}\n\n## 附录\n\n### 试验\n\n${between}\n\n`);
  const f = fixture(base);
  await interruptAfterPublish(f.path, ["--section", "## 试验"]);
  const old = archiveFrames(f.archive)[0]!;
  const text = base.replace(`### 试验\n\n${between}\n`, `### 试验\n\n${between}\n\n只追加 H3。\n`);
  writeFileSync(f.path, text);
  const { result } = await apply(["compact", f.path, "--section", "### 试验"]);
  expect(result.code, result.stderr).toBe(0);
  expect(archiveFrames(f.archive).map(frame => frame.payload)).toEqual([old.payload, [between, "", "只追加 H3。"]]);
  expect((await apply(["section", f.path, "### 试验", "--from-archive"], false)).result.code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toBe(text);
});

test.skipIf(!archiveWrites)("equal section prefix and suffix cannot emit two identical pointer identities", async () => {
  const base = canonical.replace("## 附录\n", "## 试验\n\n一段相同的正文。\n\n## 附录\n");
  const f = fixture(base);
  await interruptAfterPublish(f.path, ["--section", "试验"]);
  const source = base.replace("一段相同的正文。\n", "一段相同的正文。\n\n一段相同的正文。\n");
  writeFileSync(f.path, source);
  expect((await apply(["compact", f.path, "--section", "试验"])).result.code).toBe(0);
  expect(archiveFrames(f.archive).at(-1)!.payload).toEqual(["一段相同的正文。", "", "一段相同的正文。"]);
  expect((await apply(["section", f.path, "试验", "--from-archive"], false)).result.code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toBe(source);
});

test.skipIf(!archiveWrites).each(["malformed", "last-rename"])("archive replacement at %s refuses without publishing", async stageName => {
  const old = plainRounds(4);
  const f = fixture(ledgerWith(old), [evidence(old.slice(0, 2))]);
  const ledger = readFileSync(f.path);
  const replacement = stageName === "malformed" ? Buffer.from("not an archive\n") : readFileSync(f.archive);
  const stageToReplace = stageName === "malformed" ? "archive-reuse-selected" : "buffer-before-rename";
  const command = ["compact", f.path, ...bodies];
  const preview = await cli([...command, "--dry-run"]);
  expect(preview.code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== stageToReplace) return;
    const twin = f.archive + ".twin";
    writeFileSync(twin, replacement);
    renameSync(twin, f.archive);
  });
  const result = await cli([...command, "--if-plan", preview.report.plan]);
  expect(result.code, result.stderr).toBe(4);
  expect(readFileSync(f.path)).toEqual(ledger);
  expect(readFileSync(f.archive)).toEqual(replacement);
});

test.skipIf(!archiveWrites)("another occurrence cannot claim the interrupted frame of a duplicate section heading", async () => {
  const ledger = canonical.replace("## 附录\n", "## 两节\n\n一样。\n\n## 两节\n\n一样。\n\n补充。\n\n## 附录\n");
  const key = "s-" + createHash("sha256").update("## 两节\n一样。").digest("hex").slice(0, 12);
  const old: FrameInput = { kind: "section", key, date, title: "两节", payload: ["一样。"] };
  const f = fixture(ledger, [old]);
  const { result } = await apply(["section", f.path, "两节", "--occurrence", "2", "--to-archive"], false);
  expect(result.code, result.stderr).toBe(0);
  expect(archiveFrames(f.archive).map(frame => frame.payload)).toEqual([old.payload, ["一样。", "", "补充。"]]);
  expect((result.report.report ?? "")).not.toContain("reused unclaimed");
});

test.skipIf(!archiveWrites)("a whole run cannot add a second live section claim after a split is refused", async () => {
  const text = canonical.replace("## 附录\n", "## 两节\n\n一样。\n\n一样。\n\n## 两节\n\n一样。\n\n一样。\n\n## 附录\n");
  const f = fixture(text);
  expect((await apply(["section", f.path, "两节", "--occurrence", "1", "--to-archive"], false)).result.code).toBe(0);
  const ledger = readFileSync(f.path), archive = readFileSync(f.archive);
  const failed = await cli(["section", f.path, "两节", "--occurrence", "2", "--to-archive", "--dry-run"]);
  expect(failed.code, failed.stderr).toBe(3);
  expect(readFileSync(f.path)).toEqual(ledger);
  expect(readFileSync(f.archive)).toEqual(archive);
});

test.skipIf(!archiveWrites)("split-only heading serialization failure falls back to the safe whole frame", async () => {
  const old = [numbered(1), "**第2轮复核（2026-11-02）-->**：原文。", numbered(3)];
  const f = fixture(ledgerWith(old), [evidence(old.slice(0, 1))]);
  const { result } = await apply(["compact", f.path, ...bodies]);
  expect(result.code, result.stderr).toBe(0);
  expect(archiveFrames(f.archive).map(frame => frame.payload)).toEqual([[old[0]!], [old[0]!, "", old[1]!]]);
});

test("a review label in a raw HTML block cannot be moved behind an unreadable fallback pointer", async () => {
  const old = plainRounds(3);
  const text = canonical.replace(anchor, anchor + `\n<pre>\n\n${old.join("\n\n")}\n\n</pre>\n`);
  const f = fixture(text, [evidence(old.slice(0, 1))]);
  const archive = readFileSync(f.archive);
  const result = await cli(["compact", f.path, ...bodies, "--dry-run"]);
  expect(result.code === 3 || result.report.noChanges === true).toBe(true);
  expect(readFileSync(f.path, "utf8")).toBe(text);
  expect(readFileSync(f.archive)).toEqual(archive);
});

test.skipIf(!archiveWrites)("replacing a prepared archive with a symlink is a retryable conflict, not a write", async () => {
  const f = fixture(ledgerWith(plainRounds(4)), [evidence(plainRounds(2))]);
  const sentinel = join(f.dir, "sentinel.md");
  writeFileSync(sentinel, "untouched\n");
  const command = ["compact", f.path, ...bodies];
  const pre = await cli([...command, "--dry-run"]);
  const ledger = readFileSync(f.path);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== "ledger-locked") return;
    symlinkSync(sentinel, f.archive + ".link");
    renameSync(f.archive + ".link", f.archive);
  });
  expect((await cli([...command, "--if-plan", pre.report.plan])).code).toBe(4);
  expect(readFileSync(f.path)).toEqual(ledger);
  expect(readFileSync(sentinel, "utf8")).toBe("untouched\n");
});

test.skipIf(!archiveWrites)("a reused-only publication refuses an inode swap during readback", async () => {
  const old = plainRounds(3);
  const f = fixture(ledgerWith(old), [evidence(old.slice(0, 2))]);
  const archive = readFileSync(f.archive), ledger = readFileSync(f.path);
  const command = ["compact", f.path, ...bodies];
  const preview = await cli([...command, "--dry-run"]);
  expect(preview.code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== "archive-dir-fsynced") return;
    writeFileSync(f.archive + ".same", archive);
    renameSync(f.archive + ".same", f.archive);
  });
  const result = await cli([...command, "--if-plan", preview.report.plan]);
  expect(result.code, result.stderr).toBe(4);
  expect(readFileSync(f.path)).toEqual(ledger);
  expect(readFileSync(f.archive)).toEqual(archive);
});

test.skipIf(!archiveWrites)("an exact archived frame does not prove which duplicate section it belongs to", async () => {
  const section = "## 同名节\n\n完全相同的正文。\n\n";
  const f = fixture(canonical.replace("## 附录\n", section.repeat(2) + "## 附录\n"));
  const args = ["section", f.path, "同名节", "--occurrence", "1", "--to-archive"];
  const pre = await cli([...args, "--dry-run"]);
  expect(pre.code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== "ledger-write") return;
    writeFileSync(f.path + ".same", readFileSync(f.path));
    renameSync(f.path + ".same", f.path);
  });
  expect((await cli([...args, "--if-unchanged", pre.report.ifUnchanged])).code).toBe(4);
  __setTestHook(undefined);
  const archive = readFileSync(f.archive), ledger = readFileSync(f.path);
  const next = await cli(["section", f.path, "同名节", "--occurrence", "2", "--to-archive", "--dry-run"]);
  expect(next.code, next.stderr).toBe(3);
  expect(next.stderr).toContain("cannot attribute");
  expect(readFileSync(f.path)).toEqual(ledger);
  expect(readFileSync(f.archive)).toEqual(archive);
});

test.skipIf(!archiveWrites)("normal compact retains previous ledger and archive bytes", async () => {
  process.env.ISSUEMD_TEST_HOOKS = "1";
  process.env.ISSUEMD_TEST_DATE = date;
  const f = fixture(ledgerWith(plainRounds(3)).replace("## 附录\n", "## 核对项\n\n整节内容。\n\n## 附录\n"));
  expect((await apply(["compact", f.path, ...bodies, "--section", "核对项"])).result.code).toBe(0);
  expect(sha(readFileSync(f.path))).toBe("56aa2aea6cfa8243f0ed5e109c01aa94f0a2905e87f0e4416a85f1b1b8c78b3d");
  expect(sha(readFileSync(f.archive))).toBe("4ee1b6d6e14fbcb36715e39dbbfa66f6045e9bd3fd06c22570565c7e4a37c207");
});
