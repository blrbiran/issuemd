import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { parseArchive, payloadSha, type FrameInput } from "../../src/archive-file.js";
import { archivedPointers, inPlaceMarkers, parseLedger } from "../../src/ledger.js";
import { removeArchivedPointer, setArchivedPointer } from "../../src/ledger-edit.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { ARCHIVE_HEADER, archiveFrameHeading, serializeArchiveFrame } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 37 C, Task 1 (spec §4.0, §15.1, §15.8): archive markers carry a kind.
// 附录's pointer block holds body/criteria; evidence and section markers stay
// where they were written, and every kind counts as relying on the archive.

const root = tempDir("issuemd-round37-kinds-");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const DATE = "2026-12-02";
const marker = (kind: string, key: string, payload: string[]) =>
  `<!-- issuemd:archived kind=${kind} key=${key} sha256=${payloadSha(payload).slice(0, 16)} -->`;
const archiveText = (frames: FrameInput[]) =>
  [ARCHIVE_HEADER("x.md"), ...frames.map(serializeArchiveFrame)].map((block) => block.join("\n")).join("\n\n") + "\n";
const appendFrames = (path: string, frames: FrameInput[]) =>
  writeFileSync(path, read(path) + "\n" + frames.map((frame) => serializeArchiveFrame(frame).join("\n")).join("\n\n") + "\n");
const check = async (path: string) => {
  const result = await run(["check", path, "--json"]);
  const json = JSON.parse(result.stdout);
  return json.diagnostics.warnings as { code: string; message: string; line: number }[];
};
const w278 = async (path: string) => (await check(path)).filter(({ code }) => code === "W278");

const oldRound = ["**第一轮复核（2026-11-01）**：仍可复现。"];
const olderRound = ["**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。"];
const evidenceFrame = (key: string, payload: string[], label: string): FrameInput =>
  ({ kind: "evidence", key, date: DATE, payload, label, blocks: 1 });
/** #2's open body with one evidence pointer block per payload, in order. */
const withEvidence = (payloads: string[][]) => canonical.replace(
  "**验收判据**：重启后保持上次宽度。\n",
  "**验收判据**：重启后保持上次宽度。\n" + payloads.map((payload, index) =>
    `\n**外移记录${index === 0 ? "" : ` ${index + 1}`}**：1 块旧轮次已外移到归档文件\n${marker("evidence", "2", payload)}\n`).join(""),
);

const sectionHeading = "### 2026-11-20 复核记录";
const sectionPayload = ["| 命令 | 结果 |", "|---|---|", "| `npm test` | 128/128 |"];
const sectionKey = "s-" + createHash("sha256").update(sectionHeading + "\n" + sectionPayload.join("\n"), "utf8").digest("hex").slice(0, 12);
/** 附录's H3 with its content moved out: heading, pointer block. */
const withSection = () => canonical.replace(
  `${sectionHeading}\n\n${sectionPayload.join("\n")}`,
  `${sectionHeading}\n\n**外移记录**：本节 3 行已外移到归档文件\n${marker("section", sectionKey, sectionPayload)}`,
);

test("FrameInput accepts new kinds: round-trip and headings per spec §3", () => {
  const frames: FrameInput[] = [
    { kind: "evidence", key: "120", date: DATE, payload: ["a", "", "b"], label: "第五十五轮复核（2026-11-30）", blocks: 2 },
    { kind: "section", key: "s-1a2b3c4d5e6f", date: DATE, payload: ["row"], title: "复核记录" },
    { kind: "criteria", key: "191", date: DATE, payload: ["`a1b2c3d`：连续 3 轮 12/12"] },
    { kind: "body", key: "191", date: DATE, payload: ["**现象**：x"] },
  ];
  const headings = frames.map((frame) => serializeArchiveFrame(frame)[0]);
  expect(headings).toEqual([
    "### #120 外移的旧轮次：第五十五轮复核（2026-11-30）（2 块；issuemd 外置，勿手改）",
    "### 外移的小节「复核记录」（issuemd 外置，勿手改）",
    "### #191 外移的判据（issuemd 外置，勿手改）",
    "### #191 关闭正文（issuemd 外置，勿手改）",
  ]);
  expect(archiveFrameHeading("evidence", "120", { label: "第五十五轮复核（2026-11-30）", blocks: 2 })).toBe(headings[0]!);
  expect(archiveFrameHeading("section", "s-1a2b3c4d5e6f", { title: "复核记录" })).toBe(headings[1]!);
  expect(archiveFrameHeading("criteria", "191")).toBe(headings[2]!);
  expect(archiveFrameHeading("body", "191")).toBe(headings[3]!);

  const parsed = parseArchive(Buffer.from(archiveText(frames)));
  expect(parsed.problems).toEqual([]);
  expect(parsed.tornTail).toBeUndefined();
  expect(parsed.frames.map(({ kind, key, payload, sha256 }) => ({ kind, key, payload, sha256 }))).toEqual(
    frames.map(({ kind, key, payload }) => ({ kind, key, payload, sha256: payloadSha(payload) })),
  );

  // Keys follow the kind; headings refuse text that would break the line.
  expect(() => serializeArchiveFrame({ kind: "section", key: "191", date: DATE, payload: ["x"], title: "t" })).toThrow();
  expect(() => serializeArchiveFrame({ kind: "criteria", key: "s-1a2b3c4d5e6f", date: DATE, payload: ["x"] })).toThrow();
  expect(() => serializeArchiveFrame({ kind: "evidence", key: "120", date: DATE, payload: ["x"], blocks: 1 })).toThrow();
  expect(() => serializeArchiveFrame({ kind: "section", key: "s-1a2b3c4d5e6f", date: DATE, payload: ["x"] })).toThrow();
  expect(() => archiveFrameHeading("evidence", "120", { label: "a-->b", blocks: 1 })).toThrow();
  expect(() => archiveFrameHeading("section", "s-1a2b3c4d5e6f", { title: "a\nb" })).toThrow();
});

test.skipIf(!archiveWrites)("criteria pointer beside body pointer is not a duplicate", async () => {
  const { path, archive } = fresh();
  expect((await run(["close", path, "2"])).code).toBe(0);
  const criteriaPayload = ["重启后保持上次宽度。"];
  const bodyPointer = /<!-- issuemd:archived kind=body key=2 sha256=[0-9a-f]{16} -->\n/.exec(read(path))![0];
  writeFileSync(path, read(path).replace(bodyPointer, bodyPointer + marker("criteria", "2", criteriaPayload) + "\n"));
  appendFrames(archive, [{ kind: "criteria", key: "2", date: DATE, payload: criteriaPayload }]);

  const ledger = parseLedger(read(path));
  expect(archivedPointers(ledger).map(({ kind, id }) => `${kind}:${id}`)).toEqual(["body:2", "criteria:2"]);
  expect(await w278(path)).toEqual([]);

  const reopened = await run(["reopen", path, "2"]);
  expect(reopened.stderr).not.toContain("archive pointers");
  expect(reopened.code).toBe(0);
  expect(read(path)).toContain("### Issue 2: 侧栏宽度不可调");
  expect(read(path)).not.toContain("kind=body key=2 ");
});

test.skipIf(!archiveWrites)("rewritePointers leaves section markers in place", async () => {
  const { path, archive } = fresh(withSection());
  writeFileSync(archive, archiveText([{ kind: "section", key: sectionKey, date: DATE, payload: sectionPayload, title: "2026-11-20 复核记录" }]));
  const sectionMarker = marker("section", sectionKey, sectionPayload);
  const ledger = parseLedger(read(path));
  expect(archivedPointers(ledger)).toEqual([]);
  expect(inPlaceMarkers(ledger).map(({ kind, id, inKeptBody }) => ({ kind, id, inKeptBody }))).toEqual([{ kind: "section", id: sectionKey, inKeptBody: false }]);

  const closed = await run(["close", path, "3"]);
  expect({ code: closed.code, stderr: closed.stderr }).toMatchObject({ code: 0 });
  const lines = read(path).split("\n");
  const heading = lines.indexOf(sectionHeading);
  expect(lines.slice(heading, heading + 4)).toEqual([sectionHeading, "", "**外移记录**：本节 3 行已外移到归档文件", sectionMarker]);
  // The new body pointer opens 附录; the section marker did not join it.
  const appendix = lines.indexOf("## 附录");
  const block = lines.slice(appendix, heading).filter((line) => line.startsWith("<!-- issuemd:archived "));
  expect(block).toHaveLength(1);
  expect(block[0]).toMatch(/^<!-- issuemd:archived kind=body key=3 /);
  expect(await w278(path)).toEqual([]);
});

test("two evidence runs for one id are not W278; one (kind, key, sha16) twice is", async () => {
  const two = fresh(withEvidence([oldRound, olderRound]));
  writeFileSync(two.archive, archiveText([evidenceFrame("2", oldRound, "第一轮复核（2026-11-01）"), evidenceFrame("2", olderRound, "第二轮复核（2026-11-10）")]));
  expect(inPlaceMarkers(parseLedger(read(two.path))).map(({ kind, id }) => `${kind}:${id}`)).toEqual(["evidence:2", "evidence:2"]);
  expect(await w278(two.path)).toEqual([]);

  const twice = fresh(withEvidence([oldRound, oldRound]));
  writeFileSync(twice.archive, archiveText([evidenceFrame("2", oldRound, "第一轮复核（2026-11-01）")]));
  const found = await w278(twice.path);
  expect(found).toHaveLength(1);
  expect(found[0]!.message).toContain("evidence");
});

test.skipIf(!archiveWrites)("relied counts evidence and section markers: no archive file, close refuses and creates none", async () => {
  for (const text of [withEvidence([oldRound]), withSection()]) {
    const { dir, path, archive } = fresh(text);
    const before = read(path);
    const closed = await run(["close", path, "3"]);
    expect(closed.code).toBe(3);
    expect(closed.stderr).toContain("missing");
    expect(existsSync(archive)).toBe(false);
    expect(read(path)).toBe(before);
    expect(readFileSync(join(dir, "x.md"), "utf8")).toBe(before);
  }
});

test.skipIf(!archiveWrites)("relied names a missing evidence frame by kind (an older archive copy)", async () => {
  const { path, archive } = fresh(withEvidence([oldRound]));
  writeFileSync(archive, archiveText([evidenceFrame("2", olderRound, "第二轮复核（2026-11-10）")]));
  const before = read(archive);
  const closed = await run(["close", path, "3"]);
  expect(closed.code).toBe(3);
  expect(read(archive)).toBe(before);
  // The same frame under the right kind is found.
  writeFileSync(archive, archiveText([evidenceFrame("2", oldRound, "第一轮复核（2026-11-01）")]));
  expect((await run(["close", path, "3"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("marker inside kept body is relied on", async () => {
  const { path, archive } = fresh(withEvidence([oldRound]));
  expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  const ledger = parseLedger(read(path));
  expect(archivedPointers(ledger)).toEqual([]);
  expect(inPlaceMarkers(ledger).map(({ kind, id, inKeptBody }) => ({ kind, id, inKeptBody }))).toEqual([{ kind: "evidence", id: "2", inKeptBody: true }]);

  const before = read(path);
  const closed = await run(["close", path, "3"]);
  expect(closed.code).toBe(3);
  expect(existsSync(archive)).toBe(false);
  expect(read(path)).toBe(before);
});

test("setArchivedPointer/removeArchivedPointer act on one (kind, id); the block sorts by kind, then id", () => {
  const [A, B, C] = ["a".repeat(16), "b".repeat(16), "c".repeat(16)];
  const apply = (lines: string[], edit: (lines: string[], ledger: ReturnType<typeof parseLedger>) => string[]) => edit(lines, parseLedger(lines.join("\n")));
  let lines = canonical.split("\n");
  lines = apply(lines, (l, ledger) => setArchivedPointer(l, ledger, "3", A, "criteria"));
  lines = apply(lines, (l, ledger) => setArchivedPointer(l, ledger, "3", B));
  lines = apply(lines, (l, ledger) => setArchivedPointer(l, ledger, "2", C));
  const block = () => archivedPointers(parseLedger(lines.join("\n"))).map(({ kind, id, sha16 }) => `${kind}:${id}:${sha16[0]}`);
  expect(block()).toEqual(["body:2:c", "body:3:b", "criteria:3:a"]);
  lines = apply(lines, (l, ledger) => removeArchivedPointer(l, ledger, "3"));
  expect(block()).toEqual(["body:2:c", "criteria:3:a"]);
  lines = apply(lines, (l, ledger) => removeArchivedPointer(l, ledger, "3", "criteria"));
  expect(block()).toEqual(["body:2:c"]);
});
