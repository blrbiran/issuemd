import { expect, test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type FrameInput } from "../../src/archive-file.js";

import { run } from "../../src/cli.js";
import { freedIds, freedIdsWithArchiveFacts } from "../../src/drop.js";
import { parseLedger } from "../../src/ledger.js";

import { __setTestHook } from "../../src/io.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";
import { archiveWrites } from "../kit.js";
import { ARCHIVE_HEADER, archiveReservationFactsOf, archivedCitations, archivedCitationsOf, readArchiveReservationFacts, serializeArchiveFrame } from "../zh.js";

const { fixture } = round42Fixtures("reservations");
const date = "2026-12-05";
const evidence: FrameInput = { kind: "evidence", key: "2", date, label: "复核", blocks: 1, payload: [
  "本台账后续记录如下", "见 #92 的结果。", "", "| # | 结果 |", "|---|---|", "| 84 | 保留 |",
] };
const section: FrameInput = { kind: "section", key: "s-0123456789ab", date, title: "历史", payload: ["## 历史", "", "见 #31。"] };
const frames: FrameInput[] = [
  evidence, { kind: "body", key: "2", date, payload: ["见本台账 #44"] },
  { kind: "close-note", key: "83.1", date, payload: ["见本台账 #45"] }, section,
];
const project = (input: (FrameInput & { line?: number })[]) => archiveReservationFactsOf(input, (frame) => frame.payload);

test("one load by frame projects ordered evidence rows and prose, not body or note payloads", () => {
  const loaded: string[] = [];
  const facts = archiveReservationFactsOf(frames, (frame) => {
    loaded.push(frame.kind);
    return frame.payload;
  });
  expect(loaded).toEqual(["evidence", "section"]);
  expect(facts.cited).toEqual([{ ids: [{ start: 84, end: 84, suffix: "" }], archived: { kind: "evidence", key: "2" } }]);
  expect(facts.notes).toEqual([{ kind: "close-note", key: "83.1" }]);
  expect(facts.prose.map(({ id, local, archived }) => ({ id, local, archived }))).toEqual([
    { id: "92", local: true, archived: { kind: "evidence", key: "2" } },
    { id: "31", local: undefined, archived: { kind: "section", key: "s-0123456789ab" } },
  ]);
});

test("citation-only reads skip parsing evidence without pipes and preserve visible table IDs", () => {
  const pipeFree = { kind: "evidence", key: "1", payload: ["本台账后续记录如下", "见 #92 的结果。"] };
  const visible = { kind: "evidence", key: "2", payload: [...evidence.payload] };
  const hidden = { kind: "evidence", key: "3", payload: ["```md", ...evidence.payload, "```"] };
  const unavailable = { kind: "evidence", key: "4", payload: undefined };
  const body = { kind: "body", key: "5", payload: [...evidence.payload] };
  const expected = [{ ids: [{ start: 84, end: 84, suffix: "" }], archived: { kind: "evidence", key: "2" } }];
  const loaded: string[] = [];
  let parses = 0;
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "parse-ledger") parses++; });
  try {
    expect(archivedCitationsOf([pipeFree, visible, hidden, unavailable, body], (frame) => {
      loaded.push(frame.key);
      return frame.payload;
    })).toEqual(expected);
    expect(loaded).toEqual(["1", "2", "3", "4"]);
    expect(parses).toBe(2);

    parses = 0;
    expect(archivedCitations({ frames: [pipeFree, visible, hidden, body].map((frame) => ({ ...frame, payload: [...frame.payload] })) })).toEqual(expected);
    expect(parses).toBe(2);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
  expect(archiveReservationFactsOf([pipeFree], (frame) => frame.payload).prose.map(({ id }) => id)).toEqual(["92"]);
  expect(() => archivedCitationsOf([pipeFree], () => { throw new Error("archive changed"); })).toThrow("archive changed");
});

test("archive proof compares ceiling on each side of a move and appends candidate frame facts", () => {
  const text = canonicalLedger();
  const before = parseLedger(text.replace("\n## 怎么用", "\n<!-- issuemd:high-water: 40 -->\n\n## 怎么用"));
  const after = parseLedger(text);
  const history = project(frames);
  expect(freedIdsWithArchiveFacts(before, after, history)).toBe("#31 in archived section frame s-0123456789ab, the highest id 40");
  expect(freedIds(before, after, { frames })).toBe(freedIdsWithArchiveFacts(before, after, history));

  const inBody = parseLedger(text.replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：见本台账 #92 的结果。"));
  expect(freedIdsWithArchiveFacts(inBody, after, project([]))).toBe("#92 at L56");
  expect(freedIdsWithArchiveFacts(inBody, after, project([]), project([evidence]))).toBe("");
});

test("advice reads an independent archive snapshot and refuses to fabricate facts on bad ownership", () => {
  const path = fixture(canonicalLedger(), "ledger.md");
  const sidecar = join(dirname(path), "ledger.archive.md");
  const store = (name: string, frames: FrameInput[]) => {
    const next = sidecar + ".next";
    writeFileSync(next, [
      ...ARCHIVE_HEADER(name), "", ...frames.flatMap((frame) => [...serializeArchiveFrame(frame), ""]),
    ].join("\n"), { flag: "wx" });
    renameSync(next, sidecar);
  };
  expect(readArchiveReservationFacts(path)).toEqual(project([]));
  store("ledger.md", [evidence]);
  const first = readArchiveReservationFacts(path);
  expect(first).toEqual(project([{ ...evidence, line: 4 }]));
  expect(first?.prose[0]?.archived).toMatchObject({ line: 8, column: 3 });
  store("ledger.md", [section]);
  expect(readArchiveReservationFacts(path)).toEqual(project([{ ...section, line: 4 }]));
  expect(first?.prose[0]?.id).toBe("92");
  store("different.md", [evidence]);
  expect(readArchiveReservationFacts(path)).toBeUndefined();
  writeFileSync(sidecar, "bad header\n");
  expect(readArchiveReservationFacts(path)).toBeUndefined();
});

test.skipIf(!archiveWrites)("body uses the selected archive for reservations without reopening a separate manifest", async () => {
  const path = fixture(canonicalLedger().replace("\n### Issue 3:",
    "\n**第一轮复核（2026-11-01）**：Old evidence.\n\n**第二轮复核（2026-11-10）**：Keep this.\n\n### Issue 3:"), "ledger.md");
  writeFileSync(join(dirname(path), "ledger.archive.md"), [
    ...ARCHIVE_HEADER("ledger.md"), "", ...serializeArchiveFrame(evidence), "",
  ].join("\n"), { flag: "wx" });
  const args = ["body", path, "2", "--to-archive", "--keep-latest", "1", "--dry-run"];
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let projections = 0;
  let fail = false;
  __setTestHook((stage) => {
    if (stage !== "archive-manifest-read") return;
    projections++;
    if (fail) throw new Error("cannot read reservation manifest");
  });
  try {
    const preview = await run(args);
    expect(preview.code).toBe(0);
    expect(preview.stdout).toContain("-**第一轮复核（2026-11-01）**：Old evidence.");
    expect(projections).toBe(0);
    fail = true;
    expect(await run(args)).toEqual(preview);
    expect(projections).toBe(0);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test.skipIf(!archiveWrites)("close skips the advisory scan when local reservations cannot be freed", async () => {
  const path = fixture(canonicalLedger(), "ledger.md");
  writeFileSync(join(dirname(path), "ledger.archive.md"), [
    ...ARCHIVE_HEADER("ledger.md"), "", ...serializeArchiveFrame(evidence), "",
  ].join("\n"), { flag: "wx" });
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let scans = 0;
  __setTestHook((stage) => { if (stage === "archive-manifest-read") scans++; });
  try {
    const preview = await run(["close", path, "2", "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.stderr).toContain("archive: ledger.archive.md sha256 ");
    expect(preview.stderr).not.toContain("no longer reserved");
    expect(scans).toBe(0);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test.skipIf(!archiveWrites)("close projects reservation facts and preserves the same note when the stream fails", async () => {
  const path = fixture(canonicalLedger().replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：见本台账 #92 和 #93 的结果。"), "ledger.md");
  writeFileSync(join(dirname(path), "ledger.archive.md"), [
    ...ARCHIVE_HEADER("ledger.md"), "", ...serializeArchiveFrame(evidence), "",
  ].join("\n"), { flag: "wx" });
  const args = ["close", path, "2", "--dry-run"];
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let scans = 0;
  __setTestHook((stage) => { if (stage === "archive-manifest-read") scans++; });
  try {
    const streamed = await run(args);
    expect(streamed.code).toBe(0);
    expect(streamed.stderr).toContain("note: no longer reserved after the body moved out: #93 was at L56\n");
    expect(scans).toBe(1);
    __setTestHook((stage) => {
      if (stage === "archive-manifest-read") throw new Error("cannot read manifest");
    });
    expect(await run(args)).toEqual(streamed);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});
