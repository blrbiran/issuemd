import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha, prepareArchive, type PreparedArchive } from "../../src/archive-file.js";
import { setArchivedPointer } from "../../src/ledger-edit.js";
import { bodyBlocks, parseLedger } from "../../src/ledger.js";
import { decodeDocument, joinDocument } from "../../src/io.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { publishFrames } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 36 T6b: reopen restores a body from an archive-file frame (spec §7),
// in the order kept-body+pointer → kept-body → pointer → skeleton.
// Frames are seeded directly (publishFrames + setArchivedPointer); the close
// that writes them by default arrives in T5.

const root = tempDir("issuemd-round36-reopen-");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
/** Rewrite the ledger through the same decode/join a write uses, keeping BOM/EOL. */
const edit = (path: string, change: (lines: string[], ledger: ReturnType<typeof parseLedger>) => string[]) => {
  const doc = decodeDocument(readFileSync(path));
  const lines = (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
  writeFileSync(path, joinDocument(change(lines, parseLedger(doc.text)), { ...doc, stat: undefined as never }));
};
/** The v3 kept-body payload for `id` after `close --keep-body`: the frame payload uses the same definition. */
const keptPayload = (text: string) => {
  const lines = decodeDocument(Buffer.from(text)).text.split("\n");
  const at = lines.findIndex((line) => /^<!-- issuemd:kept-body:lines:\d+ -->$/.test(line));
  const count = Number(/lines:(\d+)/.exec(lines[at]!)![1]);
  return lines.slice(at + 1, at + 1 + count);
};
const seed = (path: string, id: string, payloads: string[][], pointTo = payloads.length - 1) => {
  for (const payload of payloads) {
    const prepared = prepareArchive(path) as PreparedArchive;
    expect("refusal" in prepared).toBe(false);
    const published = publishFrames(prepared, [{ kind: "body", key: id, date: "2026-12-01", payload }]);
    expect("refusal" in published).toBe(false);
  }
  edit(path, (lines, ledger) => setArchivedPointer(lines, ledger, id, payloadSha(payloads[pointTo]!).slice(0, 16)));
};
const bodyOf = (text: string, id: string) => {
  const ledger = parseLedger(decodeDocument(Buffer.from(text)).text);
  const block = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === id);
  return block ? ledger.lines.slice(block.line - 1, block.end) : undefined;
};

/**
 * Close `id` two ways from the same ledger: --keep-body (reference) and
 * --drop-body + a seeded frame. Reopen both; the restored body blocks must
 * be identical, and equal to the body before close.
 */
async function roundTrip(text: string, id: string, closeArgs: string[] = ["--criteria-from-body"]) {
  const kept = fresh(text);
  const framed = fresh(text);
  const before = bodyOf(text, id)!;
  expect((await run(["close", kept.path, id, ...closeArgs, "--keep-body"])).code).toBe(0);
  const payload = keptPayload(read(kept.path));
  expect((await run(["close", framed.path, id, ...closeArgs, "--drop-body"])).code).toBe(0);
  seed(framed.path, id, [payload]);
  const archiveBefore = read(framed.archive);
  const keptReopen = await run(["reopen", kept.path, id]);
  const framedReopen = await run(["reopen", framed.path, id]);
  expect(keptReopen.code).toBe(0);
  expect(framedReopen.code).toBe(0);
  const restored = bodyOf(read(framed.path), id)!;
  const retained = bodyOf(read(kept.path), id)!;
  if (closeArgs.includes("--criteria")) {
    // The simulated legacy backup has no explicit override record. The
    // closed value is visible on both paths, but only the real kept close
    // authorizes it as the new active criteria.
    const history = (lines: string[]) => lines.find((line) => /^\*\*关闭时判据\*\*[:：]/.test(line));
    expect(history(restored)).toEqual(history(retained));
    expect(restored).toContain(before.find((line) => line.startsWith("**验收判据**"))!);
  } else expect(restored).toEqual(retained);
  expect(read(framed.path)).not.toContain("issuemd:archived");
  expect(read(framed.archive)).toBe(archiveBefore); // frames are append-only
  return { before, after: bodyOf(read(framed.path), id)!, framed, stderr: framedReopen.stderr };
}

test("pointer only: the frame is restored, the pointer removed, the archive file untouched", async () => {
  const { before, after, stderr } = await roundTrip(canonical, "2");
  expect(after).toEqual(before);
  expect(stderr).not.toContain("skeleton");
});

test("the last issue, a CRLF ledger and a fenced block in the body all restore line for line", async () => {
  const withFence = canonical.replace("**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。",
    "```js\nconst x = 1;\n### Issue 9: not a heading\n```\n\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。");
  const { before, after } = await roundTrip(withFence.replaceAll("\n", "\r\n"), "4");
  expect(after).toEqual(before);
});

test("a table criterion that differs from the body gets the same 关闭时判据 line as the kept-body path", async () => {
  const { after } = await roundTrip(canonical, "2", ["--status", "已修", "--criteria", "`abc1234` 修复"]);
  expect(after.join("\n")).toContain("**关闭时判据**：");
});

test("the pointer chooses the frame: close→reopen→edit→close leaves two frames, the newest is restored", async () => {
  const { path, archive } = fresh();
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  seed(path, "2", [["", "旧正文", ""], ["", "新正文", "", "**验收判据**：重启后保持上次宽度。", ""]]);
  expect(read(archive).match(/issuemd:archive:v1/g)).toHaveLength(2);
  const result = await run(["reopen", path, "2"]);
  expect(result.code).toBe(0);
  expect(bodyOf(read(path), "2")!.join("\n")).toContain("新正文");
  expect(read(path)).not.toContain("旧正文");
});

test("a kept body and a pointer for the same id: 3, naming both", async () => {
  const { path } = fresh();
  await run(["close", path, "2", "--criteria-from-body", "--keep-body"]);
  seed(path, "2", [["", "frame body", ""]]);
  const before = read(path);
  const result = await run(["reopen", path, "2"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("kept-body");
  expect(result.stderr).toContain("pointer");
  expect(read(path)).toBe(before);
});

test("two pointers for one id: 3", async () => {
  const { path } = fresh();
  await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  seed(path, "2", [["", "a", ""]]);
  edit(path, (lines) => [...lines, "", `<!-- issuemd:archived kind=body key=2 sha256=${"f".repeat(16)} -->`]);
  const result = await run(["reopen", path, "2"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("2 archive pointers");
});

test("a missing frame or archive file: 3 with the --skeleton exit; --skeleton reopens and drops the pointer", async () => {
  const { path, archive } = fresh();
  await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  seed(path, "2", [["", "a", ""]]);
  rmSync(archive);
  const before = read(path);
  const refused = await run(["reopen", path, "2"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("x.archive.md");
  expect(refused.stderr).toContain("--skeleton");
  expect(read(path)).toBe(before);
  const skeleton = await run(["reopen", path, "2", "--skeleton"]);
  expect(skeleton.code).toBe(0);
  expect(skeleton.stderr).toContain("skeleton");
  expect(read(path)).not.toContain("issuemd:archived");
  expect(bodyOf(read(path), "2")!.join("\n")).toContain("**现象**：");

  // A frame whose bytes were edited no longer matches the pointer.
  const second = fresh();
  await run(["close", second.path, "2", "--criteria-from-body", "--drop-body"]);
  seed(second.path, "2", [["", "a", ""]]);
  writeFileSync(second.archive, read(second.archive).replace("\na\n", "\nb\n"));
  const missing = await run(["reopen", second.path, "2"]);
  expect(missing.code).toBe(3);
  expect(missing.stderr).toContain("--skeleton");
});

test("--skeleton is refused when it would discard an available frame, or there is nothing to skip", async () => {
  const { path } = fresh();
  await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  seed(path, "2", [["", "a", ""]]);
  expect((await run(["reopen", path, "2", "--skeleton"])).code).toBe(2);
  const plain = fresh();
  await run(["close", plain.path, "2", "--criteria-from-body", "--drop-body"]);
  expect((await run(["reopen", plain.path, "2", "--skeleton"])).code).toBe(2);
});

test("an emptied auto 附录 is reclaimed after the last pointer leaves", async () => {
  const text = canonical.slice(0, canonical.indexOf("## 附录")).replace(/\n+$/, "\n");
  const { path } = fresh(text);
  await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  seed(path, "2", [["", "a", ""]]);
  expect(read(path)).toContain("## 附录");
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect(read(path)).not.toContain("## 附录");
});
