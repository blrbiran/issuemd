import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, withArchivePhysicalFacts, type ArchivePhysicalFacts, type FrameIdentity } from "../../src/archive-file.js";
import { closedIssueCatalogSource, resolveClosedIssueArchiveClaims } from "../../src/closed-issue-archive-claims.js";
import { closedCatalogWitness, editClosedCatalog, emptyClosedCatalog } from "../../src/closed-issue-catalog.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { parseLedger } from "../../src/ledger.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const heading = "### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->";
const issueCatalog = "issue-catalog";
const date = "2026-12-15";
const fixture = writerInDirs(tempDir("issuemd-closed-claims-"));
const row = "| 8a, 22 | 已修 | | exact grouped ID | checked |";
const base = canonical.replace("## 正文", `${row}\n\n## 正文`).replace(`\n\n${row}`, `\n${row}`);

function ptr(frame: FrameIdentity) {
  return `<!-- issuemd:archived kind=${frame.kind} key=${frame.key} sha256=${frame.sha256.slice(0, 16)} -->`;
}

function frame(kind: "body" | "criteria" | "close-note" | "evidence", key: string, payload: string[]) {
  const identity = { kind, key, sha256: payloadSha(payload) };
  return { identity, raw: serializeArchiveFrame({ kind, key, date, payload, label: "复核记录", blocks: 1 }) };
}

function catalog(id: string, ...members: FrameIdentity[]) {
  const planned = editClosedCatalog(emptyClosedCatalog(id), members.map((add) => ({ add })));
  if ("problem" in planned || !planned.root) throw new Error("fixture needs a directory root");
  const frames = planned.written.map(({ payload }) =>
    frame("body", id, [payload]).raw.map((line) => line.replace("kind=body ", `kind=${issueCatalog} `)));
  return { id, sha256: planned.root, frames };
}

type Root = { id: string; sha256: string };
const pointer = ({ id, sha256 }: Root) => `<!-- issuemd:closed-catalog-root:v1 id=${id} sha256=${sha256} -->`;
function witness(roots: readonly Root[]) {
  const committed = closedCatalogWitness(roots);
  if ("problem" in committed) throw new Error(committed.problem);
  return `<!-- issuemd:closed-catalog-witness:v1 count=${committed.count} sha256=${committed.sha256} -->`;
}

function text(roots: readonly Root[], entries = roots.map(pointer), led = base) {
  return `${led.replace("## 怎么用", `${witness(roots)}\n\n## 怎么用`).trimEnd()}\n\n${heading}\n${entries.join("\n")}\n`;
}

function inspect(ledger: string, frames: readonly string[][], selected?: ReadonlySet<string>, observe?: (facts: ArchivePhysicalFacts) => ArchivePhysicalFacts) {
  const file = fixture(ledger);
  writeFileSync(file.replace(/x\.md$/u, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((source) => [...source, ""])].join("\n"));
  const result = withArchivePhysicalFacts(file, (facts) => resolveClosedIssueArchiveClaims(parseLedger(ledger), observe?.(facts) ?? facts, selected));
  if (!("value" in result)) throw new Error(result.problem ?? "archive fixture unreadable");
  return result.value;
}

const body8 = frame("body", "8", ["### Issue 8: 原来的正文", "", "**原文**：正文。"]);
const note8a = frame("close-note", "8a.2", serializeCloseNote("8a", date, 2, ["保留复核"], "8a.1"));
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
  expect(loads).toEqual([issueCatalog]);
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
