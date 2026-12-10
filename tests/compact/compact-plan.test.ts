import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchive } from "../../src/archive-file.js";
import { compactPlanToken, ledgerIdentity, manifestPlanToken, captureJsonManifest } from "../../src/body-manifest.js";
import { createHash } from "node:crypto";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";

const root = tempDir("issuemd-round43-compact-");
afterEach(() => { delete process.env.ISSUEMD_TEST_HOOKS; delete process.env.ISSUEMD_TEST_DATE; __setTestHook(undefined); });
const anchor = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n";
const old = "**第一轮复核（2026-11-01）**：first round.\n";
const latest = "**第二轮复核（2026-11-02）**：latest round.\n";
const baseline = canonical.replace(anchor, anchor + "\n" + old + "\n" + latest);
const outside = "**期望**：60fps 稳定。";
const outsideNew = "**期望**：计划外的新正文。";
const writeBefore = (file: string, from: string, to: string) => {
  const original = readFileSync(file, "utf8");
  expect(original).toContain(from);
  writeFileSync(file, original.replace(from, to));
};
let seq = 0;
function fixture(text = baseline) {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const file = join(dir, "ledger.md"), archive = join(dir, "ledger.archive.md");
  writeFileSync(file, text);
  return { dir, file, archive, args: ["compact", file, "--bodies", "keep-latest=1"] };
}
async function json(args: string[]) {
  const res = await run([...args, "--json"]);
  return { ...res, data: JSON.parse(res.stdout) };
}
async function preview(args: string[]) {
  const res = await json([...args, "--dry-run"]);
  expect(res.code, res.stderr).toBe(0);
  expect(res.data.plan).toMatch(/^v3:/);
  expect(res.data.nextCommand).toContain(res.data.plan);
  return res.data;
}
const apply = (args: string[], token: string) => json([...args, "--if-plan", token]);

async function expectChanged(f: ReturnType<typeof fixture>, token: string, why: "changed" | "added" | "gone", label?: string) {
  const before = readFileSync(f.file);
  const report = await apply(f.args, token);
  expect(report.code, report.stderr).toBe(4);
  expect(report.data).toMatchObject({ reason: "plan-changed", changed: expect.arrayContaining([expect.objectContaining({ id: "3", why, ...(label ? { label } : {}) })]) });
  expect(readFileSync(f.file)).toEqual(before);
  expect(existsSync(f.archive)).toBe(false);
}

test.skipIf(!archiveWrites)("compact v3 applies an unchanged reviewed intent to newer unrelated ledger bytes", async () => {
  const f = fixture();
  const pre = await preview(f.args);
  writeBefore(f.file, outside, outsideNew);
  const changed = readFileSync(f.file, "utf8");
  const otherRounds = "\n**第一轮复核（2026-11-01）**：other 1.\n\n**第二轮复核（2026-11-02）**：other 2.\n";
  writeFileSync(f.file, changed.replace("\n## 附录", otherRounds + "\n## 附录"));
  const result = await apply(f.args, pre.plan);
  expect(result.code, result.stderr).toBe(0);
  expect(result.data.report).toContain(`applied on newer bytes (preview snapshot ${pre.snapshot} → ${result.data.snapshotBefore})`);
  const text = readFileSync(f.file, "utf8");
  expect(text).toContain(outsideNew);
  expect(text).toContain(otherRounds.trim());
  expect(parseArchive(readFileSync(f.archive)).frames.map(frame => [frame.key, frame.payload])).toEqual([["3", [old.trimEnd()]]]);
});

test.skipIf(!archiveWrites).each(["changed", "added", "gone"] as const)("reviewed evidence changes refuse with %s", async (why) => {
  const f = fixture();
  const pre = await preview(f.args);
  if (why === "changed") writeBefore(f.file, "first round.", "rewritten first round.");
  if (why === "added") writeBefore(f.file, latest, latest + "\n**第三轮复核（2026-11-03）**：third.\n");
  if (why === "gone") {
    expect((await run(["close", f.file, "3", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  }
  await expectChanged(f, pre.plan, why, why === "added" ? "第二轮复核（2026-11-02）" : "第一轮复核（2026-11-01）");
});

test.skipIf(!archiveWrites).each([false, true])("a pre-publication ledger race replans, not writes blindly (target=%p)", async (target) => {
  const f = fixture();
  const pre = await preview(f.args);
  let attempts = 0;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage === "ledger-locked" && ++attempts === 1) {
      writeBefore(f.file, target ? "first round." : outside, target ? "rewritten first round." : outsideNew);
    }
  });
  if (target) {
    const result = await apply(f.args, pre.plan);
    expect(result.code).toBe(4);
    expect(result.data).toMatchObject({ reason: "plan-changed", changed: [{ id: "3", why: "changed" }] });
    expect(existsSync(f.archive)).toBe(false);
  } else {
    expect((await apply(f.args, pre.plan)).code).toBe(0);
    expect(attempts).toBe(2);
    expect(readFileSync(f.file, "utf8")).toContain(outsideNew);
  }
});

test.skipIf(!archiveWrites)("a post-publish conflict never retries internally; the original token can be reapplied after unrelated append", async () => {
  const f = fixture();
  const pre = await preview(f.args);
  let attempts = 0;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage === "ledger-locked") attempts++;
    if (stage === "ledger-write") {
      const twin = f.file + ".same";
      writeFileSync(twin, readFileSync(f.file));
      renameSync(twin, f.file);
    }
  });
  const interrupted = await apply(f.args, pre.plan);
  expect(interrupted.code).toBe(4);
  expect(attempts).toBe(1);
  const archived = readFileSync(f.archive);
  __setTestHook(undefined);
  writeBefore(f.file, outside, outsideNew);
  expect((await apply(f.args, pre.plan)).code).toBe(0);
  expect(readFileSync(f.archive)).toEqual(archived);
});

test.skipIf(!archiveWrites)("v3 tokens survive one day and pin the preview frame date; older or future tokens refuse", async () => {
  const f = fixture();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  process.env.ISSUEMD_TEST_DATE = "2026-12-04";
  const pre = await preview(f.args);
  process.env.ISSUEMD_TEST_DATE = "2026-12-03";
  expect((await apply(f.args, pre.plan)).code).toBe(4);
  process.env.ISSUEMD_TEST_DATE = "2026-12-06";
  expect((await apply(f.args, pre.plan)).code).toBe(4);
  expect(existsSync(f.archive)).toBe(false);
  process.env.ISSUEMD_TEST_DATE = "2026-12-05";
  expect((await apply(f.args, pre.plan)).code).toBe(0);
  expect(parseArchive(readFileSync(f.archive)).frames[0]!.date).toBe("2026-12-04");
});

test.skipIf(!archiveWrites)("selected sections cannot disappear or become ambiguous and newly populated sections stay unselected", async () => {
  const text = baseline.replace("## 附录\n", "## 复核\n\n原文。\n\n## 空节\n\n## 附录\n");
  for (const change of ["rename", "duplicate", "add"] as const) {
    const f = fixture(text);
    const args = [...f.args, "--section", "复核", "--section", "空节"];
    const pre = await preview(args);
    if (change === "rename") writeBefore(f.file, "## 复核", "## 改名");
    if (change === "duplicate") writeBefore(f.file, "## 空节", "## 复核\n\n第二份复核。\n\n## 空节");
    if (change === "add") writeBefore(f.file, "## 空节\n", "## 空节\n\n不在审阅范围内。\n");
    const after = readFileSync(f.file);
    const result = await apply(args, pre.plan);
    if (change === "add") {
      expect(result.code, result.stderr).toBe(0);
      expect(readFileSync(f.file, "utf8")).toContain("不在审阅范围内。");
    } else {
      expect(result.code, result.stderr).toBe(4);
      expect(result.data.changed).toContainEqual({ id: "## 复核", label: "## 复核", why: "gone" });
      expect(readFileSync(f.file)).toEqual(after);
      expect(existsSync(f.archive)).toBe(false);
    }
  }
});

test.skipIf(!archiveWrites)("close-note intent names changed note keys and compares the owner's full history", async () => {
  const f = fixture();
  for (const note of ["first closed note", "second closed note"]) {
    expect((await run(["close", f.file, "1", "--note", note])).code).toBe(0);
  }
  const args = ["compact", f.file, "--close-notes", "keep-latest=1"];
  const pre = await preview(args);
  writeBefore(f.file, "first closed note", "fixed closed note");
  const drift = await apply(args, pre.plan);
  expect(drift.code).toBe(4);
  expect(drift.data.changed).toContainEqual({ id: "1", label: "1.1", why: "changed" });
  writeBefore(f.file, "fixed closed note", "first closed note");
  expect((await run(["close", f.file, "1", "--note", "third closed note"])).code).toBe(0);
  const added = await apply(args, pre.plan);
  expect(added.code).toBe(4);
  expect(added.data.changed).toContainEqual({ id: "1", label: "1.2", why: "added" });
  expect(existsSync(f.archive)).toBe(false);
});

test.skipIf(!archiveWrites)("exact restoration can recreate the reviewed intent, but not a changed pointer state", async () => {
  const f = fixture();
  const pre = await preview(f.args);
  expect((await apply(f.args, pre.plan)).code).toBe(0);
  expect((await apply(f.args, pre.plan)).code).toBe(4);
  const restore = ["body", f.file, "3", "--from-archive"];
  const draft = await json([...restore, "--dry-run"]);
  expect((await json([...restore, "--if-unchanged", draft.data.ifUnchanged])).code).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(baseline);
  expect((await apply(f.args, pre.plan)).code).toBe(0);
  expect(parseArchive(readFileSync(f.archive)).frames).toHaveLength(1);
});

test.skipIf(!archiveWrites)("a v3 H2 selection stays H2 when a same-name appendix H3 is added", async () => {
  const f = fixture(baseline.replace("## 附录\n", "## Review\n\nH2 payload.\n\n## 附录\n"));
  const args = ["compact", f.file, "--section", "Review"];
  const pre = await preview(args);
  writeBefore(f.file, "## 附录\n", "## 附录\n\n### Review\n\nH3 stays.\n\n");
  expect((await apply(args, pre.plan)).code).toBe(0);
  expect(readFileSync(f.file, "utf8")).toContain("### Review\n\nH3 stays.");
  expect(parseArchive(readFileSync(f.archive)).frames.map(frame => frame.payload)).toEqual([["H2 payload."]]);
});

test.skipIf(!archiveWrites)("one reopened criterion reports only that selected criterion gone", async () => {
  const f = fixture();
  const manifest = join(f.dir, "m.json");
  writeFileSync(manifest, JSON.stringify([{ id: "1", summary: "one" }, { id: "5", summary: "five" }]));
  const args = ["compact", f.file, "--criteria-manifest", manifest];
  const pre = await preview(args);
  expect((await run(["reopen", f.file, "1"])).code).toBe(0);
  const before = readFileSync(f.file);
  const result = await apply(args, pre.plan);
  expect(result.code, result.stderr).toBe(4);
  expect(result.data.changed).toEqual([{ id: "1", label: "1", why: "gone" }]);
  expect(readFileSync(f.file)).toEqual(before);
  expect(existsSync(f.archive)).toBe(false);
});

test.skipIf(!archiveWrites).each([false, true])("same-byte manifest replacement preserves only legacy apply (v3=%p)", async v3 => {
  const f = fixture();
  const manifest = join(f.dir, "m.json");
  writeFileSync(manifest, JSON.stringify([{ id: "5", summary: null }]));
  const args = ["compact", f.file, "--criteria-manifest", manifest];
  const pre = await preview(args);
  const captured = captureJsonManifest(manifest, f.file).manifest;
  const digest = manifestPlanToken({ path: captured.path, parent: captured.parentIdentity, hash: createHash("sha256").update(captured.bytes).digest("hex") });
  const date = pre.plan.split(":")[1]!;
  const token = v3 ? pre.plan : compactPlanToken(pre.snapshot, { bodies: null, keep: [], sections: [], criteriaManifest: true }, digest, ledgerIdentity(f.file), date);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage !== "ledger-locked") return;
    writeFileSync(manifest + ".same", captured.bytes);
    renameSync(manifest + ".same", manifest);
  });
  const result = await apply(args, token);
  expect(result.code, result.stderr).toBe(v3 ? 4 : 0);
  expect(existsSync(f.archive)).toBe(!v3);
});

test.skipIf(!archiveWrites)("pointer state invalidates the same review blocks without rewriting them", async () => {
  const later = "\n**第三轮复核（2026-11-03）**：newest.\n";
  const f = fixture(baseline.replace(latest, latest + later));
  const move = ["body", f.file, "3", "--to-archive", "--block", "第二轮复核（2026-11-02）"];
  const step = await json([...move, "--dry-run"]);
  expect((await json([...move, "--if-unchanged", step.data.ifUnchanged])).code).toBe(0);
  const before = await preview(f.args);
  // Change only the live pointer. Both its archive frame and the move candidate remain.
  writeBefore(f.file, "**外移记录**", "**外移记录 2**");
  // Replacing the label is not a pointer identity change; adding a new live
  // pointer to a separately archived manual evidence run is.
  const extra = ["body", f.file, "3", "--append", "--body-file", join(f.dir, "extra.md")];
  writeFileSync(extra.at(-1)!, "**补充块**：只验证指针。\n");
  expect((await run(extra)).code).toBe(0);
  const another = ["body", f.file, "3", "--to-archive", "--block", "补充块"];
  const next = await json([...another, "--dry-run"]);
  expect((await json([...another, "--if-unchanged", next.data.ifUnchanged])).code).toBe(0);
  const ledger = readFileSync(f.file), archive = readFileSync(f.archive);
  const result = await apply(f.args, before.plan);
  expect(result.code).toBe(4);
  expect(result.data.changed).toContainEqual({ id: "3", label: "第一轮复核（2026-11-01）", why: "changed" });
  expect(readFileSync(f.file)).toEqual(ledger);
  expect(readFileSync(f.archive)).toEqual(archive);
});

test.skipIf(!archiveWrites)("oversized intent uses a v2 token and therefore refuses unrelated bytes", async () => {
  const rounds = Array.from({ length: 1000 }, (_, i) => `**第${i + 1}轮复核**：记录。`).join("\n\n");
  const f = fixture(canonical.replace(anchor, anchor + "\n" + rounds + "\n"));
  const pre = await json([...f.args, "--dry-run"]);
  expect(pre.code, pre.stderr).toBe(0);
  expect(pre.data.plan).toMatch(/^v2:/);
  expect(pre.data.report).toContain("exceeds 16 KiB");
  writeBefore(f.file, outside, outsideNew);
  expect((await apply(f.args, pre.data.plan)).code).toBe(4);
  expect(existsSync(f.archive)).toBe(false);
});

test.skipIf(!archiveWrites)("sustained pre-publish races never take a fourth lock attempt", async () => {
  const f = fixture();
  const pre = await preview(f.args);
  let attempts = 0;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(stage => {
    if (stage === "ledger-locked") {
      attempts++;
      const text = readFileSync(f.file, "utf8");
      writeFileSync(f.file, text.replace("## 附录", `<!-- unrelated ${attempts} -->\n\n## 附录`));
    }
  });
  const result = await apply(f.args, pre.plan);
  expect(result.code).toBe(4);
  expect(result.data.reason).toBe("ledger-changed");
  expect(attempts).toBe(3);
  expect(existsSync(f.archive)).toBe(false);
});
