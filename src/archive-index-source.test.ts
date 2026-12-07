import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARCHIVE_HEADER, serializeArchiveFrame, withArchiveManifestOffsets, type FrameInput } from "./archive-file.js";
import { indexSource } from "./archive-index-bridge.js";
import { indexPath, writeArchiveIndex } from "./archive-index.js";
import { IndexFallback, indexedCheckSource } from "./archive-index-source.js";
import { parseLedger } from "./ledger.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-index-source-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let sequence = 0;

/**
 * Write a ledger, publish frames to its sidecar, and index the verified scan
 * exactly as the publish path does. Returns the built source (which the test
 * expects to exist).
 */
function publish(frames: FrameInput[]) {
  const name = `case-${++sequence}`;
  const ledgerName = `${name}.md`;
  const ledgerPath = join(dir, ledgerName);
  const archivePath = join(dir, `${name}.archive.md`);
  writeFileSync(ledgerPath, "# ledger\n\n## 索引\n\n## 已关闭\n\n## 正文\n\n## 附录\n");
  writeFileSync(archivePath, [ARCHIVE_HEADER(ledgerName).join("\n"), ...frames.map((frame) => serializeArchiveFrame(frame).join("\n"))].join("\n\n") + "\n");
  const { read, offsets } = withArchiveManifestOffsets(ledgerPath, (manifest) => manifest);
  if (!("value" in read)) throw new Error("problem" in read ? String(read.problem) : "manifest read failed");
  const stat = statSync(archivePath);
  writeArchiveIndex(archivePath, indexSource(read.value, {
    name: `${name}.archive.md`, dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs,
  }, offsets));
  return { ledgerPath, archivePath, ledgerName, source: indexedCheckSource(archivePath, ledgerName)! };
}

const frame = (kind: FrameInput["kind"], key: string, payload: string[], extra: Partial<FrameInput> = {}): FrameInput =>
  ({ kind, key, date: "2026-12-07", payload, ...extra });

test("loads a frame through the index and rejects an edited payload", () => {
  const { source, archivePath } = publish([frame("body", "1", ["正文第一行"])]);
  expect(source).toBeDefined();
  expect(source.frames).toHaveLength(1);
  expect(source.load(source.frames[0]!)).toEqual(["正文第一行"]);
  // Same byte length, same header line: only the payload hash can notice.
  writeFileSync(archivePath, readFileSync(archivePath, "utf8").replace("正文第一行", "正文第二行"));
  expect(() => source.load(source.frames[0]!)).toThrow(IndexFallback);
});

test("claims are answered from the ledger when every non-body frame is named", () => {
  const payload = ["证据"];
  const { source, ledgerPath } = publish([frame("evidence", "7", payload, { label: "旧轮", blocks: 1 })]);
  const sha16 = source.frames.find(({ kind }) => kind === "evidence")!.sha256.slice(0, 16);
  const ledger = parseLedger(readFileSync(ledgerPath, "utf8").replace("## 附录", `## 附录\n\n<!-- issuemd:archived kind=evidence key=7 sha256=${sha16} -->`));
  const named = source.claims(ledger);
  expect(named.has("evidence\0" + "7" + "\0" + sha16)).toBe(true);
  // No payload is needed: a frame with a different payload still resolves.
  expect(source.load(source.frames[0]!)).toEqual(payload);
});

test("an unnamed non-body frame takes the full-scan path", () => {
  const { source, ledgerPath } = publish([frame("evidence", "7", ["证据"], { label: "旧轮", blocks: 1 })]);
  const ledger = parseLedger(readFileSync(ledgerPath, "utf8"));
  expect(() => source.claims(ledger)).toThrow(IndexFallback);
});

test("a missing index, a new inode, or a section without a heading yields no source", () => {
  const { source, archivePath, ledgerName } = publish([frame("body", "1", ["a"])]);
  expect(source).toBeDefined();
  // New inode: identity must reject it.
  const replacement = join(dir, "replacement.archive.md");
  writeFileSync(replacement, readFileSync(archivePath, "utf8"));
  renameSync(replacement, archivePath);
  expect(indexedCheckSource(archivePath, ledgerName)).toBeUndefined();

  const { archivePath: second, ledgerName: secondName } = publish([frame("body", "2", ["b"])]);
  rmSync(indexPath(second));
  expect(indexedCheckSource(second, secondName)).toBeUndefined();
});

test("an index with a section frame but no recorded heading is not trusted", () => {
  const { source, archivePath, ledgerName } = publish([frame("section", "s-0123456789ab", ["正文"], { title: "旧章节" })]);
  expect(source).toBeDefined();
  const index = JSON.parse(readFileSync(indexPath(archivePath), "utf8"));
  delete index.frames[0].heading;
  writeFileSync(indexPath(archivePath), JSON.stringify(index));
  expect(indexedCheckSource(archivePath, ledgerName)).toBeUndefined();
});

test("a tampered section heading is verified against the archive bytes", () => {
  const { source, archivePath, ledgerName } = publish([frame("section", "s-0123456789ab", ["正文"], { title: "旧章节" })]);
  expect(source).toBeDefined();
  const index = JSON.parse(readFileSync(indexPath(archivePath), "utf8"));
  index.frames[0].heading = "### ## 另一个章节（issuemd 外置，勿手改）";
  writeFileSync(indexPath(archivePath), JSON.stringify(index));
  expect(indexedCheckSource(archivePath, ledgerName)).toBeUndefined();
});
