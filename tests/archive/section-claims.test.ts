import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";

import { sectionPointers } from "../../src/compaction.js";
import { locateSection } from "../../src/drop.js";
import { APPENDIX_AUTO, archiveInventory, inPlaceMarkers, locateArchivePayload, parseLedger, structuralView } from "../../src/ledger.js";

import { sectionClaimInventory as inventory } from "../../src/section-claims.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";
import { serializeKeptBodyV3 } from "../zh.js";

const key = "s-0123456789ab";
const marker = (digit: string, id = key) => `<!-- issuemd:archived kind=section key=${id} sha256=${digit.repeat(16)} -->`;
const label = "**外移记录**：历史内容";
const backup = "### #1 登录页闪烁（已关闭，正文保留）";
const fixture = writerInDirs(tempDir("issuemd-section-claims-"));
const appendix = (...lines: string[]) => `${canonical.trimEnd()}\n\n${lines.join("\n")}\n`;
const lineOf = (ledger: ReturnType<typeof parseLedger>, text: string) => ledger.lines.indexOf(text) + 1;

const candidateOf = (ledger: ReturnType<typeof parseLedger>) => structuralView(ledger.lines, ledger.finalNewline);

function kept(ledger: ReturnType<typeof parseLedger>) {
  const { archives, masks } = archiveInventory(ledger);
  expect(archives.map(({ id }) => id)).toEqual(["1"]);
  const { range } = locateArchivePayload(ledger, { ...archives[0]!.section, line_end: archives[0]!.appendix.line_end }, masks);
  expect(range).toBeDefined();
  return { ...range!, payload: ledger.lines.slice(range!.start - 1, range!.end) };
}

test("countedPayloadMasksProvisionalH3", () => {
  const payload = ["### Pasted subsection", "text", marker("d")];
  const ledger = parseLedger(appendix("### Before", "ordinary", ...serializeKeptBodyV3("1", "登录页闪烁", payload), "### After", "ordinary"));
  for (const view of [ledger, candidateOf(ledger)]) {
    const physical = archiveInventory(view);
    expect(physical.appendices).toHaveLength(1);
    expect(kept(view)).toMatchObject({ version: "v3", payload, finalNewline: false });
    const facts = inventory(view);
    expect(facts.boundaries.filter(({ line }) => line > lineOf(view, "### Before")).map(({ raw }) => raw))
      .toEqual([backup, "### After"]);
    expect(facts.pointers).toMatchObject([{ key, line: lineOf(view, marker("d")), status: "frozen" }]);
    expect(locateSection(view, "### Before")).toMatchObject({ to: lineOf(view, backup) });
    expect(locateSection(view, "### After")).toMatchObject({ from: lineOf(view, "### After"), to: view.lines.length + 1 });
  }
});

test("disputed v3 coverage preserves historical pointer suppression", () => {
  const payload = ["### Pasted", label, marker("1"), "### Pasted later", "<!--"];
  const ledger = parseLedger(appendix(...serializeKeptBodyV3("1", "登录页闪烁", payload)));
  expect(inPlaceMarkers(ledger)).toMatchObject([{ line: lineOf(ledger, marker("1")), inKeptBody: true }]);
  expect(inventory(ledger).pointers).toMatchObject([{ status: "legacy", reason: expect.stringMatching(/kept-body/) }]);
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

test("a leftover rc.1 retirement line is an ordinary H3: its neighbours stay readable and movable", async () => {
  const slot = `### 已退休小节 <!-- issuemd:section-retired:v1 key=${key} sha256=${"a".repeat(64)} -->`;
  const file = fixture(appendix("### Before", "ordinary", "", slot, "", "### After", "more"));
  expect((await run(["check", file])).code).toBe(0);
  const result = await run(["section", file, "### Before", "--drop", "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
});
