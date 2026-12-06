import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame } from "./archive-file.js";
import { bodyBlocks, parseLedger } from "./ledger.js";
import { checkLedger } from "./ledger-check.js";

const date = "2026-12-04";
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

/** Replace #2's whole body payload after its heading, as a close would archive it. */
function withBody(payload: string[]): string {
  const start = "## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n";
  const from = canonical.indexOf(start) + start.length;
  const end = canonical.indexOf("\n\n### Issue 3:");
  return canonical.slice(0, from) + payload.join("\n") + canonical.slice(end);
}

/** The payload a real close archives for #2: every line after the heading. */
function bodyPayload(source: string): string[] {
  const ledger = parseLedger(source);
  const block = bodyBlocks(ledger).find((candidate) => candidate.id.start === 2)!;
  return ledger.lines.slice(block.line, block.end);
}

function archiveOf(payload: string[]): ReturnType<typeof parseArchive> {
  return parseArchive(Buffer.from([
    ...ARCHIVE_HEADER("x.md"), "",
    ...serializeArchiveFrame({ kind: "body", key: "2", date, payload }),
  ].join("\n") + "\n"));
}

const w288 = (source: string, parsed: ReturnType<typeof parseArchive>) =>
  checkLedger(source, "x.md", { archive: { name: "x.archive.md", parsed }, includeUnclaimedFrames: true })
    .warnings.filter((warning) => warning.code === "W288");

test("an unclaimed frame whose payload equals the open body is W288", () => {
  const source = withBody(["**现象**：archived text"]);
  expect(w288(source, archiveOf(bodyPayload(source)))).toHaveLength(1);
});

test("materialized check compares payload text, not its recorded sha", () => {
  const source = withBody(["**现象**：archived text"]);
  const payload = bodyPayload(source);
  const parsed = archiveOf(payload);
  // Hand-edit the payload, keeping the frame's recorded sha (which still names
  // the body's bytes). Text comparison sees a difference; a hash fast path
  // would wrongly call it equal.
  parsed.frames[0]!.payload = payload.map((line) => line.replace("archived", "editedxx"));
  expect(payloadSha(payload)).toBe(parsed.frames[0]!.sha256);
  expect(w288(source, parsed)).toHaveLength(0);
});

test("materialized check never treats a lone surrogate body as equal to a frame", () => {
  const source = withBody(["**现象**：text \ud800 here"]);
  const payload = bodyPayload(source);
  const parsed = archiveOf(payload);
  // The archive round-trips through UTF-8: the file one holds U+FFFD, while
  // the in-memory body still holds the surrogate. Their hashes agree.
  expect(payload.join("\n")).toContain("\ud800");
  expect(parsed.frames[0]!.payload.join("\n")).toContain("\ufffd");
  expect(payloadSha(payload)).toBe(parsed.frames[0]!.sha256);
  expect(w288(source, parsed)).toHaveLength(0);
});
