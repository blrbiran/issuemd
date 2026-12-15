import { expect, test } from "bun:test";
import { withArchivePhysicalFacts, type ArchivePhysicalFacts } from "../../src/archive-file.js";
import { closedIssueCatalogSource, resolveClosedIssueArchiveClaims } from "../../src/closed-issue-archive-claims.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { serializeCriteriaItemsRecord } from "../../src/criteria-items-record.js";
import { parseLedger } from "../../src/ledger.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { base, catalog, catalogFixture, date, frame, heading, issueCatalog, pointer, ptr, row, text, witness } from "../closed-issue-catalog.fixture.js";
import { canonical } from "../kit.js";

function inspect(ledger: string, frames: readonly string[][], selected?: ReadonlySet<string>, observe?: (facts: ArchivePhysicalFacts) => ArchivePhysicalFacts) {
  const file = catalogFixture(ledger, frames);
  const result = withArchivePhysicalFacts(file, (facts) => resolveClosedIssueArchiveClaims(parseLedger(ledger), observe?.(facts) ?? facts, selected));
  if (!("value" in result)) throw new Error(result.problem ?? "archive fixture unreadable");
  return result.value;
}

const body8 = frame("body", "8", ["### Issue 8: 原来的正文", "", "**原文**：正文。"]);
const note8a = frame("close-note", "8a.1", serializeCloseNote("8a", date, 1, ["保留复核"]));
const criteria22 = frame("criteria", "22", ["必须逐字保存"]);

test("a hidden issue heading cannot claim a visible evidence pointer from another owner", () => {
  const evidence = frame("evidence", "3", ["第三项材料"]);
  const forged = canonical.replace("### Issue 3:", `<pre>\n### Issue 3: 假标题\n</pre>\n\n**外移记录**：1 块\n${ptr(evidence.identity)}\n\n### Issue 3:`);
  const result = inspect(forged, [evidence.raw]);
  expect(result.legacy).toEqual([]);
  expect(result.claimed.size).toBe(0);
  expect(result.problems).toContainEqual(expect.objectContaining({ code: "W278", id: "3" }));
});

test("visible exact roots resolve independently for a closed range and multi-ID row", () => {
  const eight = catalog("8", body8.identity);
  const eightA = catalog("8a", note8a.identity);
  const twentyTwo = catalog("22", criteria22.identity);
  const led = text([eightA, twentyTwo, eight]);
  const facts = inspect(led, [...eight.frames, ...eightA.frames, ...twentyTwo.frames, body8.raw, note8a.raw, criteria22.raw]);
  expect(facts.problems).toEqual([]);
  expect(facts.active.get("8")?.members.map(({ kind, key, sha256 }) => ({ kind, key, sha256 }))).toEqual([body8.identity]);
  expect(facts.active.get("8a")?.members.map(({ kind, key, sha256 }) => ({ kind, key, sha256 }))).toEqual([note8a.identity]);
  expect(facts.active.get("22")?.members.map(({ kind, key, sha256 }) => ({ kind, key, sha256 }))).toEqual([criteria22.identity]);
  const slot = facts.source.roots.find(({ id }) => id === "8a")!;
  expect(parseLedger(led).lines[slot.line - 1]).toBe(pointer(eightA));
  expect(facts.source.witness?.line).toBeLessThan(facts.source.section!.start);
  const loads: string[] = [];
  const selective = inspect(led, [...eightA.frames, note8a.raw], new Set(["8a"]), (physical) => ({
    ...physical, loadPayload(meta) { loads.push(meta.kind); return physical.loadPayload(meta); },
  }));
  expect(selective.problems).toEqual([]);
  expect([...selective.active.keys()]).toEqual(["8a"]);
  expect(loads).toEqual([issueCatalog, "close-note"]);
});

test("a surviving witness refuses missing, hidden, duplicated and stale roots before any physical lookup", () => {
  const old = catalog("8", body8.identity);
  const later = frame("close-note", "8.1", serializeCloseNote("8", date, 1, ["更新后的记录"]));
  const current = catalog("8", body8.identity, later.identity);
  const source = parseLedger(text([current]));
  expect(closedIssueCatalogSource(source).problems).toEqual([]);
  const wrongRoots = [[], ["~~~", pointer(current), "~~~"], [pointer(current), pointer(current)], [pointer(old)]];
  for (const roots of wrongRoots) {
    let lookups = 0;
    const result = resolveClosedIssueArchiveClaims(parseLedger(text([current], roots)), {
      exact() { lookups++; return undefined; }, prefix: () => [], loadPayload: () => undefined,
    });
    expect(result.active.size).toBe(0);
    expect(result.problems).toContainEqual(expect.objectContaining({ code: "W278" }));
    expect(lookups).toBe(0);
  }
  const split = text([current]).replace(heading + "\n" + pointer(current) + "\n", "");
  expect(closedIssueCatalogSource(parseLedger(split)).problems).toContainEqual(expect.objectContaining({ code: "W278" }));
});

test("plain, escaped and fenced examples never supply a root or witness slot", () => {
  const root = catalog("8", body8.identity);
  const example = parseLedger(`${base}\n\n~~~md\n${heading}\n${pointer(root)}\n${witness([root])}\n~~~\n\n\\${pointer(root)}\n`);
  expect(closedIssueCatalogSource(example)).toMatchObject({ roots: [], problems: [] });
  const hidden = text([root], ["`quoted", pointer(root), "later`"]);
  expect(resolveClosedIssueArchiveClaims(parseLedger(hidden)).problems).toContainEqual(expect.objectContaining({ code: "W278" }));
  const misplaced = text([root]).replace(heading, "### 普通文字");
  expect(closedIssueCatalogSource(parseLedger(misplaced)).problems).toContainEqual(expect.objectContaining({ code: "W278" }));
  const duplicateAppendix = text([root]).replace("## 附录", "## 附录\n\n第一节。\n\n## 附录");
  expect(closedIssueCatalogSource(parseLedger(duplicateAppendix)).problems).toContainEqual(expect.objectContaining({ code: "W278" }));
});

test("directory and member claims require the original full identity to occur physically once", () => {
  const root = catalog("8", body8.identity);
  const led = text([root]);
  const wrongBody = frame("body", "8", ["another digest"]);
  const wrongOwner = frame("body", "8a", ["### Issue 8: 原来的正文", "", "**原文**：正文。"]);
  expect(wrongOwner.identity.sha256).toBe(body8.identity.sha256);
  for (const frames of [[...root.frames, wrongBody.raw, wrongOwner.raw], [...root.frames, body8.raw, body8.raw], [...root.frames, ...root.frames, body8.raw]]) {
    const facts = inspect(led, frames);
    expect(facts.active.size).toBe(0);
    expect(facts.claimed.size).toBe(0);
    expect(facts.problems).toContainEqual(expect.objectContaining({ code: "W278", id: "8" }));
  }
});

test("historical roots provide no live claim, even if a selected root's closure fails", () => {
  const old = catalog("8", body8.identity);
  const newer = frame("body", "8", ["新的正文"]);
  const current = catalog("8", newer.identity);
  const result = inspect(text([current]), [...old.frames, ...current.frames, body8.raw, newer.raw]);
  expect(result.problems).toEqual([]);
  expect(result.claimed).toEqual(new Set([`${issueCatalog}\0${old.id}\0${current.sha256}`, `body\0${old.id}\0${newer.identity.sha256}`]));
  expect(inspect(text([current]), [...old.frames, ...current.frames, body8.raw]).claimed.size).toBe(0);
});

test("an exact history root may survive reopening while closed-only payloads and duplicated row ownership are refused", () => {
  const history = frame("close-note", "2.1", serializeCloseNote("2", date, 1, ["历史"]));
  const root = catalog("2", history.identity);
  expect(inspect(text([root]), [...root.frames, history.raw]).active.has("2")).toBe(true);
  const body2 = frame("body", "2", ["### Issue 2: 正文"]);
  const wrong = catalog("2", body2.identity);
  expect(inspect(text([wrong]), [...wrong.frames, body2.raw]).active.size).toBe(0);
  const root8 = catalog("8", body8.identity);
  const dup = base.replace(row, `| 8 | 已修 | | 重复归属 | checked |\n${row}`);
  expect(inspect(text([root8], undefined, dup), [...root8.frames, body8.raw]).active.size).toBe(0);
  const notOnRow = catalog("9a", frame("body", "9a", ["no exact row"]).identity);
  expect(inspect(text([notOnRow]), [...notOnRow.frames]).problems[0]).toMatchObject({ code: "W278", id: "9a", problem: expect.stringContaining("owner") });
});

test("body evidence is bound to full committed members, with the original payload offsets preserved", () => {
  const evidence = frame("evidence", "8", ["逐字证据。"]);
  const list = ["### Issue 8: 原正文", "", "**外移记录**：保留证据", ptr(evidence.identity), "", "~~~md", ptr({ ...evidence.identity, key: "8a" }), "~~~"];
  const body = frame("body", "8", list);
  const root = catalog("8", body.identity, evidence.identity);
  const valid = inspect(text([root]), [...root.frames, body.raw, evidence.raw]);
  expect(valid.problems).toEqual([]);
  expect(valid.active.get("8")?.bodyEvidence).toEqual([{ offset: 3, frame: expect.objectContaining(evidence.identity) }]);
  expect(valid.active.get("8")?.members).toHaveLength(2);
  const unbound = catalog("8", body.identity);
  for (const frames of [[...root.frames, body.raw], [...root.frames, body.raw, evidence.raw, evidence.raw]]) {
    expect(inspect(text([root]), frames).active.size).toBe(0);
  }
  const absentFromCommitment = inspect(text([unbound]), [...unbound.frames, body.raw, evidence.raw]);
  expect(absentFromCommitment.problems[0]).toMatchObject({ code: "W278", id: "8", problem: expect.stringContaining("committed evidence") });
  const duplicateChild = frame("body", "8", [...list, ptr(evidence.identity)]);
  const repeat = catalog("8", duplicateChild.identity, evidence.identity);
  expect(inspect(text([repeat]), [...repeat.frames, duplicateChild.raw, evidence.raw]).active.size).toBe(0);
});

test("a catalog body cannot compete with a kept body for its exact owner", () => {
  const root = catalog("8", body8.identity);
  const kept = serializeKeptBodyV3("8", "保留正文", ["**记录**：保留。"]).join("\n");
  const led = text([root], undefined, `${base.trimEnd()}\n\n${kept}\n`);
  const facts = inspect(led, [...root.frames, body8.raw]);
  expect(facts.claimed.size).toBe(0);
  expect(facts.problems[0]).toMatchObject({ code: "W278", id: "8", problem: expect.stringContaining("kept body") });
});

test("catalog semantic failure makes the whole exact root unavailable", () => {
  const checked = "literal cell";
  const forgedItems = serializeCriteriaItemsRecord("8a", date, "different cell", ["false item"], true);
  const inlineItems = serializeCriteriaItemsRecord("8a", date, checked, ["inline item"], true);
  const goodItems = serializeCriteriaItemsRecord("8a", date, checked, ["archived item"], true);
  const cases = [
    { member: frame("close-note", "8a.1", ["not a close note envelope"]), why: "close note" },
    { member: frame("close-note", "8a.2", serializeCloseNote("8a", date, 2, ["dangling correction"], "8a.1")), why: "supersedes" },
    { member: frame("criteria", "8a", [checked, "", ...forgedItems]), why: "criteria" },
    { member: frame("criteria", "8a", ["alpha|ignored"]), why: "criteria" },
    { member: frame("criteria", "8a", [checked, "", ...goodItems]), inline: inlineItems, why: "criteria" },
    { member: note8a, inline: serializeCloseNote("8a", date, 1, ["competing inline note"]), why: "close note" },
  ];
  for (const { member, inline, why } of cases) {
    const other = frame("evidence", "8a", ["also not claimed on failure"]);
    const root = catalog("8a", member.identity, other.identity);
    const ledger = inline ? `${base.trimEnd()}\n\n${inline.join("\n")}\n` : base;
    const facts = inspect(text([root], undefined, ledger), [...root.frames, member.raw, other.raw]);
    expect(facts.problems).toContainEqual(expect.objectContaining({ code: "W278", id: "8a", problem: expect.stringContaining(why) }));
    expect(facts.active.has("8a")).toBe(false);
    expect(facts.claimed.size).toBe(0);
  }
});

test("a legacy pointer quoted across lines does not claim its matching physical frame", () => {
  const criteria = frame("criteria", "5", ["收录判据"]);
  const led = `${base.trimEnd()}\n\n普通示例 \`\n${ptr(criteria.identity)}\n引用结束\`\n`;
  const facts = inspect(led, [criteria.raw]);
  expect(facts.problems).toEqual([]);
  expect(facts.claimed.size).toBe(0);
});

test("legacy source claims remain exact and can coexist with catalog roots for other IDs", () => {
  const criteria = frame("criteria", "5", ["原始判据"]);
  const root = catalog("8", body8.identity);
  const led = text([root], undefined, `${base.trimEnd()}\n\n${ptr(criteria.identity)}\n`);
  const facts = inspect(led, [...root.frames, body8.raw, criteria.raw]);
  expect(facts.problems).toEqual([]);
  expect(facts.legacy).toMatchObject([{ id: "5", frame: criteria.identity }]);
  expect([...facts.active.keys()]).toEqual(["8"]);
  const dup = inspect(led, [...root.frames, body8.raw, criteria.raw, criteria.raw]);
  expect(dup.legacy).toEqual([]);
  expect(dup.problems).toContainEqual(expect.objectContaining({ code: "W278", id: "5" }));
  const competing = text([root], undefined, `${base.trimEnd()}\n\n${ptr(body8.identity)}\n`);
  const duplicatedSlot = inspect(competing, [...root.frames, body8.raw]);
  expect(duplicatedSlot.active.has("8")).toBe(false);
  expect(duplicatedSlot.legacy).toEqual([]);
  expect(duplicatedSlot.problems[0]).toMatchObject({ code: "W278", id: "8" });
});
