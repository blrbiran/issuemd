import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { __setTestHook } from "../../src/io.js";
import { basename, dirname, join } from "node:path";
import { run } from "../../src/cli.js";

import { skipOnWin32, tempDir, WIN32, writerInDirs } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";
import { payloadSha } from "../../src/archive-file.js";

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-new-manifest-"), "batch ledger.md", starter);
const runJson = async (...args: string[]) => {
  const result = await run([...args, "--json"]);
  return { rc: result.code, view: JSON.parse(result.stdout) };
};
const batch = (file: string, items: unknown[]) => {
  const manifest = join(dirname(file), "intake.json");
  writeFileSync(manifest, JSON.stringify({ version: 1, items }));
  return ["new", file, "--from-manifest", manifest];
};
const read = (file: string) => readFileSync(file);
const input = (file: string, name: string, text: string) => writeFileSync(join(dirname(file), name), text);
const nativeWindows = skipOnWin32(WIN32.manifest);

const referenceAfterClose = ["lead `open", "` see #2 `literal` more"];
const referencedLedger = (lines: string[]) => fixture(starter
  .replace("|---|---|---|---|\n\n## Closed", "|---|---|---|---|\n| 1 | Open | P2 | Original |\n\n## Closed")
  .replace("## Appendix", ["### Issue 1: Original", "", ...lines, "", "**Acceptance criteria**: works", "", "## Appendix"].join("\n")));

test.each([
  [referenceAfterClose, "3", ["2"]],
  [["lead `open", "` see #2 `"], "3", ["2"]],
  [["lead `open", "` <!-- ` --> see #2 `literal` more"], "3", ["2"]],
  [["lead `open", "see #2` then `literal` more"], "2", []],
  [["lead `open", "` other ledger: #2 `literal` more"], "2", []],
] as const)("single new and W271 use the visible reference after a cross-line closer (%j)", async (lines, id, w271) => {
  const file = referencedLedger([...lines]);
  const check = await runJson("check", file);
  expect(check.rc, JSON.stringify(check.view.diagnostics.errors)).toBe(0);
  expect(check.view.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W271").map(({ id }: { id: string }) => id)).toEqual([...w271]);
  expect((await runJson("new", file, "--title", "Next", "--dry-run")).view.id).toBe(id);
});

test("a corrected source declaration does not turn an old reservation into a reusable skip", async () => {
  const file = referencedLedger(["lead `open", "` Orca ledger: `literal`", "see #2"]);
  const result = await runJson("new", file, "--title", "Next", "--dry-run");
  expect(result).toMatchObject({ rc: 0, view: { id: "3", skipped: [], avoided: [expect.objectContaining({ id: 2 })] } });
  const checked = await runJson("check", file);
  expect(checked.view.diagnostics.warnings.some(({ code, id }: { code: string; id?: string }) => code === "W271" && id === "2")).toBe(false);

  const highWater = "<!-- issuemd:high-water: 2 -->";
  const belowWater = fixture(readFileSync(file, "utf8").replace("## How to use", `${highWater}\n\n## How to use`));
  const gaps = (await runJson("check", belowWater)).view.diagnostics.warnings.find(({ code }: { code: string }) => code === "W282");
  expect(gaps?.missingIds ?? []).not.toContain(2);
  expect((await runJson("sync", belowWater, "--skipped", "--ids", "2", "--dry-run")).rc).toBe(2);
  expect((await runJson("sync", belowWater, "--expunged", "--ids", "2", "--dry-run")).rc).toBe(2);
});

test.skipIf(nativeWindows)("batch new cannot take the visible number after a cross-line closer", async () => {
  const file = referencedLedger(referenceAfterClose);
  const result = await runJson(...batch(file, [{ title: "Next" }]), "--dry-run");
  expect(result).toMatchObject({ rc: 0, view: { ids: ["3"] } });
});

test.skipIf(!nativeWindows)("native Windows refuses a batch new preview without changing the ledger", async () => {
  const file = fixture();
  const before = read(file);
  const { rc, view } = await runJson(...batch(file, [{ title: "First" }]), "--dry-run");
  expect(rc).toBe(2);
  expect(view.error).toContain("safe nonblocking, no-follow input reads are unavailable on this platform");
  expect(view.nextCommand).toBeUndefined();
  expect(read(file)).toEqual(before);
  expect(existsSync(join(dirname(file), "batch ledger.archive.md"))).toBe(false);
});

test.skipIf(nativeWindows)("#470: batch receipts describe escaped titles and body overages in manifest order", async () => {
  const file = fixture(starter.replace("## How to use", "<!-- issuemd:limits: body-bytes=100 body-lines=300 -->\n\n## How to use"));
  input(file, "body.md", `**Symptom**: ${"x".repeat(180)}\n\n**Acceptance criteria**: proof\n`);
  const single = await runJson("new", file, "--title", "First | test", "--body-file", join(dirname(file), "body.md"), "--dry-run");
  const args = batch(file, [{ title: "First | test", file: "body.md" }, { title: "Quiet" }, { title: "Third | test" }]);
  const preview = await runJson(...args, "--dry-run");
  const expected = [{ id: "1", titleEscaped: true, budget: { after: single.view.after, limit: single.view.limit, over: single.view.over } }, { id: "3", titleEscaped: true }];
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "2", "3"], itemDiagnostics: expected } });
  expect(preview.view.report).toContain("W205: #3");
  expect(preview.view.report).toContain("W201: #1 Issue body exceeds limits: after");
  expect(preview.view.report).toContain("--body-file REVIEWED.md --dry-run");
  expect((await runJson(...args, "--if-plan", preview.view.plan)).view.itemDiagnostics).toEqual(expected);
  expect((await runJson(...batch(file, [{ title: "Normal" }]), "--dry-run")).view.itemDiagnostics).toBeUndefined();
});

test.skipIf(nativeWindows)("manifest avoids a matching companion's historical owner without marking it skipped", async () => {
  const file = fixture();
  const frame = serializeArchiveFrame({kind: "body", key: "1", date: "2026-12-22", payload: ["historical entry"]});
  input(file, "batch ledger.archive.md", `${ARCHIVE_HEADER(basename(file)).join("\n")}\n\n${frame.join("\n")}\n`);
  const preview = await runJson(...batch(file, [{ title: "New entry" }]), "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["2"] } });
  expect(preview.view.diff).not.toContain("issuemd:skipped:");
});

test.skipIf(nativeWindows)("manifest will not allocate from history with a live record's missing member", async () => {
  const record = ["<!-- issuemd:archived kind=body key=1 sha256=0000000000000000 -->"];
  const source = starter.replace("## Closed\n\n| # | Status | P | Summary | Criteria |\n|---|---|---|---|---|", `## Closed\n\n| # | Status | P | Summary | Criteria |\n|---|---|---|---|---|\n| 1 | Fixed | P2 | Old | <!-- issuemd:archived kind=record key=1 sha256=${payloadSha(record).slice(0, 16)} --> |`);
  expect(source).not.toBe(starter);
  const file = fixture(source);
  const frame = serializeArchiveFrame({ kind: "record", key: "1", date: "2026-12-22", payload: record });
  input(file, "batch ledger.archive.md", `${ARCHIVE_HEADER(basename(file)).join("\n")}\n\n${frame.join("\n")}\n`);
  const preview = await runJson(...batch(file, [{ title: "New entry" }]), "--dry-run");
  expect(preview).toMatchObject({ rc: 3, view: { error: expect.stringContaining("body") } });
});

test.skipIf(nativeWindows)("#468: legacy skipped examples do not exhaust manifest marker capacity", async () => {
  const examples = "<div>\n<!-- issuemd:skipped: 1000-100999 -->\n<!-- issuemd:skipped: 101000 -->\n</div>";
  const file = fixture(starter.replace("## How to use", `${examples}\n\n## How to use`));
  const preview = await runJson(...batch(file, [{ title: "first" }]), "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1"] } });
  expect(preview.view.diff).not.toContain("-<!-- issuemd:skipped:");
});

test.skipIf(nativeWindows)("#468: batch allocation points to the hidden malformed marker", async () => {
  const marker = "<!-- issuemd:skipped: example -->";
  const text = starter.replace("## How to use", `<div>\n${marker}\n</div>\n\n## How to use`);
  const file = fixture(text);
  const before = read(file);
  const preview = await runJson(...batch(file, [{ title: "First" }]), "--dry-run");
  expect(preview.rc).toBe(3);
  expect(preview.view.error).toContain(`E133 at L${text.split("\n").indexOf(marker) + 1}`);
  expect(preview.view.error).toContain("hidden skipped");
  expect(read(file)).toEqual(before);
});

test.skipIf(nativeWindows)("#451: batch new preserves a list fence and a closed textarea verbatim", async () => {
  const file = fixture();
  const fenced = "- ~~~text\n  ### Issue 99: literal\n  ~~~\n\n**Acceptance criteria**: first\n";
  const raw = "<textarea>\n<!-- literal\n```\n</textarea>\n\n**Acceptance criteria**: second\n";
  input(file, "fenced.md", fenced);
  input(file, "raw.md", raw);
  const argv = batch(file, [{ title: "First", file: "fenced.md" }, { title: "Second", file: "raw.md" }, { title: "Following" }]);
  const before = read(file);
  const preview = await runJson(...argv, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "2", "3"] } });
  expect(read(file)).toEqual(before);
  expect((await runJson(...argv, "--if-plan", preview.view.plan)).rc).toBe(0);
  const result = read(file).toString();
  expect(result).toContain(fenced);
  expect(result).toContain(raw);
  expect((await runJson("show", file, "3")).rc).toBe(0);
  const checked = (await runJson("check", file)).view;
  expect(checked.diagnostics.errors).toEqual([]);
  expect(checked.diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W270");
});

test.skipIf(nativeWindows)("#451: batch new compares source-ordered table reservations", async () => {
  const source = starter + "\n| # | Description |\n|---|---|\n| 99 | appendix reserve |\n";
  const file = fixture(source);
  input(file, "literal.md", "- ~~~text\n  | # | Description |\n  |---|---|\n  | 98 | body reserve |\n  ~~~\n");
  const argv = batch(file, [{ title: "First", file: "literal.md" }]);
  const preview = await runJson(...argv, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1"] } });
  expect((await runJson(...argv, "--if-plan", preview.view.plan)).rc).toBe(0);
});

test.skipIf(nativeWindows)("five reviewed issues commit atomically and return ordered IDs", async () => {
  const file = fixture();
  input(file, "body.md", "**Acceptance criteria**: proof\n");
  const args = batch(file, ["First", "Second", "Third", "Fourth", "Fifth"].map((title, index) => ({ title, ...(index === 2 ? { file: "body.md", priority: "P0" } : {}) })));
  const original = read(file);
  const preview = await runJson(...args, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "2", "3", "4", "5"], nextCommand: expect.stringContaining("--if-plan") } });
  expect(read(file)).toEqual(original);
  const applied = await runJson(...args, "--if-plan", preview.view.plan);
  expect(applied).toMatchObject({ rc: 0, view: { ids: ["1", "2", "3", "4", "5"] } });
  expect(await runJson("show", file, "3")).toMatchObject({ rc: 0, view: { priority: "P0", criteriaItems: ["proof"] } });
  expect((await runJson("check", file)).view.diagnostics.errors).toEqual([]);
  const landed = read(file);
  expect((await runJson(...args, "--if-plan", preview.view.plan)).rc).toBe(4);
  expect(read(file)).toEqual(landed);
});

test.skipIf(nativeWindows)("batch allocation tracks logical prefixes, skips ranges without raising the current ceiling, and preserves document bytes", async () => {
  const initial = "\ufeff" + starter.trimEnd().replaceAll("\n", "\r\n");
  const file = fixture(initial), sequential = fixture(initial);
  const first = "裸引用 #3。\n\n**Acceptance criteria**: done\n\n| # | Description |\n|---|---|\n| 2 | historical |\n";
  const second = "**Acceptance criteria**: later\n\n| # | Description |\n|---|---|\n| 1 | earlier |\n";
  const items = [{ title: "First", file: "first.md" }, { title: "Second", file: "second.md" }];
  for (const path of [file, sequential]) { input(path, "first.md", first); input(path, "second.md", second); }
  const args = batch(file, items);
  const preview = await runJson(...args, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "4"], avoided: [{ id: 3, beforeItem: 2, item: 1, line: 1 }] } });
  expect((await runJson(...args, "--if-plan", preview.view.plan)).rc).toBe(0);
  for (const { title, file } of items) {
    expect((await runJson("new", sequential, "--title", title, "--body-file", join(dirname(sequential), file))).rc).toBe(0);
  }
  expect(read(file)).toEqual(read(sequential));
  expect(read(file).toString()).not.toContain("<!-- issuemd:skipped:");
});

test("auto new avoids exact unresolved collisions, not a distant or explicit external reference", async () => {
  const file = fixture();
  input(file, "first.md", "See #2 and #3.\n\nOther ledger #4.\n\nSee #90000.\n\n**Acceptance criteria**: done\n");
  expect((await runJson("new", file, "--title", "First", "--body-file", join(dirname(file), "first.md"))).view.id).toBe("1");
  const before = read(file);
  const line = before.toString().split("\n").indexOf("See #2 and #3.") + 1;
  const args = ["new", file, "--title", "Second"];
  const preview = await runJson(...args, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { id: "4", avoided: [{ id: 3, line }] } });
  expect(preview.view.diff).toContain("+<!-- issuemd:skipped: 2 -->");
  expect(preview.view.report).toContain(`unqualified reference at source L${line}`);
  expect(read(file)).toEqual(before);
  expect(await runJson(...args)).toMatchObject({ rc: 0, view: { id: "4", avoided: [{ id: 3, line }] } });
  const reclaim = await run(["new", file, "--id", "3", "--title", "Flag possible reuse", "--dry-run"]);
  expect(reclaim.code).toBe(0);
  expect(reclaim.stderr).toContain("W211");
});

test.skipIf(nativeWindows)("manifest has the same exact collision rule with an earlier item's original body line", async () => {
  const file = fixture(), sequential = fixture();
  const body = "\nSee #2 and #3.\n\nOther ledger #4.\n\nSee #90000.\n\n**Acceptance criteria**: done\n";
  for (const path of [file, sequential]) input(path, "first.md", body);
  const args = batch(file, [{ title: "First", file: "first.md" }, { title: "Second" }]);
  const preview = await runJson(...args, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "4"], avoided: [{ id: 3, beforeItem: 2, item: 1, line: 2 }] } });
  expect(preview.view.report).toContain("item 1 L2");
  expect((await runJson(...args, "--if-plan", preview.view.plan)).view.avoided).toEqual(preview.view.avoided);
  expect((await runJson("new", sequential, "--title", "First", "--body-file", join(dirname(sequential), "first.md"))).view.id).toBe("1");
  expect((await runJson("new", sequential, "--title", "Second")).view.id).toBe("4");
  expect(read(file)).toEqual(read(sequential));
});

test.skipIf(nativeWindows)("manifest provenance respects an appendix that comes before the issue bodies", async () => {
  const source = starter.replace("## Details\n\n## Appendix", "## Appendix\n\nSee #3.\n\n| # | Description |\n|---|---|\n| 2 | held |\n\n## Details");
  const file = fixture(source), sequential = fixture(source);
  const first = "**Acceptance criteria**: See #3.\n";
  const line = source.split("\n").indexOf("See #3.") + 1;
  const args = batch(file, [{ title: "First", file: "first.md" }, { title: "Second" }]);
  input(file, "first.md", first);
  input(sequential, "first.md", first);
  expect((await runJson("new", sequential, "--title", "First", "--body-file", join(dirname(sequential), "first.md"))).view.id).toBe("1");
  const single = await runJson("new", sequential, "--title", "Second", "--dry-run");
  expect(single).toMatchObject({ rc: 0, view: { id: "4", avoided: [{ id: 3, line: line + 2 }] } });
  const preview = await runJson(...args, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "4"], avoided: [{ id: 3, beforeItem: 2, line }] } });
  expect(preview.view.avoided[0].item).toBeUndefined();
});

test.skipIf(nativeWindows)("batch and sequential new preserve the same trailing blank bytes with a body section at EOF", async () => {
  const source = starter.slice(0, starter.indexOf("## 附录"));
  const file = fixture(source), sequential = fixture(source);
  const args = batch(file, [{ title: "First" }, { title: "Second" }]);
  const preview = await runJson(...args, "--dry-run");
  expect((await runJson(...args, "--if-plan", preview.view.plan)).rc).toBe(0);
  for (const title of ["First", "Second"]) expect((await runJson("new", sequential, "--title", title)).rc).toBe(0);
  expect(read(file).toString()).toBe(read(sequential).toString());
});

test.skipIf(nativeWindows)("an earlier item's explicit local reference reserves a number for later items", async () => {
  const file = fixture();
  input(file, "first.md", "见本台账 #2。\n\n**Acceptance criteria**: proof\n");
  const args = batch(file, [{ title: "First", file: "first.md" }, { title: "Second" }]);
  const preview = await runJson(...args, "--dry-run");
  expect(preview).toMatchObject({ rc: 0, view: { ids: ["1", "3"] } });
  expect((await runJson(...args, "--if-plan", preview.view.plan)).rc).toBe(0);
  expect(read(file).toString()).toContain("<!-- issuemd:skipped: 2 -->");
});

test.skipIf(nativeWindows).each([
  ["duplicate", "anything", { title: "First" }, /duplicate|already/i],
  ["unclosed comment", "<!-- keeps reading", { title: "Second", file: "invalid.md" }, /close|boundary|comment/i],
  ["own ID table citation", "| # | Description |\n|---|---|\n| 2 | not available |\n", { title: "Second", file: "invalid.md" }, /reserv|cited/i],
] as const)("%s in the second item refuses the whole write", async (_name, text, item, message) => {
  const file = fixture();
  input(file, "invalid.md", text);
  const before = read(file);
  const refused = await runJson(...batch(file, [{ title: "First" }, item, { title: "Third" }]), "--dry-run");
  expect([2, 3]).toContain(refused.rc);
  expect(refused.view.error).toMatch(/item 2/i);
  expect(refused.view.error).toMatch(message);
  expect(refused.view.nextCommand).toBeUndefined();
  expect(read(file)).toEqual(before);
});

test.skipIf(nativeWindows).each(["", " \t\n"])("a supplied blank manifest body (%j) names the batch recovery once and writes nothing", async (blank) => {
  const file = fixture();
  const before = read(file);
  input(file, "blank.md", blank);
  const args = batch(file, [{ title: "First" }, { title: "Second", file: "blank.md" }]);
  const plain = await run([...args, "--dry-run"]);
  const { rc, view } = await runJson(...args, "--dry-run");
  expect(plain.code).toBe(2);
  expect(rc).toBe(2);
  for (const message of [plain.stderr, view.error]) {
    expect(message).toContain(`item 2: file is empty (${Buffer.byteLength(blank)} bytes)`);
    expect(message).toContain("omit this item's file for a skeleton");
    expect(message).not.toContain("--allow-empty-body");
    expect(message.match(/nothing written/gu)).toHaveLength(1);
  }
  expect(view.nextCommand).toBeUndefined();
  expect(read(file)).toEqual(before);
  expect(existsSync(file.replace(/\.md$/u, ".archive.md"))).toBe(false);
  const skeleton = await runJson(...batch(file, [{ title: "First" }, { title: "Second" }]), "--dry-run");
  expect(skeleton).toMatchObject({ rc: 0, view: { ids: ["1", "2"], diff: expect.stringContaining("Acceptance criteria") } });
  expect(read(file)).toEqual(before);
});

test.skipIf(nativeWindows).each([
  ["bare carriage return", "first\rsecond", "file contains a bare CR"],
  ["unclosed code fence", "```\ntext\n", "file ends inside an unclosed code fence"],
] as const)("a %s in the supplied manifest body uses batch terminology and writes nothing", async (_name, body, expected) => {
  const file = fixture();
  const before = read(file);
  input(file, "invalid-body.md", body);
  const args = batch(file, [{ title: "First" }, { title: "Second", file: "invalid-body.md" }]);
  const result = await runJson(...args, "--dry-run");
  expect(result.rc).toBe(2);
  expect(result.view.error).toContain(`item 2: ${expected}`);
  expect(result.view.error).not.toContain("issuemd new:");
  expect(result.view.error.match(/nothing written/gu)).toHaveLength(1);
  expect(read(file)).toEqual(before);
  expect(existsSync(file.replace(/\.md$/u, ".archive.md"))).toBe(false);
});

test.skipIf(nativeWindows)("unknown close-note ownership blocks both single and batch allocation", async () => {
  const file = fixture(starter + "\n### 关闭复核记录（日期丢失）\n\n无法确认归属。\n");
  const original = read(file);
  expect((await runJson("new", file, "--title", "Single", "--dry-run")).rc).toBe(3);
  const preview = await runJson(...batch(file, [{ title: "First" }, { title: "Second" }]), "--dry-run");
  expect(preview).toMatchObject({ rc: 3, view: { error: expect.stringContaining("unknown close note owner") } });
  expect(read(file)).toEqual(original);
});

test.skipIf(nativeWindows)("changed body bytes and a newly appearing companion both expire the original preview", async () => {
  const file = fixture();
  const original = read(file);
  input(file, "draft.md", "**Acceptance criteria**: A\n");
  const args = batch(file, [{ title: "First", file: "draft.md" }, { title: "Second" }]);
  const preview = await runJson(...args, "--dry-run");
  expect(preview.rc).toBe(0);
  input(file, "draft.md", "**Acceptance criteria**: B\n");
  expect((await runJson(...args, "--if-plan", preview.view.plan)).rc).toBe(4);
  const regenerated = await runJson(...args, "--dry-run");
  expect(regenerated.rc).toBe(0);
  const moved = serializeArchiveFrame({ kind: "close-note", key: "2.1", date: "2026-12-17", payload: ["reserved history"] });
  input(file, "batch ledger.archive.md", `${ARCHIVE_HEADER(basename(file)).join("\n")}\n\n${moved.join("\n")}\n`);
  expect((await runJson(...args, "--if-plan", regenerated.view.plan)).rc).toBe(4);
  expect(read(file)).toEqual(original);
  const withCompanion = await runJson(...args, "--dry-run");
  expect(withCompanion).toMatchObject({ rc: 0, view: { ids: ["1", "3"] } });
  expect((await runJson(...args, "--if-plan", withCompanion.view.plan)).rc).toBe(0);
});

test.skipIf(nativeWindows).each(["input", "archive"] as const)("late %s drift after temporary-file sync refuses without replacing the ledger", async (drift) => {
  const file = fixture();
  const original = read(file);
  input(file, "draft.md", "**Acceptance criteria**: A\n");
  input(file, "alternate.md", "**Acceptance criteria**: B\n");
  const args = batch(file, [{ title: "First", file: "draft.md" }]);
  const preview = await runJson(...args, "--dry-run");
  expect(preview.rc).toBe(0);
  const previousEnv = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let fired = false;
  const hook = __setTestHook((stage) => {
    if (fired || stage !== "ledger-only-before-replace") return;
    fired = true;
    if (drift === "input") renameSync(join(dirname(file), "alternate.md"), join(dirname(file), "draft.md"));
    else input(file, "batch ledger.archive.md", ARCHIVE_HEADER(basename(file)).join("\n") + "\n");
  });
  try {
    const refused = await runJson(...args, "--if-plan", preview.view.plan);
    expect(fired).toBe(true);
    expect(refused).toMatchObject({ rc: 4, view: { ok: false } });
    expect(read(file)).toEqual(original);
  } finally {
    __setTestHook(hook);
    if (previousEnv === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previousEnv;
  }
});
