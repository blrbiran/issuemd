import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  indexPath,
  indexMatches,
  readArchiveIndex,
  readIndexedFrame,
  removeArchiveIndex,
  writeArchiveIndex,
  type IndexSource,
} from "./archive-index.js";
import { indexFrames } from "./archive-index-bridge.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-archive-index-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const archive = (name: string) => join(dir, name);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * A two-frame archive. Each frame is a heading, a marker, a fence, the payload
 * lines and an end marker; the index records where each part starts.
 */
function makeArchive(name: string, payloads: { kind: string; key: string; lines: string[] }[]) {
  const bytesOf = (s: string) => Buffer.byteLength(s, "utf8");
  const text: string[] = ["# x.md 归档", "<!-- issuemd:archive-file:v1 ledger=x.md -->", ""];
  const frames: IndexSource["frames"][number][] = [];
  for (const payload of payloads) {
    const heading = `### #${payload.key} 关闭正文（issuemd 外置，勿手改）`;
    const marker = `<!-- issuemd:archive:v1 kind=${payload.kind} key=${payload.key} sha256=${sha(payload.lines.join("\n"))} lines=${payload.lines.length} date=2026-12-01 -->`;
    const fence = "~~~";
    const block = [heading, marker, fence, ...payload.lines, fence, "<!-- issuemd:archive:end -->"];
    const offset = bytesOf(text.join("\n") + "\n");
    const startLine = text.length + 1;
    const payloadOffset = offset + bytesOf(heading) + 1 + bytesOf(marker) + 1 + bytesOf(fence) + 1;
    text.push(...block, "");
    frames.push({
      kind: payload.kind,
      key: payload.key,
      sha256: sha(payload.lines.join("\n")),
      line: startLine,
      end: startLine + block.length - 1,
      offset,
      payloadOffset,
      payloadBytes: bytesOf(payload.lines.join("\n")),
      lines: payload.lines.length,
    });
  }
  const body = text.join("\n");
  const path = archive(name);
  writeFileSync(path, body);
  const stat = statSync(path);
  return {
    path,
    body,
    source: {
      name,
      identity: { name, dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs },
      encoding: "ok",
      finalNewline: true,
      frames,
      problems: [],
      duplicates: 0,
    } satisfies IndexSource,
  };
}

test("an index round-trips and reads one frame byte-for-byte", () => {
  const { path, source } = makeArchive("roundtrip.archive.md", [
    { kind: "body", key: "1", lines: ["正文第一行", "**验收判据**：甲"] },
    { kind: "body", key: "2", lines: ["second frame", "with two lines"] },
  ]);
  expect(writeArchiveIndex(path, source)).toBe(true);
  const index = readArchiveIndex(path);
  expect(index?.frames.map(({ key }) => key)).toEqual(["1", "2"]);
  expect(indexMatches(index!, path)).toBe(true);
  const read = readIndexedFrame(path, index!.frames[1]!);
  expect("payload" in read ? read.payload : read).toEqual(["second frame", "with two lines"]);
});

test("a section frame's heading survives into the index rows", () => {
  const rows = indexFrames({
    name: "x.archive.md",
    encoding: "ok",
    finalNewline: true,
    frames: [{ kind: "section", key: "s-0123456789ab", sha256: sha("a"), line: 4, end: 9, heading: "## 旧章节" }],
    problems: [],
    duplicates: 0,
  }, [0]);
  expect(rows[0]?.heading).toBe("## 旧章节");
});

test("a changed archive invalidates the index instead of answering from it", () => {
  const { path, source } = makeArchive("changed.archive.md", [
    { kind: "body", key: "1", lines: ["a"] },
  ]);
  writeArchiveIndex(path, source);
  const index = readArchiveIndex(path)!;
  // Replace the file with one of the same size at a new inode: identity must
  // reject it. (A same-size rewrite in place could keep ino and, on a coarse
  // timestamp, also keep mtime; the frame check covers that case.)
  writeFileSync(path, readFileSync(path, "utf8").replace("~~~\na\n~~~", "~~~\nb\n~~~"));
  const replacement = join(dir, "changed-next.archive.md");
  writeFileSync(replacement, readFileSync(path, "utf8"));
  renameSync(replacement, path);
  expect(indexMatches(index, path)).toBe(false);
});

test("a same-bytes new inode is stale (an index may only cause a miss)", () => {
  const { path, source } = makeArchive("replaced.archive.md", [
    { kind: "body", key: "1", lines: ["same"] },
  ]);
  writeArchiveIndex(path, source);
  const index = readArchiveIndex(path)!;
  const copy = archive("replaced-copy.archive.md");
  writeFileSync(copy, readFileSync(path, "utf8"));
  expect(indexMatches(index, copy)).toBe(false);
});

test("a tampered payload hash is reported, never served", () => {
  const { path, source } = makeArchive("tampered.archive.md", [
    { kind: "body", key: "1", lines: ["original"] },
  ]);
  writeArchiveIndex(path, source);
  const index = readArchiveIndex(path)!;
  // Rewrite the payload in place, keeping offsets and length.
  const text = readFileSync(path, "utf8").replace("original", "tampered");
  writeFileSync(path, text);
  const read = readIndexedFrame(path, index.frames[0]!);
  expect(read).toEqual({ stale: true });
});

test("an index from another parser version, or a corrupt file, is ignored", () => {
  const { path, source } = makeArchive("versioned.archive.md", [
    { kind: "body", key: "1", lines: ["x"] },
  ]);
  writeArchiveIndex(path, source);
  const text = JSON.parse(readFileSync(indexPath(path), "utf8"));
  writeFileSync(indexPath(path), JSON.stringify({ ...text, parser: "future" }));
  expect(readArchiveIndex(path)).toBeUndefined();
  writeFileSync(indexPath(path), "{ not json");
  expect(readArchiveIndex(path)).toBeUndefined();
  removeArchiveIndex(path);
  expect(readArchiveIndex(path)).toBeUndefined();
});