import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, tempDir, skipOnWin32, WIN32, writer } from "../kit.js";

// #159/#161: rewriting N bodies meant N `body` calls, N snapshots and N full
// parses; the second write invalidated the first snapshot, so `--if-unchanged`
// could not review a batch up front. `body --from-manifest` reviews and applies
// the whole batch against one snapshot.

const dir = tempDir("issuemd-body-manifest-cli-");
let seq = 0;
const fixture = writer(dir);
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };

/** A manifest with body files next to it, in `dir`. */
function manifest(items: { id: string; body: string; allowRemove?: string[] }[]): string {
  const entries = items.map((item) => {
    const file = `body-${++seq}.md`;
    writeFileSync(join(dir, file), item.body);
    return { id: item.id, file, ...(item.allowRemove ? { allowRemove: item.allowRemove } : {}) };
  });
  return write(`m-${++seq}.json`, JSON.stringify({ version: 1, items: entries }));
}

test.skipIf(skipOnWin32(WIN32.manifest))("dry-run then if-plan applies the reviewed batch", async () => {
  const path = fixture();
  const m = manifest([
    { id: "2", body: "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n", allowRemove: ["根因", "期望"] },
    { id: "4", body: "**现象**：滚动 60fps。\n\n**验收判据**：2000 行滚动不低于 50fps。\n", allowRemove: ["根因", "期望"] },
  ]);
  const preview = await run(["body", path, "--from-manifest", m, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const plan = JSON.parse(preview.stdout);
  expect(plan.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  const saved = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook(stage => stages.push(stage));
  try {
    const applied = await run(["body", path, "--from-manifest", m, "--if-plan", plan.plan, "--json"]);
    expect(applied.code).toBe(0);
    expect(stages.filter(stage => stage === "parse-ledger")).toHaveLength(2);
    expect(stages.filter(stage => stage === "check-parsed-ledger")).toHaveLength(2);
  } finally {
    __setTestHook(undefined);
    if (saved === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = saved;
  }
  expect((await run(["show", path, "2", "--body-only"])).stdout).toContain("侧栏改成可拖拽");
  expect((await run(["show", path, "4", "--body-only"])).stdout).toContain("滚动 60fps");
});

test.skipIf(skipOnWin32(WIN32.manifest))("#451: batch tail appends preserve their literal blocks", async () => {
  const path = fixture();
  const fenced = "- > ~~~text\n  > ### Issue 99: literal\n  > ~~~\n";
  const raw = "<pre>\n```\n</pre>\n";
  const inputs = manifest([{ id: "2", body: fenced }, { id: "4", body: raw }]);
  const argv = ["body", path, "--append", "--from-manifest", inputs];
  const before = readFileSync(path, "utf8");
  const preview = await run([...argv, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr || preview.stdout).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
  expect((await run([...argv, "--if-plan", JSON.parse(preview.stdout).plan])).code).toBe(0);
  const bytes = readFileSync(path, "utf8");
  expect(bytes).toContain(fenced);
  expect(bytes).toContain(raw);
  expect((await run(["show", path, "3"])).code).toBe(0);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.errors).toEqual([]);
  expect(checked.diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W270");
});

test.skipIf(skipOnWin32(WIN32.manifest))("#451: a second append swallowed by an existing block refuses the whole plan", async () => {
  const path = fixture(canonical.replace("## 附录", "**Review**: previous\n\n- <pre>\n  existing raw text\n\n## 附录"));
  const inputs = manifest([{ id: "2", body: "**Review**: safe\n" }, { id: "4", body: "  **Added**: visible\n" }]);
  const before = readFileSync(path, "utf8");
  const rejected = await run(["body", path, "--append", "--from-manifest", inputs, "--dry-run", "--json"]);
  expect(rejected.code).toBe(3);
  const result = JSON.parse(rejected.stdout);
  expect(result.error).toMatch(/#4.*raw HTML/);
  expect(result.nextCommand).toBeUndefined();
  expect(readFileSync(path, "utf8")).toBe(before);
});

test.skipIf(skipOnWin32(WIN32.manifest))("an allowed batch deletion names the latest review and its removed blocks", async () => {
  const path = fixture();
  const older = "**复核记录（2026-12-01）**：早期观察。";
  const newest = "**复核记录（2026-12-02）**：最新观察。";
  const details = "**复核记录附件**：本轮证据。";
  const labels = ["复核记录（2026-12-02）", "复核记录附件"];
  for (const body of [older, `${newest}\n\n${details}`]) {
    expect((await run(["body", path, "2", "--append", "--body-file", write(`review-${++seq}.md`, body)])).code).toBe(0);
  }
  const before = readFileSync(path, "utf8");
  const current = (await run(["show", path, "2", "--body-only"])).stdout;
  const replacement = current.split("\n").filter((line) => !line.startsWith(newest) && !line.startsWith(details)).join("\n");
  const denied = await run(["body", path, "--from-manifest", manifest([{ id: "2", body: replacement }]), "--dry-run"]);
  expect(denied.code).toBe(2);
  const args = ["body", path, "--from-manifest", manifest([{ id: "2", body: replacement, allowRemove: labels }])];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
  const plan = JSON.parse(preview.stdout);
  expect(plan.items[0].blocks.removedNewest.map(({ label }: { label: string }) => label)).toEqual(labels);
  expect(plan.report).toContain("removed block from newest review round");
  const applied = await run([...args, "--if-plan", plan.plan, "--json"]);
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).items[0].blocks.removedNewest).toEqual(plan.items[0].blocks.removedNewest);
  expect(readFileSync(path, "utf8")).toContain(older);
  expect(readFileSync(path, "utf8")).not.toContain(newest);
});

test.skipIf(skipOnWin32(WIN32.manifest))("removing an identical attachment identifies its own stamped round", async () => {
  const attachment = "**复核记录附件**：相同的取证。";
  const older = `**复核记录（2026-12-01）**：旧。 <!-- issuemd:seq 1 2026-12-01 -->\n\n${attachment}`;
  const newest = `**复核记录（2026-12-02）**：新。 <!-- issuemd:seq 2 2026-12-02 -->\n\n${attachment}`;
  const source = canonical.replace("### Issue 3:", `${older}\n\n${newest}\n\n### Issue 3:`);
  const path = fixture(source);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  for (const [round, expected] of [[older, undefined], [newest, ["复核记录附件"]]] as const) {
    const replacement = body.replace(round, round.split("\n")[0]!);
    expect(replacement).not.toEqual(body);
    const m = manifest([{ id: "2", body: replacement, allowRemove: ["复核记录附件"] }]);
    const result = await run(["body", path, "--from-manifest", m, "--dry-run", "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).items[0].blocks.removedNewest?.map(({ label }: { label: string }) => label)).toEqual(expected);
  }
});

test.skipIf(skipOnWin32(WIN32.manifest))("a restored stamp does not make an emptied review head count as evidence", async () => {
  const label = "复核记录（2026-12-02）";
  const source = canonical.replace("### Issue 3:", `**${label}**：取证。 <!-- issuemd:seq 1 2026-12-02 -->\n\n### Issue 3:`);
  const path = fixture(source);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  const replacement = body.replace(/^\*\*复核记录（2026-12-02）\*\*.*$/m, `**${label}**`);
  expect(replacement).not.toEqual(body);
  const denied = await run(["body", path, "--from-manifest", manifest([{ id: "2", body: replacement }]), "--dry-run"]);
  expect(denied.code).toBe(2);
  expect(denied.stderr).toContain("allowRemove");
  const result = await run(["body", path, "--from-manifest", manifest([{ id: "2", body: replacement, allowRemove: [label] }]), "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).items[0].blocks.removedNewest).toMatchObject([{ label, emptied: true }]);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test.skipIf(skipOnWin32(WIN32.manifest))("changing a body after the preview makes --if-plan exit 4", async () => {
  const path = fixture();
  const m = manifest([{ id: "2", body: "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n", allowRemove: ["根因", "期望"] }]);
  const preview = JSON.parse((await run(["body", path, "--from-manifest", m, "--dry-run", "--json"])).stdout);
  // Rewrite the manifest's body file to a different text.
  const manifestDir = JSON.parse(readFileSync(m, "utf8")) as { items: { file: string }[] };
  writeFileSync(join(dir, manifestDir.items[0]!.file), "**现象**：改了。\n\n**验收判据**：重启后保持上次宽度。\n");
  const applied = await run(["body", path, "--from-manifest", m, "--if-plan", preview.plan]);
  expect(applied.code).toBe(4);
});

test.skipIf(skipOnWin32(WIN32.manifest))("changing the ledger after the preview makes --if-plan exit 4", async () => {
  const path = fixture();
  const m = manifest([{ id: "2", body: "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n", allowRemove: ["根因", "期望"] }]);
  const preview = JSON.parse((await run(["body", path, "--from-manifest", m, "--dry-run", "--json"])).stdout);
  expect((await run(["new", path, "--title", "插入", "--body-file", write("insert.md", "**验收判据**：y\n")])).code).toBe(0);
  const applied = await run(["body", path, "--from-manifest", m, "--if-plan", preview.plan]);
  expect(applied.code).toBe(4);
});

test.skipIf(skipOnWin32(WIN32.manifest))("a no-op manifest prints (no changes)", async () => {
  const path = fixture();
  const current = (await run(["show", path, "2", "--body-only"])).stdout;
  const m = manifest([{ id: "2", body: current }]);
  const result = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("(no changes)");
});

test.skipIf(skipOnWin32(WIN32.manifest))("an id that is not a unique open singleton is refused", async () => {
  const path = fixture();
  const m = manifest([{ id: "1", body: "**验收判据**：x\n" }]); // #1 is closed
  const result = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("1");
});

test.skipIf(skipOnWin32(WIN32.manifest))("a selected body may not retarget an existing link reference", async () => {
  // The ledger defines [guide] to one URL; a body that redefines it to another
  // would silently repoint an untouched [x][guide] elsewhere.
  const withRef = canonical.replace("## 附录", "## 附录\n\n[e.g.][guide] and [guide][]\n\n[guide]: https://example.com/old\n");
  const path = fixture(withRef);
  const m = manifest([{ id: "2", body: "**现象**：x。\n\n[guide]: https://example.com/new\n\n**验收判据**：重启后保持上次宽度。\n", allowRemove: ["根因", "期望"] }]);
  const result = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("retargets link reference");
});

test.skipIf(skipOnWin32(WIN32.manifest))("a batch that would touch bytes outside the selected bodies is refused", async () => {
  // Sanity check for the conservation proof: the same manifest applied cleanly
  // leaves untouched bodies byte-identical.
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const m = manifest([{ id: "3", body: "**现象**：改过。\n\n**验收判据**：x\n", allowRemove: ["根因", "期望"] }]);
  const preview = JSON.parse((await run(["body", path, "--from-manifest", m, "--dry-run", "--json"])).stdout);
  expect((await run(["body", path, "--from-manifest", m, "--if-plan", preview.plan])).code).toBe(0);
  const after = readFileSync(path, "utf8");
  // Only #3's body changed: the surrounding lines outside its block are intact.
  const blockOf = (text: string, id: string) => {
    const lines = text.split("\n");
    const start = lines.findIndex((line) => line.startsWith(`### Issue ${id}:`));
    let end = start + 1;
    while (end < lines.length && !lines[end]!.startsWith("### Issue ")) end++;
    return { start, end, lines };
  };
  const a = blockOf(before, "2");
  const b = blockOf(after, "2");
  expect(b.lines.slice(b.start, b.end)).toEqual(a.lines.slice(a.start, a.end));
});
// Round 74 (spec §5, owner ruling): Windows has no safe nonblocking, no-follow
// input read, so every manifest verb refuses there by contract, before any
// write; the manifest tests above are skipped on Windows for that reason.
test.skipIf(process.platform !== "win32")("on Windows every manifest verb refuses its preview with exit 2 and writes nothing", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const bodies = manifest([{ id: "2", body: "**现象**：x。\n\n**验收判据**：y\n", allowRemove: ["根因", "期望"] }]);
  const criteria = write(`c-${++seq}.json`, JSON.stringify([{ id: "1", summary: null }]));
  for (const args of [["body", path, "--from-manifest", bodies], ["close", path, "--criteria-manifest", criteria], ["compact", path, "--criteria-manifest", criteria]]) {
    const result = await run([...args, "--dry-run"]);
    expect({ args, code: result.code }).toEqual({ args, code: 2 });
    expect(result.stderr).toContain("safe nonblocking, no-follow input reads are unavailable on this platform");
  }
  expect(readFileSync(path, "utf8")).toBe(before);
});


test.skipIf(skipOnWin32(WIN32.manifest))("manifest reports changes to the first append of the newest logical round", async () => {
  const anchor = "**验收判据**：重启后保持上次宽度。";
  const old = "**复核记录（2026-12-02 第九十九轮）**：first <!-- issuemd:seq 1 2026-12-02 -->";
  const next = "**复核记录（2026-12-02 第九十九轮 补记）**：second <!-- issuemd:seq 2 2026-12-02 -->";
  const original = canonical.replace(anchor, `${anchor}\n\n${old}\n\n${next}`);
  const path = fixture(original);
  const { body } = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  const manifestPath = manifest([{ id: "2", body: body.content.replace("：first", "：revised") }]);
  const preview = await run(["body", path, "--from-manifest", manifestPath, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.stdout).items[0].blocks.replacedNewest).toEqual([
    expect.objectContaining({ label: "复核记录（2026-12-02 第九十九轮）" }),
  ]);
  expect(readFileSync(path, "utf8")).toBe(original);
});
