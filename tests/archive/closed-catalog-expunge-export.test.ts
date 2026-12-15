import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, withArchivePhysicalFacts, type FrameIdentity } from "../../src/archive-file.js";
import { closedCatalogWitness, editClosedCatalog, emptyClosedCatalog } from "../../src/closed-issue-catalog.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { proveExpungeOutput } from "../../src/expunge-output-proof.js";
import { inspectSerializedExport, inspectVerifiedExport, routeProof, type ExportChunkProof } from "../../src/expunge-proof.js";
import * as expunge from "../../src/expunge.js";
import { encodeExportProofGroup } from "../../src/expunge-routes.js";
import { parseLedger } from "../../src/ledger.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const { expungeAttachmentChunk } = expunge;

const owner = "x.md";
const path = "cold.md";
const id = "8a";
const header = ["| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|"] as const;
const row = "| 8a | 已修 | P1 | exact suffix | 概要（全文已外移） |";
const otherRow = "| 8 | 已修 | P1 | other closed row | checked |";
const date = "2026-12-15";
const fixture = writerInDirs(tempDir("issuemd-closed-catalog-export-"));
const along = (file: string, name: string) => file.replace(/x\.md$/u, name);

function frame(kind: "body" | "criteria" | "close-note" | "evidence" | "issue-catalog", key: string, payload: string[]) {
  const identity: FrameIdentity = { kind, key, sha256: payloadSha(payload) };
  // Catalog envelopes are only authored by isolated fixtures, not a production writer.
  const lines = serializeArchiveFrame({ kind: kind === "issue-catalog" ? "body" : kind, key, date, payload, label: "复核记录", blocks: 1 })
    .map((line) => kind === "issue-catalog" ? line.replace("<!-- issuemd:archive:v1 kind=body ", "<!-- issuemd:archive:v1 kind=issue-catalog ") : line);
  return { identity, lines };
}
const ptr = (frame: FrameIdentity) => `<!-- issuemd:archived kind=${frame.kind} key=${frame.key} sha256=${frame.sha256.slice(0, 16)} -->`;
const catalogPtr = (sha256: string, key = id) => `<!-- issuemd:closed-catalog-root:v1 id=${key} sha256=${sha256} -->`;
const evidence = frame("evidence", id, ["逐字证据 only in the export"]);
const body = frame("body", id, ["### Issue 8a: original body", "", "**外移记录**：保留证据", ptr(evidence.identity)]);
const criteria = frame("criteria", id, ["逐字判据 | not the summary".replace(" | ", " \\| ")]);
const note1 = frame("close-note", `${id}.1`, serializeCloseNote(id, date, 1, ["initial note"]));
const note2 = frame("close-note", `${id}.2`, serializeCloseNote(id, date, 2, ["updated note"], `${id}.1`));
const members = [body, criteria, note1, note2, evidence];

function directory(key: string, selected: typeof members) {
  const tree = editClosedCatalog(emptyClosedCatalog(key), selected.map(({ identity }) => ({ add: identity })));
  if ("problem" in tree || !tree.root) throw new Error("fixture requires a nonempty catalog");
  return { sha256: tree.root, controls: tree.written.map(({ payload }) => frame("issue-catalog", key, [payload])) };
}
const { sha256: root, controls } = directory(id, members);
const oldRoot = directory(id, [criteria]);
const rootChunk: ExportChunkProof = { kind: "inline", lines: [catalogPtr(root)] };
const chunks: ExportChunkProof[] = [rootChunk, ...[...controls, ...members].map(({ lines }) => ({ kind: "frame" as const, lines }))];
const asRoute = (chunks: readonly ExportChunkProof[], key = id, data = row, to = path) =>
  ({ id: key, owner, path: to, line: 0, sha256: routeProof(owner, to, key, header, data, chunks) });
const asSection = (chunks: readonly ExportChunkProof[], key = id) => [
  `## Attachments of #${key}`, "", chunks.map(({ kind, lines }) => expungeAttachmentChunk(lines, kind === "frame" ? "issuemd-archive-frame-v2" : "")).join("\n\n"), "",
].join("\n");
const serialize = (chunks: readonly ExportChunkProof[], data = row) => Buffer.from([
  `# Expunged rows from ${owner}`, "", ...header, data, "", asSection(chunks),
].join("\n"));
const proved = { id, state: "verified" } as const;

function sourceFixture(frames = [...controls, ...members], sha256 = root, closedRow = row, appendix = "") {
  const committed = closedCatalogWitness([{ id, sha256 }]);
  if ("problem" in committed) throw new Error(committed.problem);
  const witness = `<!-- issuemd:closed-catalog-witness:v1 count=${committed.count} sha256=${committed.sha256} -->`;
  const source = canonical.replace("## 怎么用", `${witness}\n\n## 怎么用`).replace("| 1 | 已修", `${closedRow}\n${otherRow}\n| 1 | 已修`).trimEnd() +
    `\n\n${appendix}### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->\n${catalogPtr(sha256)}\n`;
  const file = fixture(source);
  const archive = along(file, "x.archive.md");
  writeFileSync(archive, [...ARCHIVE_HEADER(owner), "", ...frames.flatMap(({ lines }) => [...lines, ""])].join("\n"));
  return { file, source, archive };
}

test("a signed v2 catalog route verifies and yields its byte-exact reachable chunks without a companion", () => {
  const file = fixture(serialize(chunks).toString(), path);
  const result = inspectVerifiedExport(file, { owner, routes: [asRoute(chunks)], match: () => true, bundleIds: new Set([id]) });
  expect(result.proofs).toEqual([proved]);
  expect(result.bundles).toEqual([{ id, header, row, chunks }]);
  expect(result.hits.some(({ text, frame }) => text === evidence.lines[3] && frame?.sha256 === evidence.identity.sha256)).toBe(true);
  expect(result.hits.some(({ text, frame }) => text === rootChunk.lines[0] || frame?.kind === "issue-catalog")).toBe(false);
});

test("candidate proof independently validates the serialized catalog closure, not just its planned digest", () => {
  const route = asRoute(chunks);
  expect(proveExpungeOutput(serialize(chunks), owner, path, header, [{ id, row, chunks }], [])).toEqual({ proofs: [{ id, sha256: route.sha256 }] });
  const missing = chunks.filter(({ lines }) => lines !== evidence.lines);
  expect(proveExpungeOutput(serialize(missing), owner, path, header, [{ id, row, chunks: missing }], [])).toMatchObject({ problem: expect.stringContaining("evidence") });
  expect(proveExpungeOutput(serialize(missing), owner, path, header, [{ id, row, chunks }], [])).toMatchObject({ problem: expect.stringContaining("digest") });
});

for (const missing of [controls.find(({ identity }) => identity.sha256 === root)!, controls.find(({ identity }) => identity.sha256 !== root)!, evidence]) {
  for (const operation of ["omit", "repeat"] as const) {
    test(`a matching digest cannot authorize a ${operation === "omit" ? "missing" : "repeated"} ${missing.identity.kind} ${missing.identity.sha256 === root ? "root" : "dependency"}`, () => {
      const altered = operation === "omit" ? chunks.filter(({ lines }) => lines !== missing.lines) : [...chunks, { kind: "frame" as const, lines: missing.lines }];
      const result = inspectSerializedExport(serialize(altered), { owner, routes: [asRoute(altered)], match: () => true });
      expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringMatching(operation === "repeat" ? /duplicate/ : /node|evidence/u) }]);
      expect(result.hits).toEqual([]);
    });
  }
}

test("a legacy route alone cannot expose an unverified catalog payload", () => {
  const result = inspectSerializedExport(serialize(chunks), { owner, routes: [], legacy: new Set([id]), match: () => true });
  expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringContaining("v2") }]);
  expect(result.hits).toEqual([]);
});

test("catalog bundles reject repeated legacy slots and an unlinked inline evidence definition", () => {
  const extra = frame("evidence", id, ["legacy evidence"]);
  const itsPointer = ptr(extra.identity);
  const withRepeated = [rootChunk, { kind: "inline" as const, lines: [itsPointer, itsPointer] }, ...chunks.slice(1), { kind: "frame" as const, lines: extra.lines }];
  const withUnlinked = [rootChunk, { kind: "inline" as const, lines: ["<a id=\"issuemd-evidence-8a\"></a>", "", "### Evidence from Issue #8a", "", "~~~", "lacks a body link", "~~~"] }, ...chunks.slice(1)];
  for (const [content, reason] of [[withRepeated, "slot"], [withUnlinked, "link"]] as const) {
    const result = inspectSerializedExport(serialize(content), { owner, routes: [asRoute(content)] });
    expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringContaining(reason) }]);
  }
});

test("physical source candidate refuses over-budget semantic payload before loading it", () => {
  const large = frame("body", id, Array<string>(9).fill("x".repeat(1024 * 1024 - 16)));
  const live = directory(id, [large, criteria]);
  const { file, source } = sourceFixture([...live.controls, large, criteria], live.sha256);
  const attempted: string[] = [];
  const result = withArchivePhysicalFacts(file, (facts) => expunge.planClosedCatalogExport(parseLedger(source), file, [id], {
    ...facts, loadPayload(meta) { attempted.push(meta.kind); return facts.loadPayload(meta); },
  }));
  expect(result).toMatchObject({ value: { error: expect.stringContaining("budget"), code: 3 } });
  expect(attempted).not.toContain("body");
});

test("disconnected old controls and unclaimed payloads cannot hitchhike on a selected catalog", () => {
  for (const extra of [oldRoot.controls[0]!, frame("evidence", id, ["disconnected payload"])]) {
    // A singleton criteria leaf can already be reachable in the current tree, so create a distinct older root.
    const frameToAdd = chunks.some(({ lines }) => lines[1] === extra.lines[1]) ? directory(id, [note1, evidence]).controls.at(-1)! : extra;
    const altered = [...chunks, { kind: "frame" as const, lines: frameToAdd.lines }];
    const result = inspectSerializedExport(serialize(altered), { owner, routes: [asRoute(altered)] });
    expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringMatching(/unclaimed/u) }]);
  }
});

test("the explicit root must be unique, belong to the exact row, and not be a quoted marker", () => {
  for (const prefix of [[], [rootChunk, rootChunk], [{ kind: "inline" as const, lines: [catalogPtr(root, "8")] }],
    [{ kind: "inline" as const, lines: ["~~~md", catalogPtr(root), "~~~"] }]]) {
    const altered = [...prefix, ...chunks.slice(1)];
    const result = inspectSerializedExport(serialize(altered), { owner, routes: [asRoute(altered)] });
    expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringMatching(/root/u) }]);
  }
});

test("reachable catalog envelopes can be selected byte-for-byte only with an explicit internal opt-in", () => {
  const { file, archive } = sourceFixture();
  const before = readFileSync(archive);
  const selected = [controls.find(({ identity }) => identity.sha256 === root)!, evidence];
  const identities = selected.map(({ identity }) => identity);
  const refused = withArchivePhysicalFacts(file, (facts) => facts.selectedEnvelopes(identities));
  expect(refused).toMatchObject({ value: { problem: "archive frame scan is not complete" } });
  const result = withArchivePhysicalFacts(file, (facts) => facts.selectedEnvelopes(identities, undefined, { allowIssueCatalog: true }));
  expect(result).toMatchObject({ value: { value: selected.map(({ lines }) => lines) } });
  expect(readFileSync(archive)).toEqual(before);
});

test("internal source selection seals only the live exact owner's original envelopes in the prepared bytes", () => {
  const unrelated = directory("8", [frame("evidence", "8", ["other owner"])]);
  const former = directory(id, [note1, evidence]);
  const oldOnly = former.controls.filter(({ identity }) => !controls.some((live) => live.identity.sha256 === identity.sha256));
  const originalControls = controls.map(({ identity, lines }) => ({ identity, lines: lines.map((line) => line === "~~~" ? "~~~~~" : line) }));
  const { file, source, archive } = sourceFixture([...unrelated.controls, ...oldOnly, ...originalControls, ...members]);
  const archiveBefore = readFileSync(archive);
  const target = along(file, path);
  const planned = withArchivePhysicalFacts(file, (facts) => expunge.planClosedCatalogExport(parseLedger(source), file, [id], facts));
  if (!("value" in planned) || "error" in planned.value) throw new Error(JSON.stringify(planned));
  const plan = planned.value;
  expect(plan.rows).toEqual([row]);
  expect(plan.attachments[0]?.chunks).toEqual([[catalogPtr(root)]]);
  const rawFrames = plan.attachments[0]!.frames!;
  expect(rawFrames).toHaveLength(controls.length + members.length);
  for (const frame of [...originalControls, ...members]) expect(rawFrames).toContainEqual(frame.lines);
  const prepared = expunge.prepareExpungeTarget(file, target, plan.header, plan.rows, plan.attachments, { allowIssueCatalog: true });
  if ("refusal" in prepared) throw new Error(prepared.refusal);
  const proof = expunge.provePreparedExpungeTarget(prepared, owner, plan, []);
  if ("problem" in proof) throw new Error(proof.problem);
  expect(inspectSerializedExport(prepared.next, { owner, routes: [{ ...proof.proofs[0]!, path, owner, line: 0 }] }).proofs).toEqual([proved]);
  expect(readFileSync(file, "utf8")).toBe(source);
  expect(readFileSync(archive)).toEqual(archiveBefore);
  expect(existsSync(target)).toBe(false);
});

test("internal selection carries a catalog body's existing exclusive inline evidence definition", () => {
  const inlineEvidence = ["<a id=\"issuemd-evidence-8a\"></a>", "", "### Evidence from Issue #8a", "", "~~~", "The original linked inline evidence.", "~~~"];
  const linked = frame("body", id, [...body.lines.slice(3, -2), "", "**复核记录**： [移动证据](#issuemd-evidence-8a)"]);
  const live = directory(id, [linked, criteria, evidence]);
  const { file, source } = sourceFixture([...live.controls, linked, criteria, evidence], live.sha256, row, `${inlineEvidence.join("\n")}\n\n`);
  const planned = withArchivePhysicalFacts(file, (facts) => expunge.planClosedCatalogExport(parseLedger(source), file, [id], facts));
  if (!("value" in planned) || "error" in planned.value) throw new Error(JSON.stringify(planned));
  expect(planned.value.attachments[0]?.chunks).toEqual([[catalogPtr(live.sha256)], inlineEvidence]);
  const prepared = expunge.prepareExpungeTarget(file, along(file, path), planned.value.header, planned.value.rows, planned.value.attachments, { allowIssueCatalog: true });
  if ("refusal" in prepared) throw new Error(prepared.refusal);
  expect(expunge.provePreparedExpungeTarget(prepared, owner, planned.value, [])).toHaveProperty("proofs");
});

test("a catalog note can supersede inline history while kept body and inline criteria stay exact", () => {
  const kept = serializeKeptBodyV3(id, "exact suffix", ["**保留**：逐字正文。"]).join("\n");
  const inlineNote = note1.lines.slice(3, -2);
  const live = directory(id, [note2]);
  const inlineRow = row.replace("概要（全文已外移）", "逐字判据");
  const parts: ExportChunkProof[] = [
    { kind: "inline", lines: [catalogPtr(live.sha256)] },
    { kind: "inline", lines: kept.split("\n") },
    { kind: "inline", lines: inlineNote },
    ...[...live.controls, note2].map(({ lines }) => ({ kind: "frame" as const, lines })),
  ];
  const read = (content: ExportChunkProof[]) => inspectSerializedExport(serialize(content, inlineRow), {
    owner, routes: [asRoute(content, id, inlineRow)], bundleIds: new Set([id]),
  });
  const result = read(parts);
  expect(result.proofs).toEqual([proved]);
  expect(result.bundles).toEqual([{ id, header, row: inlineRow, chunks: parts }]);
  expect(read(parts.filter(({ lines }) => lines !== inlineNote)).proofs).toEqual([{
    id, state: "damaged", reason: expect.stringContaining("supersedes 8a.1"),
  }]);
});

test("a retained inline note that corrects an older catalog member can be planned without editing the source", () => {
  const live = directory(id, [note1]);
  const kept = serializeKeptBodyV3(id, "exact suffix", ["**保留**：逐字正文。"]).join("\n");
  const inlineNote = note2.lines.slice(3, -2).join("\n");
  const { file, source } = sourceFixture([...live.controls, note1], live.sha256, row.replace("概要（全文已外移）", "逐字判据"), `${kept}\n\n${inlineNote}\n\n`);
  const planned = withArchivePhysicalFacts(file, (facts) => expunge.planClosedCatalogExport(parseLedger(source), file, [id], facts));
  if (!("value" in planned) || "error" in planned.value) throw new Error(JSON.stringify(planned));
  expect(planned.value.attachments[0]?.chunks).toEqual([[catalogPtr(live.sha256)], kept.split("\n"), inlineNote.split("\n")]);
  const target = along(file, path);
  const prepared = expunge.prepareExpungeTarget(file, target, planned.value.header, planned.value.rows, planned.value.attachments, { allowIssueCatalog: true });
  if ("refusal" in prepared) throw new Error(prepared.refusal);
  expect(expunge.provePreparedExpungeTarget(prepared, owner, planned.value, [])).toHaveProperty("proofs");
  expect(readFileSync(file, "utf8")).toBe(source);
  expect(existsSync(target)).toBe(false);
});

test("large nonsemantic evidence streams but oversized catalog closure work stays incomplete", () => {
  const lines = Array<string>(9).fill("x".repeat(1024 * 1024 - 16));
  for (const kind of ["evidence", "body"] as const) {
    const large = frame(kind, id, lines);
    const live = directory(id, [criteria, large]);
    const parts: ExportChunkProof[] = [
      { kind: "inline", lines: [catalogPtr(live.sha256)] },
      ...[...live.controls, criteria, large].map(({ lines }) => ({ kind: "frame" as const, lines })),
    ];
    const result = inspectSerializedExport(serialize(parts), { owner, routes: [asRoute(parts)], match: () => true });
    if (kind === "body") {
      expect(result.proofs).toEqual([{ id, state: "not-checked", reason: expect.stringContaining("work budget") }]);
      expect(result.hits).toEqual([]);
    } else expect(result.proofs).toEqual([proved]);
  }
});

test("selective relocation stages only the chosen catalog route while preserving the old mixed export bytes", () => {
  const file = fixture(canonical);
  const legacy = asRoute([], "8", otherRow);
  const old = along(file, path);
  const bytes = Buffer.from(serialize(chunks).toString().replace(row, `${otherRow}\n${row}`));
  writeFileSync(old, bytes);
  const source = inspectVerifiedExport(old, { owner, routes: [legacy, asRoute(chunks)], bundleIds: new Set([id]) });
  expect(source.proofs).toEqual([{ id: "8", state: "verified" }, proved]);
  expect(source.bundles?.map(({ id }) => id)).toEqual([id]);
  const target = along(file, "moved.md");
  const bundle = source.bundles![0]!;
  const attachments = [{ id, chunks: bundle.chunks.filter(({ kind }) => kind === "inline").map(({ lines }) => lines), frames: bundle.chunks.filter(({ kind }) => kind === "frame").map(({ lines }) => lines) }];
  const prepared = expunge.prepareExpungeTarget(file, target, bundle.header, [bundle.row], attachments, { allowIssueCatalog: true });
  if ("refusal" in prepared) throw new Error(prepared.refusal);
  expect(prepared.next.toString()).not.toContain(otherRow);
  const proof = proveExpungeOutput(prepared.next, owner, prepared.recordedPath, bundle.header, [bundle], []);
  expect(proof).toEqual({ proofs: [{ id, sha256: asRoute(chunks, id, row, "moved.md").sha256 }] });
  expect(readFileSync(old)).toEqual(bytes);
  expect(existsSync(target)).toBe(false);
});

test("live-catalog expunge and relocation of a verified catalog bundle are gated before any publication", async () => {
  const live = sourceFixture();
  const target = along(live.file, "new.md");
  const bytes = readFileSync(live.archive);
  const expunged = await run(["expunge", live.file, id, "--to", target, "--dry-run"]);
  expect(expunged.code).not.toBe(0);
  expect(readFileSync(live.file, "utf8")).toBe(live.source);
  expect(readFileSync(live.archive)).toEqual(bytes);
  expect(existsSync(target)).toBe(false);

  const route = asRoute(chunks);
  const proof = encodeExportProofGroup(owner, path, [route]);
  if (!proof) throw new Error("fixture proof not encodable");
  const retired = `<!-- issuemd:expunged: ${id} -->\n<!-- issuemd:expunged-proof-required:v2 ${id} -->\n${proof}\n${canonical}`;
  const copy = fixture(retired);
  const old = along(copy, path);
  const moved = along(copy, "moved.md");
  writeFileSync(old, serialize(chunks));
  const checked = await run(["check", copy, "--strict", "--json"]);
  expect(checked.code, checked.stderr || checked.stdout).toBe(0);
  const result = await run(["expunge", copy, id, "--relocate", "--to", moved, "--dry-run"]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("catalog export publication is disabled");
  expect(readFileSync(copy, "utf8")).toBe(retired);
  expect(readFileSync(old)).toEqual(serialize(chunks));
  expect(existsSync(moved)).toBe(false);
});
