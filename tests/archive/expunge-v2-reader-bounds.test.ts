import { expect, test } from "bun:test";
import { linkSync, mkdirSync, renameSync, truncateSync } from "node:fs";
import { join, resolve } from "node:path";
import { serializeArchiveFrame } from "../../src/archive-file.js";
import { inspectSerializedExport, inspectVerifiedExport, proofRoutesByPath, routeProof, type ExportChunkProof } from "../../src/expunge-proof.js";
import { tempDir, writer } from "../kit.js";

const dir = tempDir("issuemd-expunge-v2-reader-bounds-");
const fixture = writer(dir);
const owner = "x.md";
const path = "cold.md";
const id = "8b";
const header = ["| # | 状态 | P | 摘要 | 验收判据 |", "| --- | --- | --- | --- | --- |"] as const;
const row = "| 8b | 已修 | P1 | original row | proof |";
const details = ["真实细节", "second line"];
// The independently generated vector from expunge-v2-verification.test.ts.
const route = { owner, path, id, line: 1, sha256: "b87700a6ca08a99ca74ac00d42c572dfa29a49b0a7b1be0204c0aabffc7aeea2" };
const table = (heading: readonly [string, string], data: string) => [`# Expunged rows from ${owner}`, "", ...heading, data, ""].join("\n");
const attachment = (lines: readonly string[], info = "") => ["", `## Attachments of #${id}`, "", "```" + info, ...lines, "```", ""].join("\n");
const exported = table(header, row) + attachment(details);
const legacyClaims = (count: number) => new Set(Array.from({ length: count }, (_, index) => String(index + 1)));

test("combined route and legacy overflow returns one budget outcome before scanning", () => {
  const file = fixture(exported);
  let visits = 0;
  const result = inspectVerifiedExport(file, { owner, routes: [route], legacy: legacyClaims(100_000), match: () => { visits++; return true; } });
  expect(result.budget).toEqual(expect.any(String));
  expect(result.proofs).toEqual([]);
  expect(result.hits).toEqual([]);
  expect(visits).toBe(0);
});

test("exactly 100,000 combined route and legacy claims can be checked", () => {
  const result = inspectVerifiedExport(fixture(exported), { owner, routes: [route], legacy: legacyClaims(99_999) });
  expect(result.budget).toBeUndefined();
  expect(result.proofs).toHaveLength(100_000);
  expect(result.proofs[0]).toEqual({ id, state: "verified" });
});

for (const limit of ["byte", "line"] as const) {
  test(`known route owner damage survives the export ${limit} budget`, () => {
    const file = fixture(limit === "byte" ? exported : `${exported}\n${"x".repeat(1024 * 1024 + 1)}\n`);
    if (limit === "byte") truncateSync(file, 64 * 1024 * 1024 + 1);
    const wrongOwner = { ...route, id: "9", owner: "other.md" };
    const result = inspectVerifiedExport(file, { owner, routes: [route, wrongOwner], legacy: new Set(["10"]), match: () => true });
    expect(result.proofs).toEqual([
      { id, state: "not-checked", reason: expect.stringContaining("budget") },
      { id: "9", state: "damaged", reason: expect.stringContaining("owner") },
      { id: "10", state: "not-checked", reason: expect.stringContaining("budget") },
    ]);
    expect(result.hits).toEqual([]);
  });
}

test("a matcher budget aborts the scan and withholds already staged hits", () => {
  const result = inspectVerifiedExport(fixture(exported), {
    owner, routes: [route], match: (text) => text === details[0] ? "budget" : text === row,
  });
  expect(result.proofs).toEqual([{ id, state: "not-checked", reason: expect.stringContaining("budget") }]);
  expect(result.hits).toEqual([]);
});

test("indentation on the raw header, separator and row is part of each proof", () => {
  const indentedHeader = [` ${header[0]}`, `  ${header[1]}`] as const;
  const indentedRow = `   ${row}`;
  const raw = table(indentedHeader, indentedRow);
  const routed = { ...route, sha256: routeProof(owner, path, id, indentedHeader, indentedRow, []) };
  const inspect = (text: string) => inspectVerifiedExport(fixture(text), { owner, routes: [routed], match: () => true });
  const result = inspect(raw);
  expect(result.proofs).toEqual([{ id, state: "verified" }]);
  expect(result.hits).toEqual([{ id, line: 5, text: indentedRow }]);
  for (const line of [...indentedHeader, indentedRow]) {
    const changed = inspect(raw.replace(line, line.slice(1)));
    expect(changed.proofs).toEqual([{ id, state: "damaged", reason: expect.stringContaining("digest") }]);
    expect(changed.hits).toEqual([]);
  }
});

test("a four-space-indented row is outside the export table even with a matching digest", () => {
  const indentedRow = `    ${row}`;
  const routed = { ...route, sha256: routeProof(owner, path, id, header, indentedRow, []) };
  const result = inspectVerifiedExport(fixture(table(header, indentedRow)), { owner, routes: [routed] });
  expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringContaining("table boundary") }]);
});

for (const [kind, key] of [["criteria", id], ["close-note", `${id}.1`]] as const) {
  test(`a ${kind} frame requires a canonical key even with a matching route digest`, () => {
    const frame = serializeArchiveFrame({ kind, key, date: "2026-12-15", payload: details });
    const inspect = (lines: string[]) => {
      const sha256 = routeProof(owner, path, id, header, row, [{ kind: "frame", lines }]);
      const file = fixture(table(header, row) + attachment(lines, "issuemd-archive-frame-v2"));
      return inspectVerifiedExport(file, { owner, routes: [{ ...route, sha256 }], match: (line) => line === details[0] });
    };
    expect(inspect(frame).proofs).toEqual([{ id, state: "verified" }]);
    const noncanonical = frame.map((line) => line.replace(`#${key} `, `#0${key} `).replace(`key=${key} `, `key=0${key} `));
    const result = inspect(noncanonical);
    expect(result.proofs).toEqual([{ id, state: "damaged", reason: expect.stringContaining("key") }]);
    expect(result.hits).toEqual([]);
  });
}

test("inline chunks must precede embedded frames even with a matching route digest", () => {
  const frame = serializeArchiveFrame({ kind: "criteria", key: id, date: "2026-12-15", payload: ["criteria"] });
  const frameChunk: ExportChunkProof = { kind: "frame", lines: frame };
  const inlineChunk: ExportChunkProof = { kind: "inline", lines: details };
  const wrapFrame = ["```issuemd-archive-frame-v2", ...frame, "```", ""].join("\n");
  const wrapInline = ["```", ...details, "```", ""].join("\n");
  const prefix = `${table(header, row)}\n## Attachments of #${id}\n\n`;
  const read = (first: string, second: string, chunks: readonly ExportChunkProof[]) => {
    const sha256 = routeProof(owner, path, id, header, row, chunks);
    return inspectVerifiedExport(fixture(`${prefix}${first}\n${second}`), { owner, routes: [{ ...route, sha256 }] });
  };
  expect(read(wrapInline, wrapFrame, [inlineChunk, frameChunk]).proofs).toEqual([{ id, state: "verified" }]);
  expect(read(wrapFrame, wrapInline, [frameChunk, inlineChunk]).proofs).toEqual([
    { id, state: "damaged", reason: expect.stringContaining("inline") },
  ]);
});

test("serialized export candidates use the same complete verification and line limits", () => {
  const file = fixture(exported);
  const claims = { owner, routes: [route], match: (line: string) => line === details[0] };
  const candidate = inspectSerializedExport(Buffer.from(exported), claims);
  expect(candidate).toEqual(inspectVerifiedExport(file, claims));
  expect(candidate.proofs).toEqual([{ id, state: "verified" }]);
  const truncated = inspectSerializedExport(Buffer.from(exported.slice(0, -1)), claims);
  expect(truncated).toMatchObject({ proofs: [{ id, state: "damaged" }], hits: [] });
  const oversized = inspectSerializedExport(Buffer.from(`${exported}\n${"x".repeat(1024 * 1024 + 1)}\n`), claims);
  expect(oversized).toMatchObject({ proofs: [{ id, state: "not-checked" }], hits: [] });
});

test("a target under a missing path or a non-directory parent is missing", () => {
  const notDirectory = fixture("plain file\n");
  for (const absent of [join(dir, "missing.md"), join(notDirectory, path)]) {
    const result = inspectVerifiedExport(absent, { owner, routes: [route] });
    expect(result.exists).toBe(false);
    expect(result.proofs).toEqual([{ id, state: "missing", reason: expect.stringContaining("missing") }]);
  }
});

test("a target displaced during a scan is incomplete and withholds hits", () => {
  const file = fixture(exported);
  const result = inspectVerifiedExport(file, {
    owner,
    routes: [route],
    match: (line) => {
      if (line === details[0]) renameSync(file, `${file}.moved`);
      return true;
    },
  });
  expect(result.proofs).toEqual([{ id, state: "not-checked", reason: expect.stringContaining("changed") }]);
  expect(result.hits).toEqual([]);
});

test("a displaced parent of another hard-link alias invalidates the grouped observation", () => {
  const file = fixture(exported);
  const parent = join(dir, "alias-parent");
  const alias = join(parent, path);
  mkdirSync(parent);
  linkSync(file, alias);
  const claims: Parameters<typeof inspectVerifiedExport>[1] & { aliases: string[] } = {
    owner, routes: [route], aliases: [alias],
    match: (line) => { if (line === details[0]) renameSync(parent, `${parent}.moved`); return true; },
  };
  const result = inspectVerifiedExport(file, claims);
  expect(result.proofs).toEqual([{ id, state: "not-checked", reason: expect.stringContaining("changed") }]);
  expect(result.hits).toEqual([]);
});

test("repeated large header fields count against digest work, not only file size", () => {
  const headings = [`${header[0]} ${"x".repeat(512 * 1024)} |`, `${header[1]} --- |`];
  const routes = Array.from({ length: 140 }, (_, ix) => ({ ...route, id: String(ix + 1) }));
  const rows = routes.map(({ id }) => `| ${id} | 已修 | P1 | summary | criterion | |`);
  const text = [`# Expunged rows from ${owner}`, "", ...headings, ...rows, ""].join("\n");
  const checked = inspectSerializedExport(Buffer.from(text), { owner, routes });
  expect(checked.proofs[0]).toMatchObject({ state: "not-checked", reason: expect.stringContaining("digest work budget") });
});

test("route grouping can use resolved target keys and preserves recorded paths", () => {
  const ledgerDir = join(dir, "ledger");
  const alias = { ...route, id: "9", path: "../ledger/cold.md" };
  expect([...proofRoutesByPath([route, alias])]).toEqual([[path, [route]], [alias.path, [alias]]]);
  const target = resolve(ledgerDir, path);
  expect([...proofRoutesByPath([route, alias], (recorded) => resolve(ledgerDir, recorded))]).toEqual([[target, [route, alias]]]);
});
