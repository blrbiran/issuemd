import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, withArchivePhysicalFacts, type FrameIdentity } from "../../src/archive-file.js";
import { closedCatalogWitness, editClosedCatalog, emptyClosedCatalog } from "../../src/closed-issue-catalog.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { parseLedger } from "../../src/ledger.js";
import { prepareClosedCatalogReopen } from "../../src/write/closed-catalog-reopen.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-catalog-reopen-"));
const date = "2026-12-15";
const evidence = ["Original linked evidence."];
const body = ["### Issue 8: 已修项", "", "**外移记录**：Original evidence.",
  `<!-- issuemd:archived kind=evidence key=8 sha256=${payloadSha(evidence).slice(0, 16)} -->`];
const note = serializeCloseNote("8", date, 1, ["Keep historical review."]);
const detached = ["Evidence not inserted back into the body."];

function frame(kind: "body" | "close-note" | "evidence", key: string, payload: string[]) {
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

function plan(extra: readonly string[][] = [], archivedBody = body) {
  const storedBody = frame("body", "8", archivedBody);
  const full = root([storedBody, evidenceFrame, noteFrame, detachedFrame].map(({ identity }) => identity));
  const witness = closedCatalogWitness([full]);
  if ("problem" in witness) throw new Error(witness.problem);
  const ledger = `${canonical.replace("| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |", row).replace("## 怎么用",
    `<!-- issuemd:closed-catalog-witness:v1 count=1 sha256=${witness.sha256} -->\n\n## 怎么用`).trimEnd()}

### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->
<!-- issuemd:closed-catalog-root:v1 id=8 sha256=${full.sha256} -->
`;
  const file = fixture(ledger);
  const frames = [storedBody.raw, evidenceFrame.raw, noteFrame.raw, detachedFrame.raw, ...full.physical, ...extra];
  writeFileSync(file.replace(/x\.md$/u, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((lines) => [...lines, ""])].join("\n"));
  return withArchivePhysicalFacts(file, (archive) => prepareClosedCatalogReopen(parseLedger(ledger), archive, "8"));
}

test("reopening returns the original body and only releases its visible linked evidence", () => {
  const result = plan();
  expect(result).toMatchObject({ value: { body, root: fallback.sha256,
    restoredEvidence: [evidenceFrame.identity] } });
});

test("a physically duplicated body member cannot be handed back to the open issue", () => {
  expect(plan([bodyFrame.raw])).toMatchObject({ value: { problem: expect.stringContaining("physically ambiguous body") } });
});

test("a restored bare evidence marker never loses its catalog claim", () => {
  const noLabel = body.filter((line) => !line.startsWith("**外移记录**"));
  expect(plan([], noLabel)).toMatchObject({ value: { problem: expect.stringContaining("live evidence") } });
});
