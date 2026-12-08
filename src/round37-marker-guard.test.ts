import { beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { __commitWithArchiveForTest, markerLossProblem, run } from "./cli.js";
import { parseArchive } from "./archive-file.js";
import { parseLedger } from "./ledger.js";
import { canonical, tempDir, archiveWrites } from "../tests/kit.js";

// Round 37 Task 6 (spec §15.6, replacing the per-verb list in §8): a write
// that loses an evidence or section marker is refused unless it moves the
// marker into a frame, keeps it in a kept body, or opts in explicitly.

const root = tempDir("issuemd-round37-marker-guard-");
let seq = 0;
const dirOf = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  return dir;
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;

const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const ROUNDS = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "- 步骤 a",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
];

/** A ledger whose #2 holds one real evidence pointer block, and its archive. */
let moved = "";
let archive = "";
let marker = "";
let pointerLabel = "";
let sha16 = "";
beforeAll(async () => {
  if (!archiveWrites) return; // every test here starts from a real move
  const dir = dirOf();
  const path = join(dir, "x.md");
  writeFileSync(path, canonical.replace(CRITERIA2, CRITERIA2 + ROUNDS.join("\n") + "\n"));
  const preview = await run(["body", path, "2", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["body", path, "2", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  moved = read(path);
  archive = read(join(dir, "x.archive.md"));
  marker = moved.split("\n").find((line) => line.startsWith("<!-- issuemd:archived kind=evidence key=2 "))!;
  pointerLabel = moved.split("\n").find((line) => line.startsWith("**外移记录**"))!;
  sha16 = /sha256=([0-9a-f]{16})/.exec(marker)![1]!;
});

const fresh = (text = moved) => {
  const dir = dirOf();
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  writeFileSync(join(dir, "x.archive.md"), archive);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const markerLine = (text: string) => text.split("\n").indexOf(marker) + 1;

function expectUnchanged(f: { path: string; archive: string }, text = moved) {
  expect(read(f.path)).toBe(text);
  expect(read(f.archive)).toBe(archive);
}

function expectGuardRefusal(stderr: string, line: number) {
  expect(stderr).toContain(`L${line} #2 evidence ${sha16}`);
  expect(stderr).toContain("--from-archive");
  expect(stderr).toContain("--allow-archived-drop");
  expect(stderr).toContain('allowRemove: ["(archived)"]');
  expect(stderr.indexOf("--from-archive")).toBeLessThan(stderr.indexOf("--allow-archived-drop"));
}

// ---- refused --------------------------------------------------------------

test.skipIf(!archiveWrites)("body --from-manifest: refused without \"(archived)\", allowed with it", async () => {
  const f = fresh();
  const body = join(f.dir, "2.md");
  writeFileSync(body, "**现象**：侧栏固定 240px，无法拖拽。\n\n**验收判据**：重启后保持上次宽度。\n");
  const manifest = join(f.dir, "m.json");
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "2", file: "2.md", allowRemove: ["根因", "期望", "第二轮复核（2026-11-10）"] }] }));
  const refused = await run(["body", f.path, "--from-manifest", manifest, "--dry-run"]);
  expect(refused.code).toBe(2);
  expectGuardRefusal(refused.stderr, markerLine(moved));
  expectUnchanged(f);

  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "2", file: "2.md", allowRemove: ["根因", "期望", "第二轮复核（2026-11-10）", "(archived)"] }] }));
  const preview = await run(["body", f.path, "--from-manifest", manifest, "--dry-run"]);
  expect(preview.code).toBe(0);
  const token = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  const applied = await run(["body", f.path, "--from-manifest", manifest, "--if-plan", token]);
  expect(applied.code).toBe(0);
  expect(read(f.path)).not.toContain(marker);
  expect(applied.stderr).toContain(`#2 evidence ${sha16}`);
});

// Regression tests (parked item 12): the three below passed before the
// guard existed — these verbs already refuse or keep the marker for reasons
// of their own — so they pin today's behaviour rather than prove the guard.

test.skipIf(!archiveWrites)("the shared gate refuses any write that loses a marker (backstop for every verb)", async () => {
  const f = fresh();
  const { result } = await __commitWithArchiveForTest(f.path, (_ledger, lines) => ({
    candidate: lines.filter((line) => line !== marker && line !== pointerLabel),
    frames: [],
  }), false);
  expect(result.code).toBe(2);
  expectGuardRefusal(result.stderr, markerLine(moved));
  expectUnchanged(f);
});

test.skipIf(!archiveWrites)("plain prune of a kept body holding a marker is refused; prune --to-archive moves it into a frame", async () => {
  const f = fresh();
  const closed = await run(["close", f.path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"]);
  expect(closed.code).toBe(0);
  const kept = read(f.path);
  expect(kept).toContain(marker);
  const preview = await run(["prune", f.path, "2", "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr).toContain(`#2 evidence ${sha16}`);
  expect(preview.stderr).toContain("--to-archive");
  expect(read(f.path)).toBe(kept);
  const toArchive = await run(["prune", f.path, "2", "--to-archive", "--dry-run"]);
  expect(toArchive.code).toBe(0);
});

// ---- allowed --------------------------------------------------------------

test.skipIf(!archiveWrites)("default close passes: the marker rides into the body frame", async () => {
  const f = fresh();
  const result = await run(["close", f.path, "2", "--status", "已修", "--criteria", "ok"]);
  expect(result.code).toBe(0);
  expect(read(f.path)).not.toContain(marker);
  const frames = parseArchive(Buffer.from(read(f.archive))).frames;
  const body = frames.find((frame) => frame.kind === "body" && frame.key === "2")!;
  expect(body.payload).toContain(marker);
});

test.skipIf(!archiveWrites)("--from-archive passes the guard", async () => {
  const f = fresh();
  const preview = await run(["body", f.path, "2", "--from-archive", "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["body", f.path, "2", "--from-archive", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(read(f.path)).not.toContain(marker);
  expect(read(f.path)).toContain("**第一轮复核（2026-11-01）**");
});

// ---- the comparison itself ------------------------------------------------

test.skipIf(!archiveWrites)("markerLossProblem compares the (kind, key, sha16) multiset over evidence and section markers", () => {
  const ledger = (extra: string) => parseLedger(moved.replace(CRITERIA2, CRITERIA2 + extra));
  const twice = ledger(`\n${pointerLabel}\n${marker}\n`);
  const once = parseLedger(moved);
  // One copy of a duplicated marker lost is still a loss.
  expect(markerLossProblem(twice, once, {})).toContain(`#2 evidence ${sha16}`);
  expect(markerLossProblem(once, once, {})).toBeUndefined();
  const none = parseLedger(moved.replace(`${marker}\n`, ""));
  expect(markerLossProblem(once, none, {})).toContain(`#2 evidence ${sha16}`);
  // A marker written into a frame payload is not lost.
  expect(markerLossProblem(once, none, { intoFrames: [["x", marker]] })).toBeUndefined();
  expect(markerLossProblem(once, none, { allowDrop: true })).toBeUndefined();
  // Section markers are compared the same way.
  const sectionMarker = "<!-- issuemd:archived kind=section key=s-0123456789ab sha256=0123456789abcdef -->";
  const withSection = parseLedger(moved.replace("## 附录", `## 旧记录\n\n**外移记录**：x\n${sectionMarker}\n\n## 附录`));
  const withoutSection = parseLedger(moved.replace("## 附录", "## 旧记录\n\n**外移记录**：x\n\n## 附录"));
  expect(markerLossProblem(withSection, withoutSection, {})).toContain("s-0123456789ab section 0123456789abcdef");
});

// Parked item 6 (T6): adopt writes without gateCandidate, so it runs the
// marker guard itself. An orphan body (no table row) is moved out of 正文 by
// adopt; an evidence marker in it would no longer point from a body.

// Parked item 8 (T6): with --occurrence, only the chosen copy decides. A
// hand-written **外移记录** block before the pointer block is ordinary text.

// Parked item 9 (T6): a marker-shaped line inside a code fence is example
// text, not a pointer; the refusal must not call it one.
