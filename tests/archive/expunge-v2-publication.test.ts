import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { payloadSha, type FrameInput } from "../../src/archive-file.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

pinnedDate("2026-12-15");
const fixture = writerInDirs(tempDir("issuemd-expunge-v2-publication-"));
const exportFixture = (ledger: string) => {
  const file = fixture(ledger);
  return { file, target: file.replace(/x\.md$/u, "cold.md"), archive: file.replace(/x\.md$/u, "x.archive.md") };
};
const args = (f: { file: string; target: string }, id: string) => ["expunge", f.file, id, "--to", f.target, "--json"];
const pointer = ({ kind, key, payload }: FrameInput) => `<!-- issuemd:archived kind=${kind} key=${key} sha256=${payloadSha(payload).slice(0, 16)} -->`;

async function apply(command: string[]) {
  const preview = await run([...command, "--dry-run"]);
  expect(preview.code, preview.stdout || preview.stderr).toBe(0);
  const result = await run([...command, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(result.code, result.stdout || result.stderr).toBe(0);
}

test("a new export contains original archive frames and verifies without its companion", async () => {
  const criteria = { kind: "criteria", key: "1", date: "2026-12-15", payload: ["Original cold criterion"] } satisfies FrameInput;
  const evidence = { kind: "evidence", key: "1", date: "2026-12-15", label: "复核记录", blocks: 1, payload: ["Nested cold evidence"] } satisfies FrameInput;
  const body = { kind: "body", key: "1", date: "2026-12-15", payload: ["### Issue 1: 登录页闪烁", "", "**外移记录**：原证据。", pointer(evidence)] } satisfies FrameInput;
  const f = exportFixture(`${canonical}\n${pointer(criteria)}\n${pointer(body)}\n`);
  const frames = [criteria, body, evidence].map((input) => serializeArchiveFrame(input).map((line) => line === "~~~" ? "~~~~~" : line));
  writeFileSync(f.archive, [...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((frame) => [...frame, ""])].join("\n"));
  const archiveBefore = readFileSync(f.archive);
  await apply(args(f, "1"));
  expect(readFileSync(f.archive)).toEqual(archiveBefore);
  expect(readFileSync(f.file, "utf8")).toContain("issuemd:expunged-proof-required:v2 1");
  const written = readFileSync(f.target, "utf8");
  for (const frame of frames) expect(written).toContain(`\`\`\`issuemd-archive-frame-v2\n${frame.join("\n")}\n\`\`\``);
  renameSync(f.archive, `${f.archive}.saved`);
  const checked = await run(["check", f.file, "--strict", "--json"]);
  expect(checked.code, checked.stdout || checked.stderr).toBe(0);
  expect(JSON.parse(checked.stdout).expunged).toMatchObject([{ proofs: [{ id: "1", state: "verified" }] }]);
  for (const text of ["Original cold criterion", "Nested cold evidence"]) {
    const found = await run(["find", f.file, text, "--include-expunged", "--json"]);
    expect(JSON.parse(found.stdout).matches).toMatchObject([{ id: "1", where: "expunge", text }]);
  }
});

test("appending a new export refuses an existing v2 recipient whose row changed", async () => {
  const f = exportFixture(canonical);
  await apply(args(f, "1"));
  const targetBytes = readFileSync(f.target, "utf8").replace("登录页闪烁", "改坏的历史");
  writeFileSync(f.target, targetBytes);
  const before = readFileSync(f.file);
  const refused = await run([...args(f, "5"), "--dry-run"]);
  expect(refused.code, refused.stdout || refused.stderr).toBe(3);
  expect(readFileSync(f.file)).toEqual(before);
  expect(readFileSync(f.target, "utf8")).toBe(targetBytes);
});

test("a numbered row with missing referenced evidence publishes neither file", async () => {
  const body = { kind: "body", key: "1", date: "2026-12-15", payload: ["### Issue 1: 登录页闪烁", "", "**外移记录**：原证据。", "<!-- issuemd:archived kind=evidence key=1 sha256=0123456789abcdef -->"] } satisfies FrameInput;
  const f = exportFixture(`${canonical}\n${pointer(body)}\n`);
  writeFileSync(f.archive, [...ARCHIVE_HEADER("x.md"), "", ...serializeArchiveFrame(body), ""].join("\n"));
  const before = readFileSync(f.file);
  const refused = await run([...args(f, "1"), "--dry-run"]);
  expect(refused.code, refused.stdout || refused.stderr).toBe(3);
  expect(existsSync(f.target)).toBe(false);
  expect(readFileSync(f.file)).toEqual(before);
});

test("target creation followed by a sync error does not claim zero writes", async () => {
  const f = exportFixture(canonical);
  const command = args(f, "1");
  const preview = await run([...command, "--dry-run"]);
  expect(preview.code).toBe(0);
  const old = __setTestHook((stage) => {
    if (stage === "fsync-dir" && existsSync(f.target)) throw Object.assign(new Error("injected directory sync error"), { code: "EACCES" });
  });
  try {
    const result = await run([...command, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the ledger was not changed");
    expect(result.stderr).not.toContain("nothing written");
    expect(readFileSync(f.file, "utf8")).toBe(canonical);
    expect(readFileSync(f.target, "utf8")).toContain("| 1 |");
  } finally { __setTestHook(old); }
});
