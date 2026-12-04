import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as archive from "./archive-file.js";
import { foldClaims, ledgerClaims, materializedSource, type FrameHeader } from "./archive-check-facts.js";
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