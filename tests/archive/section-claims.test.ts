import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";

import { sectionPointers } from "../../src/compaction.js";
import { locateSection } from "../../src/drop.js";
import { APPENDIX_AUTO, archiveEnvelopeDiagnostics, archiveInventory, inPlaceMarkers, locateArchivePayload, parseLedger, structuralView } from "../../src/ledger.js";

import { sectionClaimInventory as inventory } from "../../src/section-claims.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";
import { serializeCloseNote, serializeKeptBodyV3 } from "../zh.js";

const key = "s-0123456789ab";
const sha256 = "a".repeat(64);
const slot = `### 已退休小节 <!-- issuemd:section-retired:v1 key=${key} sha256=${sha256} -->`;
const marker = (digit: string, id = key) => `<!-- issuemd:archived kind=section key=${id} sha256=${digit.repeat(16)} -->`;
const label = "**外移记录**：历史内容";
const backup = "### #1 登录页闪烁（已关闭，正文保留）";
const end = "<!-- issuemd:kept-body:end -->";
const fixture = writerInDirs(tempDir("issuemd-section-claims-"));
const appendix = (...lines: string[]) => `${canonical.trimEnd()}\n\n${lines.join("\n")}\n`;
const lineOf = (ledger: ReturnType<typeof parseLedger>, text: string) => ledger.lines.indexOf(text) + 1;

const candidateOf = (ledger: ReturnType<typeof parseLedger>) => structuralView(ledger.lines, ledger.finalNewline);

function kept(ledger: ReturnType<typeof parseLedger>) {
  const { archives, masks } = archiveInventory(ledger);
  expect(archives.map(({ id }) => id)).toEqual(["1"]);
  const { range } = locateArchivePayload(ledger, archives[0]!.section, masks);
  expect(range).toBeDefined();
  return { ...range!, payload: ledger.lines.slice(range!.start - 1, range!.end) };
}

test("countedPayloadMasksProvisionalH2AndManagedH3", () => {
  const payload = ["# Pasted root", "## 附录", "### Pasted subsection", slot, "### Example <!-- issuemd:section-retired:v9", marker("d")];
  const ledger = parseLedger(appendix("### Before", "ordinary", ...serializeKeptBodyV3("1", "登录页闪烁", payload), "### After", "ordinary"));
  for (const view of [ledger, candidateOf(ledger)]) {
    const physical = archiveInventory(view);
    expect(physical.appendices).toHaveLength(1);
    expect(kept(view)).toMatchObject({ version: "v3", payload, finalNewline: false });
    const facts = inventory(view);
    expect(facts.slots).toEqual([]);
    expect(facts.boundaries.filter(({ line }) => line > lineOf(view, "### Before")).map(({ raw }) => raw))
      .toEqual([backup, "### After"]);
    expect(facts.pointers).toMatchObject([{ key, line: lineOf(view, marker("d")), status: "frozen" }]);
    expect(locateSection(view, "### Before")).toMatchObject({ to: lineOf(view, backup) });
    expect(locateSection(view, "### After")).toMatchObject({ from: lineOf(view, "### After"), to: view.lines.length + 1 });
  }
});

test("a v3 payload can end in its own unterminated retirement example", () => {
  const payload = ["## 附录", "### Pasted", slot.slice(0, -4)];
  const ledger = parseLedger(appendix(...serializeKeptBodyV3("1", "登录页闪烁", payload), "### After", "ordinary"));
  for (const view of [ledger, candidateOf(ledger)]) {
    expect(archiveInventory(view).appendices).toHaveLength(1);
    expect(inventory(view).slots).toEqual([]);
    expect(kept(view)).toMatchObject({ payload, framingEnd: lineOf(view, end), finalNewline: false });
    expect(archiveEnvelopeDiagnostics(view).map(({ code }) => code)).not.toContain("W269");
    expect(locateSection(view, "### After")).toMatchObject({ from: lineOf(view, "### After") });
  }
});

test("a closed retirement example does not hide the actual opener on the v3 tail line", () => {
  const payload = ["Kept prose", `${slot} ${slot.slice(slot.indexOf("<!--"), -4)}`];
  const ledger = parseLedger(appendix(...serializeKeptBodyV3("1", "登录页闪烁", payload), "### After", "ordinary"));
  for (const view of [ledger, candidateOf(ledger)]) {
    expect(kept(view)).toMatchObject({ payload, framingEnd: lineOf(view, end) });
    expect(inventory(view).slots).toEqual([]);
    expect(archiveEnvelopeDiagnostics(view)).toEqual([]);
  }
});

test("an inline code example cannot mask a later exposed retirement opener", () => {
  const comment = slot.slice(slot.indexOf("<!--"));
  const raw = `### Literal \`${comment}\` ${comment}`;
  const ledger = parseLedger(appendix(raw, "### Later", "Ordinary prose"));
  for (const view of [ledger, candidateOf(ledger)]) {
    const [record] = inventory(view).slots;
    expect(record?.line).toBe(lineOf(view, raw));
    expect(record?.problem?.reason).toContain("malformed");
  }
});

test("invalid v3 count cannot use an unframed end example to release a later slot", () => {
  const framed = serializeKeptBodyV3("1", "登录页闪烁", ["An inline example follows", end, "More payload", slot]);
  for (const count of ["0", "unknown"]) {
    const broken = framed.map((text) => text.replace("kept-body:lines:4", `kept-body:lines:${count}`));
    const ledger = parseLedger(appendix(...broken.slice(0, -1), "### Next", "ordinary"));
    for (const view of [ledger, candidateOf(ledger)]) {
      const line = lineOf(view, slot);
      expect(inventory(view).slots).toMatchObject([{ line, problem: { line, reason: expect.stringMatching(/kept-body/) } }]);
      expect(inventory(view).slots[0]?.identity).toBeUndefined();
    }
  }
});

test("uncertainCountedExtentRefusesBoundary", () => {
  const framed = serializeKeptBodyV3("1", "登录页闪烁", ["payload", slot]);
  const misplaced = [...framed.slice(0, -1), "### Pasted H3", end];
  const wrongCount = framed.map((text) => text.includes("kept-body:lines:2") ? text.replace(":2", ":1") : text);
  const v2 = [backup, "<!-- issuemd:kept-body:v2 -->", "<!-- issuemd:kept-body:start -->", "old prose", slot, end];
  for (const broken of [wrongCount, misplaced, framed.map((text) => text === end ? "not a terminator" : text), v2]) {
    const ledger = parseLedger(appendix(...broken, "## Custom", "### Unrelated"));
    const expected = lineOf(ledger, slot);
    for (const view of [ledger, candidateOf(ledger)]) {
      expect(inventory(view).slots).toMatchObject([{ line: expected, problem: { line: expected, reason: expect.stringMatching(/kept-body/) } }]);
      expect(inventory(view).slots[0]?.identity).toBeUndefined();
      expect(locateSection(view, "Custom")).toMatchObject({ title: "Custom" });
    }
  }
});

test("an earlier disjointness claim cannot shrink an overlapping uncertain envelope", () => {
  const broken = [backup, "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->", "<!-- issuemd:kept-body:lines:100 -->"];
  const nested = [...broken.map((text) => text === backup ? text.replace("#1", "#2") : text.replace(":100", ":0")), "", "not the end", end];
  const ledger = parseLedger(appendix(...broken, ...nested, "", slot, "### Later"));
  expect(inventory(ledger).slots).toMatchObject([{ line: lineOf(ledger, slot), problem: { reason: expect.stringMatching(/kept-body/) } }]);
  expect(inventory(ledger).slots[0]?.identity).toBeUndefined();
});

test("disputed v3 coverage preserves historical pointer suppression", () => {
  const payload = ["### Pasted", label, marker("1"), slot, "<!--"];
  const ledger = parseLedger(appendix(...serializeKeptBodyV3("1", "登录页闪烁", payload)));
  expect(inPlaceMarkers(ledger)).toMatchObject([{ line: lineOf(ledger, marker("1")), inKeptBody: true }]);
  expect(inventory(ledger).pointers).toMatchObject([{ status: "legacy", reason: expect.stringMatching(/kept-body/) }]);
  expect(inventory(ledger).slots).toMatchObject([{ problem: { line: lineOf(ledger, slot), reason: expect.stringMatching(/hidden tail/) } }]);
});

test("managedH3ClipsLegacyKeptBodyLikeOriginal", () => {
  const masked = ["~~~md", slot, "### literal", "~~~"];
  for (const header of [[], ["<!-- issuemd:kept-body:v2 -->", "<!-- issuemd:kept-body:start -->"]]) {
    const payload = ["old prose", ...masked, ""];
    const framing = [backup, ...header, ...payload, ...(header.length ? [end, ""] : [])];
    const old = parseLedger(appendix("### Before", "ordinary", ...framing, "### Original", "", "### After", "more"));
    const retired = parseLedger(appendix("### Before", "ordinary", ...framing, slot, "", "### After", "more"));
    expect(kept(old)).toMatchObject({ payload, finalNewline: true, framingEnd: lineOf(old, header.length ? end : "### Original") - (header.length ? 0 : 1) });
    for (const view of [retired, candidateOf(retired)]) {
      expect(kept(view)).toEqual(kept(old));
      const facts = inventory(view);
      expect(facts.slots).toMatchObject([{
        line: lineOf(old, "### Original"), raw: slot,
        span: { start: lineOf(old, "### Original"), end: lineOf(old, "### After") },
        previous: { raw: backup }, next: { raw: "### After" }, appendix: { raw: "## 附录" }, identity: { key, sha256 },
      }]);
      expect(locateSection(view, "### Before")).toEqual(locateSection(old, "### Before"));
      expect(locateSection(view, "### After")).toEqual(locateSection(old, "### After"));
      expect(inventory({ ...view })).toBe(facts);
    }
  }
});

test("visibleMalformedOpenerSurvivesItsOwnComment", () => {
  for (const raw of [slot.slice(0, -4), slot.replace(":v1", ":v2"), `  ${slot}`, `    ${slot}`, `${slot} `, slot.replace("已退休小节", "Other")]) {
    const ledger = parseLedger(appendix("### Before", "ordinary", raw, ""));
    const line = lineOf(ledger, raw);
    expect(locateSection(ledger, "### Before")).toMatchObject({ to: line });
    for (const view of [ledger, candidateOf(ledger)]) {
      expect(inventory(view).slots).toMatchObject([{ raw, line, problem: { line, reason: expect.any(String) } }]);
      expect(inventory(view).slots[0]?.identity).toBeUndefined();
    }
  }
});

test("literalAndManagedRangeExamplesNeverOwnASlot", () => {
  const criteria = ["### 关闭判据记录 #1（2026-12-15）", "<!-- issuemd:criteria-items:v1 id=1 cell=0123456789abcdef lines=1 -->", "~~~", slot, "~~~", "<!-- issuemd:criteria-items:end -->"];
  const sources = [
    ["~~~md", slot, "~~~"], ["<pre>", slot, "</pre>"], ["<!-- example", slot, "-->"],
    ["A quoted value starts `here", slot, "and ends here`."],
    ["A quoted value starts `here", slot.slice(0, -4), "and ends here`."],
    serializeCloseNote("1", "2026-12-15", 1, [slot]), criteria,
    ["### Evidence from Issue #1", "", "~~~", slot, "~~~"],
    serializeKeptBodyV3("1", "登录页闪烁", [slot]),
  ];
  for (const lines of sources) {
    const ledger = parseLedger(appendix(...lines, "", "### Real", "ordinary"));
    expect(inventory(ledger).slots).toEqual([]);
    expect(locateSection(ledger, "### Real")).toMatchObject({ from: lineOf(ledger, "### Real") });
  }
});

test("bareOrOutsideAppendixMarkerCannotAuthorizeRestore", () => {
  const bare = slot.slice(slot.indexOf("<!--"));
  for (const source of [appendix("## Other", slot), appendix(slot, "#### Child"), appendix(slot, "foreign prose")]) {
    const ledger = parseLedger(source);
    expect(inventory(ledger).slots).toMatchObject([{ line: lineOf(ledger, slot), problem: { reason: expect.any(String) } }]);
    expect(inventory(ledger).slots[0]?.identity).toBeUndefined();
  }
  expect(inventory(parseLedger(appendix(bare))).slots).toEqual([]);
  // Round 14 §2.1: a second 附录 after it does not make the slot a problem;
  // the duplicate is W266's, and writes refuse at commit.
  const duplicated = parseLedger(appendix(slot, "## 附录"));
  expect(inventory(duplicated).slots).toMatchObject([{ line: lineOf(duplicated, slot) }]);
  expect(inventory(duplicated).slots[0]?.problem).toBeUndefined();
  expect(inventory(duplicated).slots[0]?.identity).toBeDefined();
});

test("wholeSectionBlockSharesOnlyAdjacentCompatibleLabel", () => {
  const ledger = parseLedger(appendix("### Source", label, marker("1"), marker("2"), " \t", label, marker("3"), "", marker("4"),
    "### Naked", marker("5"), "### Hidden label", "<!-- quote", `${label} -->`, marker("6"),
    "### Child", "#### Nested", label, marker("7"),
    "### Borrowed", label, marker("8"), marker("9", "s-abababababab"),
    "## Custom", label, marker("a")));
  const facts = inventory(ledger);
  expect(facts.pointers.map(({ sha16, status, labelLine }) => [sha16[0], status, labelLine && ledger.lines[labelLine - 1]])).toEqual([
    ["1", "whole", label], ["2", "whole", label], ["3", "whole", label],
    ["4", "legacy", undefined], ["5", "legacy", undefined], ["6", "legacy", undefined],
    ["7", "legacy", undefined], ["8", "whole", label], ["9", "legacy", undefined], ["a", "whole", label],
  ]);
  expect(facts.pointers.at(-1)?.owner).toMatchObject({ line: lineOf(ledger, "## Custom"), title: "Custom", level: 2 });
  const source = locateSection(ledger, "### Source");
  if ("error" in source) throw new Error(source.error);
  expect(sectionPointers(ledger, source).map(({ k }) => k)).toEqual([1, 1, 1, undefined]);
});

test("a marker after a kept-body terminator has no frozen payload or ordinary owner", () => {
  const ledger = parseLedger(appendix(...serializeKeptBodyV3("1", "登录页闪烁", [marker("1")]), label, marker("2")));
  expect(inventory(ledger).pointers.map(({ status, owner }) => [status, owner])).toEqual([
    ["frozen", undefined], ["legacy", undefined],
  ]);
});

test("ordinary drop retains the managed refusal for a footer immediately after a closing fence", async () => {
  const source = appendix("### Ordinary", "~~~", "example", "~~~", APPENDIX_AUTO);
  const ledger = parseLedger(source);
  expect(inventory(ledger).ordinaryHeadings.find(({ title }) => title === "Ordinary")?.span.end).toBe(lineOf(ledger, APPENDIX_AUTO));
  expect(locateSection(ledger, "### Ordinary")).toMatchObject({ to: ledger.lines.length + 1 });
  const file = fixture(source);
  const result = await run(["section", file, "### Ordinary", "--drop", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`L${lineOf(ledger, APPENDIX_AUTO)} is an issuemd marker; it is managed data`);
});

test("ordinary section, archived read and compact selectors skip managed boundaries", async () => {
  const ordinary = "### 已退休小节";
  const ledger = parseLedger(appendix(ordinary, "first", "", slot, "", ordinary, "second", "", APPENDIX_AUTO));
  const facts = inventory(ledger);
  const same = facts.boundaries.filter(({ raw }) => raw === ordinary);
  expect(same.map(({ ordinal }) => ordinal)).toEqual([1, 2]);
  expect(locateSection(ledger, ordinary, 1)).toMatchObject({ from: same[0]?.line, to: lineOf(ledger, slot) });
  expect(locateSection(ledger, ordinary, 2)).toMatchObject({ from: same[1]?.line, to: lineOf(ledger, APPENDIX_AUTO) });
  expect(locateSection(ledger, ordinary, 3)).toMatchObject({ error: expect.stringMatching(/occurs 2 times/) });
  const file = fixture(ledger.lines.join("\n") + "\n");
  for (const args of [["section", file, slot, "--drop"], ["read", file, slot, "--archived"], ["compact", file, "--section", slot]]) {
    // A managed title can never yield the legacy no-op/section-move preview.
    const result = await run(args[0] === "read" ? args : [...args, "--dry-run"]);
    expect(result.code).toBe(2);
  }
  const compact = await run(["compact", file, "--section", ordinary, "--dry-run"]);
  expect(compact.code).toBe(2);
  expect(compact.stderr).toContain("occurs 2 times");
  const selected = await run(["read", file, ordinary, "--archived", "--occurrence", "2"]);
  expect(selected.code).toBe(1);
  expect(selected.stderr).toContain(`(L${same[1]?.line}) has no **外移记录** pointer block`);
});
