import { expect, test } from "bun:test";
import { unlinkSync } from "node:fs";
import { run } from "../../src/cli.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { serializeCriteriaItemsRecord } from "../../src/criteria-items-record.js";
import { __setTestHook } from "../../src/io.js";
import { base, catalog, catalogFixture, date, frame, pointer, ptr, row, text } from "../closed-issue-catalog.fixture.js";

const originalCell = "catalog-criteria；one item";
const evidence = frame("evidence", "8a", ["catalog-evidence"]);
const body = frame("body", "8a", ["catalog-body", "", "**外移记录**：", ptr(evidence.identity)]);
const first = frame("close-note", "8a.1", serializeCloseNote("8a", date, 1, ["catalog-first-note"]));
const correction = frame("close-note", "8a.2", serializeCloseNote("8a", date, 2, ["catalog-correction"], "8a.1"));
const criteria = frame("criteria", "8a", [originalCell, "", ...serializeCriteriaItemsRecord("8a", date, originalCell, [originalCell], true)]);
const sibling = frame("body", "22", ["catalog-sibling"]);
const eight = catalog("8a", body.identity, criteria.identity, first.identity, correction.identity, evidence.identity);
const twentyTwo = catalog("22", sibling.identity);
const ledger = text([eight, twentyTwo], undefined, base.replace(row, row.replace("checked", "short（全文已外移）")));
const data = [body.raw, criteria.raw, first.raw, correction.raw, evidence.raw, sibling.raw];
const fixture = (frames = data) => catalogFixture(ledger, [...eight.frames, ...twentyTwo.frames, ...frames]);

async function strict(file: string) {
  const result = await run(["check", file, "--strict", "--json"]);
  return { code: result.code, ...JSON.parse(result.stdout) };
}

async function stagesFor(args: string[]) {
  const stages: string[] = [];
  const enabled = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const old = __setTestHook((stage) => stages.push(stage));
  try { return { result: await run(args), stages }; }
  finally {
    __setTestHook(old);
    if (enabled === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = enabled;
  }
}

test("strict check accepts the verified closure of exact grouped owners", async () => {
  const report = await strict(fixture());
  expect(report.warnings.filter(({ code }: { code: string }) => ["W277", "W278", "W279"].includes(code))).toEqual([]);
  expect(report.code).toBe(0);
  expect(report.archive.orphanFrames ?? []).toEqual([]);
});

test("show reads an exact catalog body, original criteria and correction history from one descriptor", async () => {
  const file = fixture();
  const { result, stages } = await stagesFor(["show", file, "8a", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    id: "8a", body: { id: "8a", source: "archive-file", content: expect.stringContaining("catalog-body") },
    criteria: "short（全文已外移）", criteriaItems: [originalCell], closeNotesComplete: true,
    archivedEvidence: [{ file: "x.archive.md", sha256: evidence.identity.sha256, lines: 1, bytes: 16, frameLine: expect.any(Number) }],
    closeNotes: [
      { id: "8a", key: "8a.1", date, text: "catalog-first-note", archived: true, supersededBy: "8a.2" },
      { id: "8a", key: "8a.2", date, text: "catalog-correction", archived: true, supersedes: "8a.1" },
    ],
  });
  expect(stages.filter((stage) => stage === "archive-manifest-read")).toHaveLength(1);
  expect(stages).not.toContain("archive-buffered-scan");
  const archived = await run(["show", file, "8a", "--archived"]);
  expect(archived.code).toBe(0);
  expect(archived.stdout).toBe(`catalog-body\n\n**外移记录**：\n${ptr(evidence.identity)}\n\n**判据（外移原文）**：${originalCell}\n`);
  const unrelated = JSON.parse((await run(["show", file, "22", "--json"])).stdout);
  expect(unrelated).toMatchObject({ id: "22", body: { id: "22", content: "catalog-sibling" }, closeNotes: [] });
  const bare = JSON.parse((await run(["show", file, "8", "--json"])).stdout);
  expect(bare).toMatchObject({ id: "8", closeNotes: [] });
  expect(bare.body).toBeUndefined();
});

test("ordinary list never opens a companion for catalog verification", async () => {
  const { result, stages } = await stagesFor(["list", fixture(), "--closed", "--json"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("exact grouped ID");
  expect(stages).not.toContain("archive-manifest-read");
  expect(stages).not.toContain("archive-buffered-scan");
});

test("list with bodies shares one archive descriptor across the exact rows", async () => {
  const { result, stages } = await stagesFor(["list", fixture(), "--closed", "--expand", "--with-body", "--json"]);
  expect(result.code).toBe(0);
  const entries = JSON.parse(result.stdout).issues;
  expect(entries.find(({ id }: { id: string }) => id === "8a")).toMatchObject({ body: { id: "8a" }, criteriaItems: [originalCell] });
  expect(entries.find(({ id }: { id: string }) => id === "22")).toMatchObject({ body: { id: "22" }, closeNotes: [] });
  expect(entries.find(({ id }: { id: string }) => id === "8").body).toBeUndefined();
  expect(stages.filter((stage) => stage === "archive-manifest-read")).toHaveLength(1);
});

test("inline corrections can refer to verified archived notes after reopening", async () => {
  const note = frame("close-note", "2.1", serializeCloseNote("2", date, 1, ["closed history"]));
  const root = catalog("2", note.identity);
  const inline = serializeCloseNote("2", date, 2, ["inline correction"], "2.1");
  const file = catalogFixture(text([root], undefined, `${base.trimEnd()}\n\n${inline.join("\n")}\n`), [...root.frames, note.raw]);
  const report = await strict(file);
  expect(report.warnings.filter(({ code }: { code: string }) => code === "W273" || code === "W283")).toEqual([]);
  expect(report.code).toBe(0);
  const shown = JSON.parse((await run(["show", file, "2", "--json"])).stdout);
  expect(shown.closeNotes).toMatchObject([
    { key: "2.1", text: "closed history", beforeReopen: true, archived: true, supersededBy: "2.2" },
    { key: "2.2", text: "inline correction", beforeReopen: true, archived: false, supersedes: "2.1" },
  ]);
  expect(shown.closeNotesComplete).toBe(true);
});

test("find searches attachment prose at exact IDs, but never catalog controls", async () => {
  const file = fixture();
  const { result, stages } = await stagesFor(["find", file, "catalog-", "--json"]);
  const found = JSON.parse(result.stdout);
  expect(found.matches).toHaveLength(7);
  expect(found.matches.map(({ id, kind }: { id: string; kind: string }) => `${id}/${kind}`).sort()).toEqual([
    "22/body", "8a/body", "8a/close-note", "8a/close-note", "8a/criteria", "8a/criteria", "8a/evidence",
  ]);
  expect(found.scope).toMatchObject({ archiveFrames: 6, complete: true });
  expect(stages.filter((stage) => stage === "archive-manifest-read")).toHaveLength(1);
  const controls = JSON.parse((await run(["find", file, "issuemd:issue-catalog", "--json"])).stdout);
  expect(controls.matches).toEqual([]);
});

test("missing member invalidates only its exact root, including during show and find", async () => {
  const file = fixture(data.filter((raw) => raw !== correction.raw));
  const report = await strict(file);
  expect(report.code).toBe(3);
  expect(report.warnings).toContainEqual(expect.objectContaining({ code: "W278", id: "8a" }));
  expect(report.warnings.filter(({ code, id }: { code: string; id?: string }) => code === "W278" && id === "22")).toEqual([]);
  const view = JSON.parse((await run(["show", file, "8a", "--json"])).stdout);
  expect(view).toMatchObject({ bodyUnavailable: { id: "8a" }, criteriaItems: [], closeNotes: [], closeNotesComplete: false });
  expect(view.body).toBeUndefined();
  expect((await run(["show", file, "8a", "--archived"])).code).not.toBe(0);
  const search = JSON.parse((await run(["find", file, "catalog-", "--json"])).stdout);
  expect(search.scope.complete).toBe(false);
  expect(search.matches).toMatchObject([{ id: "22", kind: "body" }]);
});

test("historical body markers cannot hide an orphan in the catalog's live domain", async () => {
  const oldEvidence = frame("evidence", "8a", ["orphan-evidence"]);
  const oldBody = frame("body", "8a", ["retired body", "**外移记录**：", ptr(oldEvidence.identity), "orphan-evidence"]);
  const oldRoot = catalog("8a", oldBody.identity, oldEvidence.identity);
  const file = catalogFixture(ledger, [...oldRoot.frames, oldBody.raw, oldEvidence.raw, ...eight.frames, ...twentyTwo.frames, ...data]);
  const report = await strict(file);
  expect(report.code).toBe(0);
  expect(report.warnings).toContainEqual(expect.objectContaining({ code: "W279" }));
  expect(report.archive.orphanFrames).toContainEqual(expect.objectContaining({ kind: "evidence", key: "8a", sha16: oldEvidence.identity.sha256.slice(0, 16) }));
  expect(report.archive.orphanFrames.map(({ kind }: { kind: string }) => kind)).not.toContain("issue-catalog");
  const legacy = frame("evidence", "5", ["orphan-evidence"]);
  const mixed = catalogFixture(ledger, [...oldRoot.frames, oldBody.raw, oldEvidence.raw, ...eight.frames, ...twentyTwo.frames, ...data, legacy.raw]);
  const found = JSON.parse((await run(["find", mixed, "orphan-evidence", "--json"])).stdout);
  expect(found.matches).toMatchObject([{ id: "5", kind: "evidence" }]);
  expect(found.scope).toMatchObject({ archiveFrames: 7, complete: true });
});

test("a text copy in the active backup does not claim an uncommitted evidence frame", async () => {
  const uncommitted = frame("evidence", "8a", ["catalog-body"]);
  const file = fixture([...data, uncommitted.raw]);
  const report = await strict(file);
  expect(report.code).toBe(0);
  expect(report.archive.orphanFrames).toContainEqual(expect.objectContaining({ kind: "evidence", key: "8a", sha16: uncommitted.identity.sha256.slice(0, 16) }));
});

test("a surviving witness makes vanished owners' archived history unavailable", async () => {
  const file = catalogFixture(ledger.replace(`${pointer(eight)}\n`, ""), [...eight.frames, ...twentyTwo.frames, ...data]);
  const view = JSON.parse((await run(["show", file, "8a", "--json"])).stdout);
  expect(view).toMatchObject({ id: "8a", bodyUnavailable: { id: "8a", problem: expect.stringContaining("witness") }, closeNotes: [], closeNotesComplete: false });
  const results = JSON.parse((await run(["find", file, "catalog-", "--json"])).stdout);
  expect(results.matches).toEqual([]);
  expect(results.scope.complete).toBe(false);
});

test("the legacy sibling body still reads from the same descriptor on a mixed ledger", async () => {
  const led = `${base.trimEnd()}\n\n${ptr(sibling.identity)}\n`;
  const history = catalog("8a", first.identity);
  const file = catalogFixture(text([history], undefined, led), [...history.frames, first.raw, sibling.raw]);
  const { result, stages } = await stagesFor(["show", file, "8a", "--json"]);
  expect(JSON.parse(result.stdout)).toMatchObject({ id: "8a", body: { id: "22", content: "catalog-sibling" }, closeNotes: [{ key: "8a.1" }] });
  expect(stages.filter((stage) => stage === "archive-manifest-read")).toHaveLength(1);
});

test("unreferenced controls do not change legacy orphan diagnostics", async () => {
  const oldBody = frame("body", "8a", ["legacy body", ptr(evidence.identity)]);
  const staged = catalog("8a", oldBody.identity, evidence.identity);
  const content = [oldBody.raw, evidence.raw];
  const legacy = await strict(catalogFixture(base, content));
  const interrupted = await strict(catalogFixture(base, [...staged.frames, ...content]));
  expect(legacy.archive.orphanFrames ?? []).toEqual([]);
  expect(interrupted.warnings.filter(({ code }: { code: string }) => code === "W279")).toEqual([]);
  expect(interrupted.archive.orphanFrames ?? []).toEqual([]);
});

test("W289 inspects only bodies from verified catalog roots", async () => {
  const anchor = frame("body", "8a", ['<a id="issuemd-evidence-8a"></a>']);
  const root = catalog("8a", anchor.identity);
  const led = text([root]);
  const archive = [...root.frames, anchor.raw];
  const unreachable = await strict(catalogFixture(led, [...archive, anchor.raw]));
  expect(unreachable.warnings.filter(({ code }: { code: string }) => code === "W289")).toEqual([]);
  const unlinked = await strict(catalogFixture(led, archive));
  expect(unlinked.warnings).toContainEqual(expect.objectContaining({ code: "W289", message: expect.stringContaining("issuemd-evidence-8a") }));
  const linked = led.replace("**现象**：侧栏", "[proof](#issuemd-evidence-8a)\n\n**现象**：侧栏");
  const withLink = await strict(catalogFixture(linked, archive));
  expect(withLink.warnings.filter(({ code }: { code: string }) => code === "W289")).toEqual([]);
});

test("a missing companion or stale visible root cannot be mistaken for an empty catalog", async () => {
  const file = fixture();
  unlinkSync(file.replace(/x\.md$/u, "x.archive.md"));
  const missing = await strict(file);
  expect(missing.code).toBe(3);
  expect(missing.warnings).toContainEqual(expect.objectContaining({ code: "W278", id: "8a" }));
  const old = catalog("8a", body.identity);
  const stale = catalogFixture(ledger.replace(pointer(eight), pointer(old)), [...old.frames, ...data]);
  const staleReport = await strict(stale);
  expect(staleReport.code).toBe(3);
  expect(staleReport.warnings).toContainEqual(expect.objectContaining({ code: "W278" }));
});
