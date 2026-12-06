import { afterAll, expect, test } from "bun:test";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveFileLines } from "./archive-file-lines.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-archive-lines-"));
const fds: number[] = [];
afterAll(() => {
  for (const fd of fds) closeSync(fd);
  rmSync(dir, { recursive: true, force: true });
});

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
let seq = 0;

function cursorFor(bytes: Buffer): ArchiveFileLines {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, bytes);
  const fd = openSync(path, "r");
  fds.push(fd);
  return new ArchiveFileLines(fd, bytes.length);
}

test("payload digest hashes only payload lines and matches payloadSha", () => {
  const payload = ["line with 中文 and 🙂", "", "tail with ~ fence text"];
  const cursor = cursorFor(Buffer.from(`${payload.join("\n")}\n`));
  cursor.beginPayloadDigest();
  for (let index = 0; index < payload.length; index++) cursor.next();
  expect(cursor.endPayloadDigest()).toBe(sha(payload.join("\n")));
});

test("payload digest restarts cleanly after an abandoned window", () => {
  const cursor = cursorFor(Buffer.from("garbage\nsecond\n"));
  cursor.beginPayloadDigest();
  cursor.next();
  cursor.beginPayloadDigest();
  cursor.next();
  expect(cursor.endPayloadDigest()).toBe(sha("second"));
});

test("payload digest re-encodes invalid UTF-8 exactly as the string path does", () => {
  const raw = Buffer.concat([Buffer.from([0x61, 0xff, 0x62]), Buffer.from("\n")]);
  const cursor = cursorFor(raw);
  cursor.beginPayloadDigest();
  const line = cursor.next()!;
  expect(cursor.endPayloadDigest()).toBe(createHash("sha256").update(line.text, "utf8").digest("hex"));
});

test("payload digest spans a chunk boundary without splitting a code point", () => {
  const line = "x".repeat(256 * 1024 - 1) + "界";
  const cursor = cursorFor(Buffer.from(`${line}\n`));
  cursor.beginPayloadDigest();
  cursor.next();
  expect(cursor.endPayloadDigest()).toBe(sha(line));
});