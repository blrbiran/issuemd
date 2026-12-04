import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as archive from "./archive-file.js";
import { foldClaims, ledgerClaims, materializedSource, withArchiveFacts, type FrameHeader } from "./archive-check-facts.js";
import { parseLedger } from "./ledger.js";
import { claimedFrameIdentities } from "./ledger-check.js";
import { canonicalLedger, round42Fixtures } from "../tests/round42-fixtures.js";

const { fixture } = round42Fixtures("check-facts");
const date = "2026-12-04";
const evidence = (key: string, payload: string[]) => archive.serializeArchiveFrame({ kind: "evidence", key, date, label: "复核", blocks: 1, payload });
const body = (key: string, payload: string[]) => archive.serializeArchiveFrame({ kind: "body", key, date, payload });
const makeArchive = (...lines: string[]) => [...archive.ARCHIVE_HEADER("x.md"), "", ...lines].join("\n");

function stored(bytes: Buffer | string) {
  const ledger = fixture();
  writeFileSync(join(ledger, "..", "x.archive.md"), bytes);
  return ledger;
}

/** The materialized source must reproduce the claim set claimedFrameIdentities builds. */
test("materialized claims equal the existing claim fold", () => {
  const ledger = parseLedger(canonicalLedger());
  const parsed = archive.parseArchive(Buffer.from(makeArchive(
    ...evidence("2", ["原文😀", ""]),
    ...body("3", ["正文", ""]),
    ...archive.serializeArchiveFrame({ kind: "close-note", key: "2.1", date, payload: ["note"] }),
  )));
  const source = materializedSource({ name: "x.archive.md", parsed });
  expect([...source.claims(ledger)].sort()).toEqual([...claimedFrameIdentities(ledger, parsed.frames)].sort());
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
  const section = archive.serializeArchiveFrame({ kind: "section", key: "s-0123456789ab", title: "载荷", date, payload: ["x"] });
  const parsed = archive.parseArchive(Buffer.from(makeArchive(...section, ...evidence("2", ["y"]))));
  const source = materializedSource({ parsed });
  const headers = source.frames as FrameHeader[];
  expect(headers.find(({ kind }) => kind === "section")?.heading).toContain("载荷");
  expect(headers.find(({ kind }) => kind === "evidence")?.heading).toBeUndefined();
});

test("manifest retains section headings and reports file bytes", () => {
  const section = archive.serializeArchiveFrame({ kind: "section", key: "s-0123456789ab", title: "载荷", date, payload: ["x"] });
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
    ...archive.serializeArchiveFrame({ kind: "close-note", key: "2.1", date, payload: ["note"] }),
    ...archive.serializeArchiveFrame({ kind: "section", key: "s-0123456789ab", title: "载荷", date, payload: ["x"] }),
  ));
  const ledgerPath = stored(bytes);
  const parsed = archive.parseArchive(bytes);
  const materialized = materializedSource({ name: "x.archive.md", parsed, bytes: bytes.length });
  const read = withArchiveFacts(ledgerPath, ledger, (source) => ({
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

test("streamed facts report a missing archive with sibling identities", () => {
  const ledgerPath = fixture();
  const read = withArchiveFacts(ledgerPath, parseLedger(canonicalLedger()), () => "unreachable");
  expect(read).toMatchObject({ name: "x.archive.md", missing: true, problem: "'x.archive.md' is missing" });
});

test("streamed and materialized facts agree on 500 deterministic damaged archives", () => {
  let seed = 987654321;
  const next = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % n;
  const alphabet = ["plain", "原文😀", "", "<!-- issuemd:archived kind=evidence key=2 sha256=0123456789abcdef -->", "<!-- issuemd:archived kind=close-note key=2.1 sha256=fedcba9876543210 -->", "~~~"];
  const ledger = parseLedger(canonicalLedger());
  for (let iteration = 0; iteration < 500; iteration++) {
    const frames: string[][] = [];
    const count = 1 + next(5);
    for (let i = 0; i < count; i++) {
      const payload = Array.from({ length: 1 + next(4) }, () => alphabet[next(alphabet.length)]!);
      if (!payload.some((line) => line.trim() !== "")) payload[0] = "plain";
      const kind = ["evidence", "body", "close-note", "section"][next(4)]!;
      const key = kind === "section" ? "s-0123456789ab" : kind === "close-note" ? "2.1" : String(2 + next(3));
      frames.push(archive.serializeArchiveFrame(
        kind === "section" ? { kind, key, title: "载荷", date, payload }
        : kind === "evidence" ? { kind, key, date, label: "复核", blocks: 1, payload }
        : { kind: kind as "body" | "close-note", key, date, payload },
      ));
    }
    let lines = [...archive.ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((frame) => [...frame, ""])];
    // Deterministic damage: drop a line, corrupt a payload line, or truncate.
    const damage = next(4);
    if (damage === 1 && lines.length > 6) lines.splice(4 + next(lines.length - 5), 1);
    else if (damage === 2 && lines.length > 6) lines[4 + next(lines.length - 5)] = "changed";
    else if (damage === 3) lines = lines.slice(0, 4 + next(lines.length - 4));
    const bytes = Buffer.from(lines.join("\n"));
    const ledgerPath = stored(bytes);
    const parsed = archive.parseArchive(bytes);
    const materialized = materializedSource({ name: "x.archive.md", parsed, bytes: bytes.length });
    const read = withArchiveFacts(ledgerPath, ledger, (source) => ({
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
  }
});
