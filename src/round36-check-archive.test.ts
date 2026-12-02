import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "./archive-file.js";

// Round 36 T7 (spec §9): check reads the archive file. W277 = the file is
// damaged; W278 = a pointer is broken. Neither is advisory: --strict fails.

const root = mkdtempSync(join(tmpdir(), "issuemd-round36-check-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
/** A ledger with #2 closed by the default backup (one frame, one pointer). */
const closed = async () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  expect((await run(["close", path, "2"])).code).toBe(0);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const check = async (path: string, ...flags: string[]) => {
  const result = await run(["check", path, "--json", ...flags]);
  const json = JSON.parse(result.stdout);
  return { code: result.code, json, codes: json.warnings.map(({ code }: { code: string }) => code) as string[], messages: json.warnings.map(({ message }: { message: string }) => message).join("\n") as string };
};
const pointerLine = (id: string, sha16: string) => `<!-- issuemd:archived kind=body key=${id} sha256=${sha16} -->`;

test("a clean default close: no W277/W278, size.archiveFile reports name, bytes and frames", async () => {
  const { path, archive } = await closed();
  const { code, codes, json } = await check(path, "--strict");
  expect(code).toBe(0);
  expect(codes.filter((c) => c === "W277" || c === "W278")).toEqual([]);
  expect(json.size.archiveFile).toMatchObject({ name: "x.archive.md", bytes: readFileSync(archive).length, frames: 1 });
  // Round 40 §4: frames and payload bytes per kind.
  expect(Object.keys(json.size.archiveFile.byKind)).toEqual(["body"]);
});

test("no archive file and no pointers: no archiveFile field, no diagnostics", async () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  const { json, codes } = await check(path);
  expect(json.size.archiveFile).toBeUndefined();
  expect(codes).not.toContain("W278");
});

test("W277: torn tail, malformed middle frame, BOM, CRLF, foreign header", async () => {
  const torn = await closed();
  writeFileSync(torn.archive, read(torn.archive) + "\n### #9 关闭正文（issuemd 外置，勿手改）\n");
  expect((await check(torn.path)).messages).toMatch(/x\.archive\.md:L\d+.*not a complete frame/);

  const middle = await closed();
  const bad = serializeArchiveFrame({ kind: "body", key: "9", date: "2026-12-01", payload: ["x"] });
  bad[1] = bad[1]!.replace(/sha256=[0-9a-f]{64}/, `sha256=${"0".repeat(64)}`);
  const good = serializeArchiveFrame({ kind: "body", key: "8", date: "2026-12-01", payload: ["y"] });
  writeFileSync(middle.archive, read(middle.archive) + "\n" + bad.join("\n") + "\n\n" + good.join("\n") + "\n");
  const middleCheck = await check(middle.path);
  expect(middleCheck.codes).toContain("W277");
  expect(middleCheck.codes).not.toContain("W278");

  for (const damage of [(text: string) => "﻿" + text, (text: string) => text.replaceAll("\n", "\r\n")]) {
    const { path, archive } = await closed();
    writeFileSync(archive, damage(read(archive)));
    expect((await check(path)).codes).toContain("W277");
  }

  const foreign = await closed();
  writeFileSync(foreign.archive, read(foreign.archive).replace("# x.md 归档", "# y.md 归档").replace("ledger=x.md", "ledger=y.md"));
  const foreignCheck = await check(foreign.path);
  expect(foreignCheck.codes).toContain("W277");
  expect(foreignCheck.messages).toContain("y.md");
});

test("W278: the frame is gone, or the archive file is missing", async () => {
  const gone = await closed();
  writeFileSync(gone.archive, ARCHIVE_HEADER("x.md").join("\n") + "\n");
  expect((await check(gone.path)).messages).toMatch(/#2.*no body frame/);

  const missing = await closed();
  rmSync(missing.archive);
  const result = await check(missing.path);
  expect(result.codes).toContain("W278");
  expect(result.messages).toContain("missing");
});

test("W278: a pointer on an open id, on an unknown id, two pointers for one id, pointer plus kept body", async () => {
  const { path } = await closed();
  const text = read(path);
  const sha = /sha256=([0-9a-f]{16})/.exec(text)![1]!;
  const withPointers = text.replace(pointerLine("2", sha), [pointerLine("2", sha), pointerLine("2", "f".repeat(16)), pointerLine("3", sha), pointerLine("21", sha)].join("\n"));
  writeFileSync(path, withPointers);
  const { messages, codes } = await check(path);
  expect(codes.filter((c) => c === "W278").length).toBeGreaterThanOrEqual(3);
  expect(messages).toContain("#2 has 2 archive pointers");
  expect(messages).toContain("#3 is open");
  expect(messages).toContain("#21 is not in the ledger");

  const kept = await closed();
  expect((await run(["reopen", kept.path, "2"])).code).toBe(0);
  expect((await run(["close", kept.path, "2", "--keep-body"])).code).toBe(0);
  const keptText = read(kept.path);
  writeFileSync(kept.path, keptText.replace("## 附录\n", `## 附录\n\n${pointerLine("2", sha)}\n`));
  expect((await check(kept.path)).messages).toContain("kept-body");
});

test("--strict fails on W277/W278 (they are not advisory)", async () => {
  const { path, archive } = await closed();
  rmSync(archive);
  const plain = await check(path);
  expect(plain.code).toBe(0);
  const strict = await check(path, "--strict");
  expect(strict.code).toBe(3);
  const text = await run(["check", path, "--strict"]);
  expect(text.stdout).toContain("--strict fails on: W278");
});

test("frames duplicated by a git merge are counted once with a note, not W277", async () => {
  const { path, archive } = await closed();
  const text = read(archive);
  const frame = text.slice(text.indexOf("### #2"));
  writeFileSync(archive, text + "\n" + frame);
  const { codes, json } = await check(path);
  expect(codes).not.toContain("W277");
  expect(json.size.archiveFile.frames).toBe(1);
  expect(json.size.archiveFile.duplicates).toBe(1);
  expect((await run(["check", path])).stdout).toContain("note: x.archive.md has 1 duplicate frame(s)");
});
