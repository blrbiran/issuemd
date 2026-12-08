import { expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { tempDir } from "../tests/kit.js";

// Round 36: smaller dogfood fixes (issuemd_dogfooding/issue-20261124.md).

const dir = tempDir("issuemd-r36-small-");
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, `${++seq}-${name}`); writeFileSync(p, text); return p; };
const ledger = () => write("L.md", template);

test("#206 a fenced heading-only close-note example can be written with new and body --append", async () => {
  const path = ledger();
  const body = write("b.md", "**现象**\n\n```text\n### 关闭复核记录 #191（2026-12-01）\n\nbody\n```\n\n**验收判据**\n- a\n");
  const created = await run(["new", path, "--title", "repro fence heading", "--body-file", body]);
  expect(created.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("### 关闭复核记录 #191（2026-12-01）\n\nbody");
  const more = write("m.md", "**复测记录**：\n\n```text\n### 关闭复核记录 #191（2026-12-01）\n\nbody\n```\n");
  expect((await run(["body", path, "1", "--append", "--body-file", more])).code).toBe(0);
  // Heading + marker examples still pass (#187).
  const framed = write("f.md", "**复测记录 2**：\n\n```text\n### 关闭复核记录 #1（2026-12-01）\n<!-- issuemd:close-note:v1 key=1.1 lines=1 -->\n```\n");
  expect((await run(["body", path, "1", "--append", "--body-file", framed])).code).toBe(0);
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.warnings.filter((w: { code: string }) => w.code === "W273")).toEqual([]);
});

test("#206 an unfenced heading-only frame is still refused at its own line", async () => {
  const path = ledger();
  const body = write("b.md", "**现象**\n\n### 关闭复核记录 #191（2026-12-01）\n\nbody\n");
  const created = await run(["new", path, "--title", "x", "--body-file", body]);
  expect(created.code).not.toBe(0);
});

test("#221 a note on a closed issue previews a plan and applies it once", async () => {
  const path = ledger();
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const preview = JSON.parse((await run(["close", path, "1", "--note", "n1", "--dry-run", "--json"])).stdout);
  expect(preview.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  const applied = await run(["close", path, "1", "--note", "n1", "--if-plan", preview.plan]);
  expect(applied.code).toBe(0);
  const again = await run(["close", path, "1", "--note", "n1", "--if-plan", preview.plan]);
  expect(again.code).toBe(4);
  expect(again.stderr.match(/no longer matches/g)?.length).toBe(1);
  const notes = JSON.parse((await run(["show", path, "1", "--json"])).stdout).closeNotes;
  expect(notes.length).toBe(1);
});

test("#216 a repeated label: show --label says which copy, every refusal names the round trip", async () => {
  const path = ledger();
  const body = write("b.md", "**复核记录**：first\n\n**复核记录**：second\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  const shown = await run(["show", path, "1", "--label", "复核记录"]);
  expect(shown.code).toBe(0);
  expect(shown.stderr).toContain("occurs 2 times in #1");
  expect(shown.stderr).toContain("showing the first");
  const json = JSON.parse((await run(["show", path, "1", "--label", "复核记录", "--json"])).stdout);
  expect(json.labelOccurrences.length).toBe(2);
  const refusals = [
    await run(["body", path, "1", "--drop-block", "复核记录", "--dry-run"]),
    await run(["body", path, "1", "--move-evidence", "复核记录", "--dry-run"]),
    await run(["body", path, "1", "--append", "--before", "复核记录", "--body-file", write("x.md", "**复测记录**：x\n")]),
  ];
  for (const refusal of refusals) {
    expect(refusal.code).toBe(2);
    expect(refusal.stderr).toContain('--relabel "复核记录" --to "NEW" --occurrence N');
    expect(refusal.stderr).not.toMatch(/rename one first|choose a unique label|edit the body instead/);
  }
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.warnings.find((w: { code: string }) => w.code === "W275").message).toContain('--relabel "复核记录" --to "NEW" --occurrence N');
});

test("#219 find searches moved-evidence and close-note frames under their owner id", async () => {
  const path = ledger();
  const body = write("b.md", "**背景**：p\n**取证**：ZZMOVED123 只在此段\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["body", path, "1", "--move-evidence", "取证"])).code).toBe(0);
  const moved = JSON.parse((await run(["find", path, "ZZMOVED123", "--json"])).stdout);
  expect(moved.matches.map((m: { id: string; where: string }) => [m.id, m.where])).toEqual([["1", "evidence"]]);
  expect(moved.scope.frames).toBe(1);
  expect(moved.scope.framesSkipped).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria-from-body", "--keep-body", "--note", "ZZNOTE123 conclusion"])).code).toBe(0);
  const noted = JSON.parse((await run(["find", path, "ZZNOTE123", "--json"])).stdout);
  expect(noted.matches.length).toBe(1);
  expect(noted.matches[0].id).toBe("1");
  expect(noted.matches[0].where).toBe("close-note");
  expect(readFileSync(path, "utf8").split("\n")[noted.matches[0].line - 1]).toContain("ZZNOTE123");
});

test("#214 section --drop takes '### TITLE' inside 附录 and refuses issuemd frames", async () => {
  const path = write("L.md", template.trimEnd() + "\n\n### 小节甲\n\n内容甲\n\n### 小节乙\n\n内容乙\n");
  const hint = await run(["section", path, "小节甲", "--drop", "--dry-run"]);
  expect(hint.code).toBe(1);
  expect(hint.stderr).toContain('pass "### 小节甲"');
  expect(hint.stderr).not.toContain("## ###");
  const dry = await run(["section", path, "### 小节甲", "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toMatch(/section "小节甲": L\d+–L\d+, \d+ lines, \d+ bytes/);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(dry.stderr)![1]!;
  expect((await run(["section", path, "### 小节甲", "--drop", "--if-unchanged", snapshot])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("小节甲");
  expect(text).toContain("### 小节乙\n\n内容乙");
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).errors).toEqual([]);
  const appendix = await run(["section", path, "附录", "--drop", "--dry-run"]);
  expect(appendix.code).toBe(2);
  expect(appendix.stderr).toContain("### TITLE");
});

test("#214 a duplicate H3 lists both lines; a close-note frame is refused", async () => {
  const path = write("L.md", template.trimEnd() + "\n\n### 同名\n\na\n\n### 同名\n\nb\n");
  const dup = await run(["section", path, "### 同名", "--drop", "--dry-run"]);
  expect(dup.code).toBe(2);
  expect(dup.stderr).toMatch(/occurs 2 times \(L\d+, L\d+\)/);
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  const noted = write("N.md", template);
  expect((await run(["new", noted, "--title", "t", "--body-file", body])).code).toBe(0);
  expect((await run(["close", noted, "1", "--status", "已修", "--criteria-from-body", "--drop-body", "--note", "n"])).code).toBe(0);
  const heading = readFileSync(noted, "utf8").split("\n").find((line) => line.startsWith("### 关闭复核记录"))!;
  const refused = await run(["section", noted, heading, "--drop", "--dry-run"]);
  expect(refused.code).toBe(2);
  // Round 40 §4: the refusal names the verbs that do move close notes.
  expect(refused.stderr).toContain("is a close note frame");
  expect(refused.stderr).toContain("--notes-to-archive --keep-latest N");
});

test("#212 the unconfirmed sync --criteria-items preview carries snapshot and nextCommand", async () => {
  const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const path = write("C.md", canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  const preview = JSON.parse((await run(["sync", path, "--criteria-items", "--json"])).stdout);
  expect(preview.ok).toBe(true); // #212/#233: a bare preview is the --dry-run envelope
  expect(preview.error).toBeUndefined();
  expect(preview.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(preview.ifUnchanged).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  expect(preview.nextCommand).toEndWith(`--confirm --if-unchanged ${preview.ifUnchanged}`);
  expect((preview.report.match(/record #2/g) ?? []).length).toBe(1);
  const dry = JSON.parse((await run(["sync", path, "--criteria-items", "--dry-run", "--json"])).stdout);
  expect(dry.snapshot).toBe(preview.snapshot);
  expect(dry.nextCommand).toContain(`--if-unchanged ${dry.snapshot}`);
  expect(dry.stdout).toBeUndefined();
  const applied = await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", preview.ifUnchanged]);
  expect(applied.code).toBe(0);
});

test("#209 manifest body errors carry one prefix and name the item file; inner issue headings are refused", async () => {
  const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const path = write("C.md", canonical);
  const bad = write("item2.md", "**现象**：x\n\n## heading not allowed\n");
  const m = write("m.json", JSON.stringify({ version: 1, items: [{ id: "2", file: bad }] }));
  const result = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr.match(/issuemd body --from-manifest/g)?.length).toBe(1);
  expect(result.stderr).not.toContain("--body-file");
  expect(result.stderr).toContain("item file");
  const single = await run(["body", path, "2", "--body-file", bad]);
  expect(single.stderr).toContain("issuemd body: --body-file may not contain a top-level heading");
  const inner = write("inner.md", "**现象**：x\n\n### Issue 9: other\n\ny\n");
  const refused = await run(["body", path, "2", "--body-file", inner]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("contains an issue heading at input L3");
});

test("#208 find rebuilds the whole single-dash pattern", async () => {
  const path = ledger();
  const result = await run(["find", path, "-file"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("-- '-file'");
  expect((await run(["find", path, "--file"])).stderr).toContain("-- '--file'");
});

test("#226 --body and inline text on body/new name --body-file -, never exit 0", async () => {
  const path = ledger();
  const body = write("b.md", "**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t", "--body-file", body])).code).toBe(0);
  const unknown = await run(["body", path, "1", "--append", "--body", "x"]);
  expect(unknown.code).toBe(2);
  expect(unknown.stderr).toContain("--body-file -");
  expect(unknown.stderr).not.toContain("place it at the end");
  const inline = await run(["body", path, "1", "--append", "--", "inline note"]);
  expect(inline.code).toBe(2);
  expect(inline.stderr).toContain("takes no inline text");
  const json = await run(["body", path, "1", "--append", "--json", "--", "inline note"]);
  expect(JSON.parse(json.stdout).ok).toBe(false);
  const created = await run(["new", path, "--title", "t2", "--", "inline"]);
  expect(created.code).toBe(2);
  expect(created.stderr).toContain("takes no inline text");
});

test("#223 list --json --with-body is compact by default; --fields opts views back in", async () => {
  const path = ledger();
  const body = write("b.md", "前言一行\n\n**背景**：p\n\n**验收判据**\n- 甲\n- 乙\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  const compact = JSON.parse((await run(["list", path, "--json", "--with-body"])).stdout).issues[0];
  expect(compact.body.content).toContain("**背景**：p");
  expect(compact.body.text).toBeUndefined();
  expect(compact.criteriaItems).toEqual(["甲", "乙"]);
  for (const key of ["labels", "labelBlocks", "criteriaBlocks", "preamble"]) expect(compact[key]).toBeUndefined();
  const some = JSON.parse((await run(["list", path, "--json", "--with-body", "--fields", "labelBlocks,bodyText"])).stdout).issues[0];
  expect(some.labelBlocks["背景"]).toEqual(["**背景**：p"]);
  expect(some.body.text).toContain("### Issue 1:");
  expect(some.labels).toBeUndefined();
  const all = JSON.parse((await run(["list", path, "--json", "--with-body", "--fields", "all"])).stdout).issues[0];
  const shown = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(all.labels).toEqual(shown.labels);
  expect((await run(["list", path, "--json", "--with-body", "--fields", "nope"])).code).toBe(2);
  expect((await run(["list", path, "--json", "--fields", "labels"])).code).toBe(2);
});

// The skill is SKILL.md (the core, loaded whole) plus references/*.md (loaded
// per task; #224). These tests read every file of the skill directory.
const skillDir = new URL("../skills/issuemd/", import.meta.url);
const skillFiles = (): Array<{ name: string; text: string }> => [
  { name: "SKILL.md", text: readFileSync(new URL("SKILL.md", skillDir), "utf8") },
  ...readdirSync(new URL("references/", skillDir)).filter((name) => name.endsWith(".md")).sort()
    .map((name) => ({ name: `references/${name}`, text: readFileSync(new URL(`references/${name}`, skillDir), "utf8") })),
];

test("#207 SKILL and --help list exactly the advisory set", async () => {
  const { STRICT_EXEMPT_WARNINGS } = await import("./ledger-check.js");
  const expected = [...STRICT_EXEMPT_WARNINGS].sort();
  // Every place the skill spells the advisory list must agree, and the core
  // file and the check-codes reference must each spell it.
  const lists = skillFiles().flatMap(({ name, text }) =>
    [...text.matchAll(/except ((?:W\d+\/?)+) \(advisory\)/g)].map((m) => ({ name, codes: m[1]!.split("/").sort() })));
  expect(lists.map(({ name }) => name)).toContain("SKILL.md");
  expect(lists.map(({ name }) => name)).toContain("references/check-codes.md");
  for (const { codes } of lists) expect(codes).toEqual(expected);
  const help = (await run(["check", "--help"])).stdout;
  const inHelp = /advisory set \(([^)]*)\)/.exec(help)?.[1]?.split(", ").sort();
  expect(inHelp).toEqual(expected);
});

test("#224 no skill line runs past 1,000 characters", () => {
  const long = skillFiles().flatMap(({ name, text }) => text.split("\n")
    .map((line, index) => ({ name, line: index + 1, length: [...line].length })).filter(({ length }) => length > 1000));
  expect(long).toEqual([]);
});

test("#224 SKILL.md is a small core that says how to load it and indexes every reference", () => {
  const core = readFileSync(new URL("SKILL.md", skillDir));
  expect(core.byteLength).toBeLessThanOrEqual(8_000);
  const text = core.toString("utf8");
  expect(text).toMatch(/^name: issuemd$/m);
  expect(text).toContain("How to load this skill");
  // The quick reference maps tasks to a reference file.
  const quick = text.slice(text.indexOf("## Quick reference"), text.indexOf("## Reference index"));
  expect(quick).toMatch(/\| `references\/[a-z-]+\.md` \|/);
  const linked = new Set([...text.matchAll(/references\/([a-z-]+\.md)/g)].map((m) => m[1]));
  const present = readdirSync(new URL("references/", skillDir)).filter((name) => name.endsWith(".md"));
  expect([...linked].sort()).toEqual(present.sort());
  // The non-negotiable rules stay in the core, not in a reference.
  for (const phrase of ["never hand-edit", "--if-unchanged S", "--if-plan TOKEN", "Commit the archive file with the ledger", "issuemd check FILE"]) {
    expect(text).toContain(phrase);
  }
});

test("#224 a new + close task needs at most 8 KB of skill reading (round 38)", () => {
  const short = readFileSync(new URL("references/new-and-close.md", skillDir));
  expect(short.byteLength).toBeLessThanOrEqual(2_000);
  const core = readFileSync(new URL("SKILL.md", skillDir));
  expect(core.byteLength + short.byteLength).toBeLessThanOrEqual(8_192);
  const text = core.toString("utf8");
  const index = text.slice(text.indexOf("## Reference index"));
  expect(index).toContain("[references/new-and-close.md](references/new-and-close.md)");
  // The quick reference routes both halves of the task to the short file.
  for (const task of ["| New issue |", "| Close |"]) {
    const row = text.split("\n").find((line) => line.startsWith(task));
    expect(row).toContain("`references/new-and-close.md`");
  }
  // The short path keeps the safety steps: preview, apply what was reviewed, commit the archive, verify.
  const body = short.toString("utf8");
  for (const phrase of ["--body-file", "--dry-run", "--if-unchanged S", "<stem>.archive.md", "commit", "issuemd check FILE"]) {
    expect(body).toContain(phrase);
  }
});

test("#224 every issuemd command the skill names exists in --help", async () => {
  const help = (await run(["--help"])).stdout;
  const commands = new Set([...help.matchAll(/^  issuemd ([a-z]+)/gm)].map((m) => m[1]));
  expect(commands.size).toBeGreaterThan(15);
  const unknown: string[] = [];
  for (const { name, text } of skillFiles()) {
    const code = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```|`([^`\n]+)`/g)].map((m) => m[1] ?? m[2] ?? "");
    for (const snippet of code) {
      for (const m of snippet.matchAll(/(?:^|[\s($=])issuemd ([a-z][a-z-]*)/gm)) {
        if (!commands.has(m[1])) unknown.push(`${name}: issuemd ${m[1]}`);
      }
    }
  }
  expect(unknown).toEqual([]);
});
