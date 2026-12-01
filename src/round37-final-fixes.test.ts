import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { parseArchive } from "./archive-file.js";

// Round 37 final whole-branch review: fixes for the items it raised.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-final-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
const checkJson = async (path: string, ...args: string[]) => JSON.parse((await run(["check", path, "--json", ...args])).stdout) as
  { errors: { code: string; message: string }[]; warnings: { code: string; message: string; line?: number }[] };

const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const withRounds = (rounds: string[], text = canonical) => text.replace(CRITERIA2, `${CRITERIA2}\n${rounds.join("\n")}\n`);

async function applied(path: string, args: string[]) {
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const result = await run([...args, "--if-unchanged", snapshot(preview.stderr)]);
  expect(result.code).toBe(0);
  return { preview, result };
}

/** #2 with one moved evidence run; returns the ledger, the marker and its label line. */
async function movedLedger() {
  const f = fresh(withRounds([
    "**第一轮复核（2026-11-01）**：仍可复现。",
    "",
    "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  ]));
  await applied(f.path, ["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  const text = read(f.path);
  const lines = text.split("\n");
  const marker = lines.find((line) => line.startsWith("<!-- issuemd:archived kind=evidence key=2 "))!;
  const label = lines[lines.indexOf(marker) - 1]!;
  return { ...f, text, marker, label };
}

// ---- item 1: identical runs ------------------------------------------------

test("item 1: two identical runs of one id move once; the later copy is kept and named", async () => {
  const f = fresh(withRounds([
    "**第一轮复核（2026-11-01）**：同上。",
    "",
    "**结论**：仍然成立。",
    "",
    "**第一轮复核（2026-11-01）**：同上。",
    "",
    "**结论二**：补一句。",
    "",
    "**第二轮复核（2026-11-10）**：最新一轮。",
  ]));
  const { preview } = await applied(f.path, ["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  expect(preview.stderr).toContain("identical to another run moved in this write");
  const after = read(f.path);
  const markers = after.split("\n").filter((line) => line.startsWith("<!-- issuemd:archived kind=evidence key=2 "));
  expect(markers.length).toBe(1);
  expect(after.split("\n").filter((line) => line === "**第一轮复核（2026-11-01）**：同上。").length).toBe(1);
  const strict = await run(["check", f.path, "--strict"]);
  expect(strict.stdout + strict.stderr).not.toContain("W278");
  expect(strict.code).toBe(0);
  expect(parseArchive(Buffer.from(read(f.archive))).frames.filter((frame) => frame.kind === "evidence").length).toBe(1);
});

test("item 1: a run identical to one moved earlier stays in place", async () => {
  const f = fresh(withRounds([
    "**第一轮复核（2026-11-01）**：同上。",
    "",
    "**结论**：仍然成立。",
    "",
    "**第二轮复核（2026-11-10）**：最新一轮。",
  ]));
  await applied(f.path, ["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  // The same text comes back by hand, and the next write would move it again.
  const again = read(f.path).replace("**结论**：仍然成立。", "**结论**：仍然成立。\n\n**第一轮复核（2026-11-01）**：同上。");
  writeFileSync(f.path, again);
  const { preview } = await applied(f.path, ["body", f.path, "2", "--to-archive", "--keep-latest", "1"]);
  expect(preview.stderr).toMatch(/identical to/);
  expect(read(f.path)).toBe(again);
  expect((await run(["check", f.path, "--strict"])).code).toBe(0);
});
