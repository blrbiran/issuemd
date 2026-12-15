import { expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { catalog, ptr, text } from "../closed-issue-catalog.fixture.js";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, withArchivePhysicalFacts, type FrameIdentity } from "../../src/archive-file.js";
import { closedCatalogWitness, editClosedCatalog, emptyClosedCatalog } from "../../src/closed-issue-catalog.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { parseLedger } from "../../src/ledger.js";
import { readDocument } from "../../src/io.js";
import { bodyBlocksFor } from "../../src/document-index.js";
import { prepareClosedCatalogReopen } from "../../src/write/closed-catalog-reopen.js";
import { archiveWrites, canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-catalog-reopen-"));
const date = "2026-12-15";
const evidence = ["Original linked evidence."];
const body = ["", "**外移记录**：Original evidence.",
  `<!-- issuemd:archived kind=evidence key=8 sha256=${payloadSha(evidence).slice(0, 16)} -->`];
const note = serializeCloseNote("8", date, 1, ["Keep historical review."]);
const detached = ["Evidence not inserted back into the body."];

function frame(kind: "body" | "close-note" | "evidence" | "criteria", key: string, payload: string[]) {
  const identity = { kind, key, sha256: payloadSha(payload) };
  return { identity, raw: serializeArchiveFrame({ kind, key, date, payload, label: "evidence", blocks: 1 }) };
}

const bodyFrame = frame("body", "8", body);
const evidenceFrame = frame("evidence", "8", evidence);
const noteFrame = frame("close-note", "8.1", note);
const detachedFrame = frame("evidence", "8", detached);
function root(members: FrameIdentity[]) {
  const catalog = editClosedCatalog(emptyClosedCatalog("8"), members.map((add) => ({ add })));
  if ("problem" in catalog || !catalog.root) throw new Error("fixture catalog did not build");
  return { id: "8", sha256: catalog.root, physical: catalog.written.map(({ payload }) =>
    frame("body", "8", [payload]).raw.map((line) => line.replace("kind=body ", "kind=issue-catalog "))) };
}

const fallback = root([noteFrame.identity, detachedFrame.identity]);
const row = "| 8 | 已修 | | 已修项 | checked |";

function prepare(file: string, id: string) {
  const doc = readDocument(file);
  const ledger = parseLedger(doc.text);
  const loaded = { doc, lines: ledger.lines, path: file, links: 1, snapshot: doc.stat.sha256!.slice(0, 16) };
  return withArchivePhysicalFacts(file, (archive) => prepareClosedCatalogReopen({ loaded, ledger, errors: ledger.errors, warnings: ledger.warnings }, archive, id));
}

function plan(extra: readonly string[][] = [], archivedBody = body, legacyCriteria = false, ids = "8") {
  const storedBody = frame("body", "8", archivedBody);
  const full = root([storedBody, evidenceFrame, noteFrame, detachedFrame].map(({ identity }) => identity));
  const witness = closedCatalogWitness([full]);
  if ("problem" in witness) throw new Error(witness.problem);
  const criteria = legacyCriteria ? frame("criteria", "8", ["verbatim legacy criteria"]) : undefined;
  const visibleRow = (criteria ? row.replace("checked", "（全文已外移）") : row).replace("| 8 |", `| ${ids} |`);
  const ledger = `${canonical.replace("| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |", visibleRow).replace("## 怎么用",
    `<!-- issuemd:closed-catalog-witness:v1 count=1 sha256=${witness.sha256} -->\n\n## 怎么用`).trimEnd()}

${criteria ? `${ptr(criteria.identity)}\n\n` : ""}### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->
<!-- issuemd:closed-catalog-root:v1 id=8 sha256=${full.sha256} -->
`;
  const file = fixture(ledger);
  const frames = [storedBody.raw, evidenceFrame.raw, noteFrame.raw, detachedFrame.raw, ...full.physical, ...(criteria ? [criteria.raw] : []), ...extra];
  writeFileSync(file.replace(/x\.md$/u, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((lines) => [...lines, ""])].join("\n"));
  return prepare(file, "8");
}

test("reopening returns the original body and only releases its visible linked evidence", () => {
  const result = plan();
  expect(result).toMatchObject({ value: { body, root: fallback.sha256,
    restoredEvidence: [evidenceFrame.identity] } });
});

test("catalog reopen refuses a shared row instead of losing its other closed ID", () => {
  expect(plan([], body, false, "8, 9")).toMatchObject({ value: { problem: expect.stringContaining("shares a row") } });
});

test("a physically duplicated body member cannot be handed back to the open issue", () => {
  expect(plan([bodyFrame.raw])).toMatchObject({ value: { problem: expect.stringContaining("physically ambiguous body") } });
});

test("a restored bare evidence marker never loses its catalog claim", () => {
  const noLabel = body.filter((line) => !line.startsWith("**外移记录**"));
  expect(plan([], noLabel)).toMatchObject({ value: { problem: expect.stringContaining("live evidence") } });
});

test("a comment masking the evidence label cannot carry a live claim", () => {
  const masked = ["", "<!-- author note", "**外移记录**：hidden -->", body.at(-1)!];
  expect(plan([], masked)).toMatchObject({ value: { problem: expect.stringContaining("live evidence") } });
});

test("catalog body and a verified legacy criteria pointer can reopen together", () => {
  const result = plan([], body, true);
  expect(result).toMatchObject({ value: { criteria: { cell: "verbatim legacy criteria" }, restoredEvidence: [evidenceFrame.identity] } });
});

test.skipIf(!archiveWrites).each([false, true])("catalog reopens an actual close frame (reviewed override: %j)", async (override) => {
  const file = fixture(canonical);
  const label = "复核记录（第7轮 2026-12-14）";
  const note = `**${label}**：可归档的取证。`;
  // In the override case the marker follows the changed criteria block, so
  // proving a match at the old numeric offset would fail after promotion.
  expect((await run(override ? ["body", file, "2", "--append", "--body-file", fixture(note)] : ["narrow", file, "2", "--note", note])).code).toBe(0);
  const move = ["body", file, "2", "--to-archive", "--block", label, "--json"];
  const preview = await run([...move, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect((await run([...move, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged])).code).toBe(0);
  const close = await run(["close", file, "2", ...(override ? ["--status", "已修", "--criteria", "1. 修订甲；2. 修订乙"] : ["--criteria-from-body"])]);
  if (close.code !== 0) throw new Error(close.stderr);
  const legacyFile = fixture(readFileSync(file, "utf8"));
  const archiveName = (path: string) => path.replace(/x\.md$/u, "x.archive.md");
  writeFileSync(archiveName(legacyFile), readFileSync(archiveName(file)));
  expect((await run(["reopen", legacyFile, "2"])).code).toBe(0);
  const legacyOpened = parseLedger(readFileSync(legacyFile, "utf8"));

  const stored = withArchivePhysicalFacts(file, (facts) => {
    const members = facts.manifest.frames.filter(({ key, kind }) => key === "2" && (kind === "body" || kind === "evidence"));
    const rawBody = members.find(({ kind }) => kind === "body")!;
    return { members, rawBody, payload: facts.loadPayload(rawBody)! };
  });
  if (!("value" in stored)) throw new Error("the close did not create an archive");
  const { members, rawBody, payload } = stored.value;
  expect(members).toHaveLength(2);
  expect(payload.some((line) => line.startsWith("### Issue"))).toBe(false);
  const root = catalog("2", ...members);
  const ledger = text([root], undefined, readFileSync(file, "utf8").replace(`${ptr(rawBody)}\n`, ""));
  writeFileSync(file, ledger);
  appendFileSync(archiveName(file), "\n" + root.frames.flatMap((lines) => [...lines, ""]).join("\n"));
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  const result = prepare(file, "2");
  expect(result).toMatchObject({ value: { body: payload, restoredEvidence: [members.find(({ kind }) => kind === "evidence")!] } });
  if (!("value" in result) || !("reopen" in result.value) || !result.value.reopen) throw new Error("catalog did not prepare a reopen candidate");
  const [{ line, end }] = bodyBlocksFor(legacyOpened, "2");
  expect(result.value.reopen.bodyLines.slice(1).filter((line, index, list) => line !== "" || index !== list.length - 1))
    .toEqual(legacyOpened.lines.slice(line, end).filter((line, index, list) => line !== "" || index !== list.length - 1));
  expect(result.value.reopen.criteriaPromoted !== undefined).toBe(override);
  const marker = ptr(members.find(({ kind }) => kind === "evidence")!);
  const oldAt = payload.indexOf(marker);
  const reopenedAt = result.value.reopen.bodyLines.slice(1).indexOf(marker);
  expect(oldAt).toBeGreaterThan(-1);
  expect(reopenedAt).toBeGreaterThan(-1);
  expect(reopenedAt !== oldAt).toBe(override);
});
