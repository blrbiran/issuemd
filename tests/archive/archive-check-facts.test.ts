import { expect, test } from "bun:test";
import { chmodSync, linkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as archive from "../../src/archive-file.js";
import { foldClaims, ledgerClaims, materializedSource, withArchiveFacts, type FrameHeader } from "../../src/archive-check-facts.js";
import { __setTestHook } from "../../src/io.js";
import { parseLedger } from "../../src/ledger.js";
import { checkParsedLedger } from "../../src/ledger-check.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";
import { archiveReservationFactsOf, readArchiveReservationFacts } from "../zh.js";
import * as zhw from "../zh.js";

const { fixture } = round42Fixtures("check-facts");
const date = "2026-12-04";
const evidence = (key: string, payload: string[]) => zhw.serializeArchiveFrame({ kind: "evidence", key, date, label: "复核", blocks: 1, payload });
const body = (key: string, payload: string[]) => zhw.serializeArchiveFrame({ kind: "body", key, date, payload });
const makeArchive = (...lines: string[]) => [...zhw.ARCHIVE_HEADER("x.md"), "", ...lines].join("\n");

function stored(bytes: Buffer | string) {
  const ledger = fixture();
  writeFileSync(join(ledger, "..", "x.archive.md"), bytes);
  return ledger;
}

test("check need not read detached body payloads back after verifying their frames", () => {
  const ledger = parseLedger(canonicalLedger());
  const ledgerPath = stored(makeArchive(...body("1000", ["older text"]), ...body("1001", ["other text"])));
  const read = withArchiveFacts(ledgerPath, (source) => {
    const loaded: string[] = [];
    const report = checkParsedLedger(ledger, ledgerPath, {
      archiveSource: { ...source, load(frame) { loaded.push(frame.key); return source.load(frame); } },
      includeUnclaimedFrames: true,
    });
    return { loaded, unclaimed: report.archive?.unclaimedFrames ?? [], orphan: report.archive?.orphanFrames ?? [] };
  });
  expect(read).toEqual({ name: "x.archive.md", value: { loaded: [], unclaimed: [], orphan: [] } });
});

test("raw close-note markers are recognized by check but only payload markers are reused", () => {
  const rawNote = "<!-- issuemd:archived kind=close-note key=2.1 sha256=fedcba9876543210 -->";
  const payloadNote = "<!-- issuemd:archived kind=close-note key=2.2 sha256=fedcba9876543210 -->";
  const ledger = parseLedger(canonicalLedger().replace("## 附录", `\n\`\`\`md\n${rawNote}\n\`\`\`\n\n## 附录`));
  const parsed = archive.parseArchive(Buffer.from(makeArchive(...evidence("2", [payloadNote]))));
  const rawKey = ["close-note", "2.1", "fedcba9876543210"].join("\0");
  const payloadKey = ["close-note", "2.2", "fedcba9876543210"].join("\0");
  expect([...materializedSource({ parsed }).claims(ledger)]).toEqual([rawKey, payloadKey]);
  expect([...foldClaims(ledger, [payloadNote], true, "reuse")]).toEqual([payloadKey]);
});

test("a payload line carrying a close-note pointer contributes its identity", () => {
  const note = "<!-- issuemd:archived kind=close-note key=2.1 sha256=fedcba9876543210 -->";
  const parsed = archive.parseArchive(Buffer.from(makeArchive(...evidence("2", [note]))));
  const source = materializedSource({ parsed });
  expect([...source.claims(parseLedger(canonicalLedger()))]).toContain("close-note\0" + "2.1\0" + "fedcba9876543210");
});

test("foldClaims and ledgerClaims agree when the payload fold is precomputed", () => {
  const ledger = parseLedger(canonicalLedger());
  const payloads = [["<!-- issuemd:archived kind=evidence key=2 sha256=0123456789abcdef -->"], ["plain"]];
  const folded = foldClaims(ledger, payloads.flat(), false);
  const precomputed = new Set<string>();
  for (const payload of payloads) for (const line of payload) {
    const marker = /^<!-- issuemd:archived kind=(body|evidence|section|criteria) key=(\S+) sha256=([0-9a-f]{16}) -->$/.exec(line);
    if (marker) precomputed.add(`${marker[1]}\0${marker[2]}\0${marker[3]}`);
  }
  expect([...ledgerClaims(ledger, precomputed, false)].sort()).toEqual([...folded].sort());
});

test("materialized source keeps one payload array per frame and full sha256", () => {
  const parsed = archive.parseArchive(Buffer.from(makeArchive(...evidence("2", ["a", "b"]))));
  const source = materializedSource({ parsed });
  const frame = source.frames[0]!;
  expect(frame.sha256).toHaveLength(64);
  expect(source.load(frame)).toBe(source.load(frame));
  expect(source.load(frame)).toEqual(["a", "b"]);
});

test("only section frames keep a heading", () => {
  const section = zhw.serializeArchiveFrame({ kind: "section", key: "s-0123456789ab", title: "载荷", date, payload: ["x"] });
  const parsed = archive.parseArchive(Buffer.from(makeArchive(...section, ...evidence("2", ["y"]))));
  const source = materializedSource({ parsed });
  const headers = source.frames as FrameHeader[];
  expect(headers.find(({ kind }) => kind === "section")?.heading).toContain("载荷");
  expect(headers.find(({ kind }) => kind === "evidence")?.heading).toBeUndefined();
});

test("manifest retains section headings and reports file bytes", () => {
  const section = zhw.serializeArchiveFrame({ kind: "section", key: "s-0123456789ab", title: "载荷", date, payload: ["x"] });
  const bytes = Buffer.from(makeArchive(...section, ...evidence("2", ["y"])));
  const ledger = stored(bytes);
  const read = archive.withArchiveManifest(ledger, (manifest) => ({
    bytes: manifest.bytes,
    headings: manifest.frames.map((frame) => frame.heading),
    kinds: manifest.frames.map((frame) => frame.kind),
  }));
  expect(read).toEqual({
    name: "x.archive.md",
    value: { bytes: bytes.length, headings: [expect.stringContaining("载荷"), undefined], kinds: ["section", "evidence"] },
  });
});
test("streamed facts match the materialized source on frames, claims and bytes", () => {
  const ledger = parseLedger(canonicalLedger());
  const bytes = Buffer.from(makeArchive(
    ...evidence("2", ["原文😀", ""]),
    ...body("3", ["正文", ""]),
    ...zhw.serializeArchiveFrame({ kind: "close-note", key: "2.1", date, payload: ["note"] }),
    ...zhw.serializeArchiveFrame({ kind: "section", key: "s-0123456789ab", title: "载荷", date, payload: ["x"] }),
  ));
  const ledgerPath = stored(bytes);
  const parsed = archive.parseArchive(bytes);
  const materialized = materializedSource({ name: "x.archive.md", parsed, bytes: bytes.length });
  const read = withArchiveFacts(ledgerPath, (source) => ({
    frames: source.frames.map(({ kind, key, sha256, line, end, heading }) => [kind, key, sha256, line, end, heading]),
    claims: [...source.claims(ledger)].sort(),
    bytes: source.bytes,
    duplicates: source.duplicates,
    problems: source.problems,
    encoding: source.encoding,
    payloads: source.frames.map((frame) => source.load(frame)),
    twice: source.frames.map((frame) => source.load(frame) === source.load(frame)),
  }));
  expect("value" in read).toBe(true);
  if (!("value" in read)) return;
  const value = read.value;
  expect(value.frames).toEqual(materialized.frames.map(({ kind, key, sha256, line, end, heading }) => [kind, key, sha256, line, end, heading]));
  expect(value.claims).toEqual([...materialized.claims(ledger)].sort());
  expect(value.bytes).toBe(bytes.length);
  expect(value.duplicates).toBe(parsed.duplicates);
  expect(value.problems).toEqual(parsed.problems);
  expect(value.encoding).toBe(parsed.encoding);
  expect(value.payloads).toEqual(materialized.frames.map((frame) => materialized.load(frame)));
  expect(value.twice.every(Boolean)).toBe(true);
});

test("metadata append probes and buffered preparation agree on refusal and recovery inputs", () => {
  const payload = ["本文😀"];
  const frame = body("1", payload);
  const healthy = makeArchive(...frame, "");
  const cases = [
    ["healthy", healthy, "", []],
    ["missing", undefined, "which is not beside it", [{ kind: "body", id: "1", sha16: archive.payloadSha(payload).slice(0, 16) }]],
    ["duplicate", makeArchive(...frame, "", ...frame, ""), "", [{ kind: "body", id: "1", sha16: archive.payloadSha(payload).slice(0, 16) }]],
    ["dangling", healthy, "does not hold", [{ kind: "body", id: "1", sha16: "deadbeefdeadbeef" }]],
    ["wrong owner", healthy.replace("ledger=x.md", "ledger=y.md"), "records ledger 'y.md'", []],
    ["torn", makeArchive(...frame.slice(0, -1)), "not a complete frame", []],
    ["bom before crlf", "﻿" + healthy.replaceAll("\n", "\r\n"), "has a BOM", []],
    ["crlf", healthy.replaceAll("\n", "\r\n"), "has CRLF line endings", []],
    ["invalid before bom", Buffer.concat([Buffer.from("﻿" + healthy), Buffer.from([0xff])]), "has invalid UTF-8", []],
  ] as const;
  for (const [name, bytes, problem, pointers] of cases) {
    const path = bytes === undefined ? fixture() : stored(bytes);
    const prepared = archive.prepareArchive(path, { pointers });
    const probe = archive.probeArchive(path, { pointers });
    expect(probe, name).toEqual("refusal" in prepared ? prepared : undefined);
    if (problem) expect(probe?.refusal, name).toContain(problem);
    else expect(probe, name).toBeUndefined();
  }
});

test("the probe reads the files, not this process's permissions; preparing a write still asks (#491)", () => {
  const path = stored(makeArchive(...body("1", ["text"]), ""));
  chmodSync(join(path, "..", "x.archive.md"), 0o444);
  if (process.getuid?.() === 0) return; // root ignores the mode
  expect(archive.probeArchive(path)).toBeUndefined();
  expect(archive.prepareArchive(path)).toMatchObject({ code: 2 });
});

test("a shared archive is refused before the probe decodes payloads", () => {
  const path = stored(makeArchive(...body("1", ["text"]), ""));
  const archivePath = join(path, "..", "x.archive.md");
  linkSync(archivePath, join(path, "..", "ordinary-twin.md"));
  const before = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let decoded = 0;
  __setTestHook((stage) => { if (stage === "archive-frame-payload") decoded++; });
  try {
    expect(archive.probeArchive(path)?.refusal).toContain("will not append to a shared file");
    expect(decoded).toBe(0);
  } finally {
    __setTestHook(undefined);
    if (before === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = before;
  }
});

test("streamed facts report a missing archive with sibling identities", () => {
  const ledgerPath = fixture();
  const read = withArchiveFacts(ledgerPath, () => "unreachable");
  expect(read).toMatchObject({ name: "x.archive.md", missing: true, problem: "'x.archive.md' is not beside the ledger" });
});

test("streamed and materialized check and reservation facts agree on 500 damaged archives", () => {
  let seed = 987654321;
  const next = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % n;
  const alphabet = ["plain", "原文😀", "", "<!-- issuemd:archived kind=evidence key=2 sha256=0123456789abcdef -->", "<!-- issuemd:archived kind=close-note key=2.1 sha256=fedcba9876543210 -->", "~~~", "见本台账 #93。", "也见 #19。"];
  const ledger = parseLedger(canonicalLedger());
  for (let iteration = 0; iteration < 500; iteration++) {
    const frames: string[][] = [];
    const count = 1 + next(5);
    for (let i = 0; i < count; i++) {
      const payload = Array.from({ length: 1 + next(4) }, () => alphabet[next(alphabet.length)]!);
      if (!payload.some((line) => line.trim() !== "")) payload[0] = "plain";
      const kind = ["evidence", "body", "close-note", "section"][next(4)]!;
      const key = kind === "section" ? "s-0123456789ab" : kind === "close-note" ? "2.1" : String(2 + next(3));
      frames.push(zhw.serializeArchiveFrame(
        kind === "section" ? { kind, key, title: "载荷", date, payload }
        : kind === "evidence" ? { kind, key, date, label: "复核", blocks: 1, payload }
        : { kind: kind as "body" | "close-note", key, date, payload },
      ));
    }
    let lines = [...zhw.ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((frame) => [...frame, ""])];
    // Deterministic damage: drop a line, corrupt a payload line, or truncate.
    const damage = next(4);
    if (damage === 1 && lines.length > 6) lines.splice(4 + next(lines.length - 5), 1);
    else if (damage === 2 && lines.length > 6) lines[4 + next(lines.length - 5)] = "changed";
    else if (damage === 3) lines = lines.slice(0, 4 + next(lines.length - 4));
    const bytes = Buffer.from(lines.join("\n"));
    const ledgerPath = stored(bytes);
    const parsed = archive.parseArchive(bytes);
    const materialized = materializedSource({ name: "x.archive.md", parsed, bytes: bytes.length });
    const read = withArchiveFacts(ledgerPath, (source) => ({
      frames: source.frames.map(({ kind, key, sha256, line, end }) => [kind, key, sha256, line, end]),
      claims: [...source.claims(ledger)].sort(),
      problems: source.problems,
      tornTail: source.tornTail,
      duplicates: source.duplicates,
      encoding: source.encoding,
      finalNewline: source.finalNewline,
    }));
    expect("value" in read).toBe(true);
    if (!("value" in read)) continue;
    expect(read.value.frames).toEqual(materialized.frames.map(({ kind, key, sha256, line, end }) => [kind, key, sha256, line, end]));
    expect(read.value.claims).toEqual([...materialized.claims(ledger)].sort());
    expect(read.value.problems).toEqual(parsed.problems);
    expect(read.value.tornTail).toBe(parsed.tornTail);
    expect(read.value.duplicates).toBe(parsed.duplicates);
    expect(read.value.encoding).toBe(parsed.encoding);
    expect(read.value.finalNewline).toBe(parsed.finalNewline);
    let expected: ReturnType<typeof archiveReservationFactsOf> | undefined;
    try {
      expected = archiveReservationFactsOf(parsed.frames, (frame) => frame.payload);
    } catch (error) {
      // A legacy pseudo-ledger can reject a payload with a trailing blank
      // line. Decline the optimized proof rather than treating it as empty.
      if (!(error instanceof TypeError)) throw error;
    }
    expect(readArchiveReservationFacts(ledgerPath)).toEqual(expected);
  }
}, 60000); // 500 archives on disk: 3.9 s alone, past 5 s under load (win32 run, round 73 Task 13b).
