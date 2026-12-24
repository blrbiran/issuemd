import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites, pinnedDate, printedToken as gateOf } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 41 Task 13 (spec F2a-F2d, G2-G5): expunged find hits, the manifest
// trailing-blank no-op, the input gate on no-change returns, and the new --id
// archived-frame hint.

const root = tempDir("issuemd-round41-tails-");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, target: join(dir, "expunged.md") };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const FORGED = "0123456789abcdef";
async function forgedInput(args: string[]) {
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const token = JSON.parse(preview.stdout).ifUnchanged as string;
  return token.slice(0, 33) + FORGED + token.slice(49);
}

/** Preview then apply, with the preview's own gate. */
async function applyWith(args: string[]) {
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run([...args, "--if-unchanged", gateOf(preview.stderr)]);
  expect(applied.code).toBe(0);
  return applied;
}

test.skipIf(!archiveWrites)("find: a moved row's id is closed like any other; expunged means its row is nowhere", async () => {
  // Round 42 A2: row 6 merges into #3, so #3 cannot leave the ledger alone.
  const f = fresh(canonical.replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", ""));
  // Close #3 and #4 with their bodies backed up to the archive file, then expunge #3.
  await applyWith(["close", f.path, "3", "--status", "已修", "--criteria", "ok"]);
  await applyWith(["close", f.path, "4", "--status", "已修", "--criteria", "ok"]);
  await applyWith(["expunge", f.path, "3"]);
  const json = JSON.parse((await run(["find", f.path, "--json", "--", "导出"])).stdout);
  const hits: { id: string | null; table?: string; where: string }[] = json.hits ?? json.matches ?? json;
  const archived = hits.filter((hit) => hit.where === "archive-file");
  const three = archived.filter((hit) => hit.id === "3");
  expect(three.length).toBeGreaterThan(0);
  expect(three.every((hit) => hit.table === "closed")).toBe(true);
  const four = JSON.parse((await run(["find", f.path, "--json", "--", "滚动"])).stdout);
  const fourHits: { id: string | null; table?: string; where: string }[] = four.hits ?? four.matches ?? four;
  const closedArchived = fourHits.filter((hit) => hit.where === "archive-file" && hit.id === "4");
  expect(closedArchived.length).toBeGreaterThan(0);
  expect(closedArchived.every((hit) => hit.table === "closed")).toBe(true);
  expect((await run(["find", f.path, "--", "导出"])).stdout).not.toContain("expunged");
  // Retired by an older build, which kept no row: only the number is left.
  writeFileSync(f.path, readFileSync(f.path, "utf8").replace(/^<!-- issuemd:archived-rows: .*\n/mu, ""));
  const text = (await run(["find", f.path, "--", "导出"])).stdout;
  expect(text).toContain("expunged");
});

/** The ledger's snapshot, from any preview. */
const snapshotOf = async (path: string) => /snapshot: ([0-9a-f]{16})/.exec((await run(["new", path, "--title", "probe", "--dry-run"])).stderr)![1]!;

test.skipIf(!archiveWrites)("G4: a forged S-I or bare S cannot apply a file-backed no-op close note", async () => {
  const f = fresh();
  await applyWith(["close", f.path, "3", "--status", "已修", "--criteria", "ok"]);
  const note = join(f.dir, "note.txt");
  writeFileSync(note, "复测通过\n");
  const first = await run(["close", f.path, "3", "--note-file", note, "--dry-run"]);
  expect(first.code).toBe(0);
  const plan = /--if-plan (\S+)\)/.exec(first.stderr)![1]!;
  expect((await run(["close", f.path, "3", "--note-file", note, "--if-plan", plan])).code).toBe(0);
  const before = sha(f.path);
  const snapshot = await snapshotOf(f.path);
  // The same note again is recorded already: a no-change return that skips commit.
  const bare = await run(["close", f.path, "3", "--note-file", note, "--if-unchanged", snapshot]);
  expect(bare.code).toBe(4);
  expect(bare.stderr).toContain("bare content snapshot");
  const noteArgs = ["close", f.path, "3", "--note-file", note];
  const preview = JSON.parse((await run([...noteArgs, "--dry-run", "--json"])).stdout);
  const matching = await run([...noteArgs, "--if-unchanged", preview.ifUnchanged]);
  expect(matching.code).toBe(0);
  expect(matching.stdout).toBe("(no changes)\n");
  const forged = await run([...noteArgs, "--if-unchanged", await forgedInput(noteArgs)]);
  expect(forged.code).toBe(4);
  expect(forged.stderr).toContain("E132");
  expect(sha(f.path)).toBe(before);
});

test("G4: a forged S-I on other no-change returns exits 4 (E132)", async () => {
  const f = fresh();
  const snapshot = await snapshotOf(f.path);
  const note = join(f.dir, "n.txt");
  writeFileSync(note, "x\n");
  const before = sha(f.path);
  // reopen to the status the row already has; body --from-archive with no pointers.
  for (const args of [
    ["reopen", f.path, "2", "--status", "未决"],
    ["body", f.path, "2", "--from-archive"],
  ]) {
    const bare = await run([...args, "--if-unchanged", snapshot]);
    expect({ args, code: bare.code, out: bare.stdout }).toEqual({ args, code: 0, out: "(no changes)\n" });
    const forged = await run([...args, "--if-unchanged", await forgedInput(args)]);
    expect({ args, code: forged.code }).toEqual({ args, code: 4 });
    expect(forged.stderr).toContain("E132");
  }
  expect(sha(f.path)).toBe(before);
});

const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;
const table = ["| 编号 | 摘要 |", "|---|---|", "| 2 | 旧引用 |", "| 485 | 远处的旧引用 |"];
const rounds = [`**复测记录（2026-11-01）**${stamp(1)}`, "一轮", "", ...table, "", `**复测记录（2026-11-02）**${stamp(2)}`, "二轮", ""].join("\n");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");

async function framed(close: boolean) {
  const f = fresh(template);
  writeFileSync(join(f.dir, "body.md"), `${rounds}\n**验收判据**\n- 甲\n`);
  expect((await run(["new", f.path, "--title", "t1", "--body-file", join(f.dir, "body.md")])).code).toBe(0);
  const dry = await run(["body", f.path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", f.path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", gateOf(dry.stderr)])).code).toBe(0);
  if (close) await applyWith(["close", f.path, "1", "--status", "已修", "--criteria", "甲"]);
  return f;
}

test.skipIf(!archiveWrites)("new --id: an OPEN row's archived frame cites the id -> the refusal names the body --from-archive command", async () => {
  const f = await framed(false);
  const refused = await run(["new", f.path, "--title", "占号", "--id", "485"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("archived evidence frame 1");
  expect(refused.stderr).toContain(`issuemd body ${ledgerArgument(f.path)} 1 --from-archive --dry-run (then --if-unchanged S-I)`);
});

test.skipIf(!archiveWrites)("new --id: a CLOSED owner keeps the original wording", async () => {
  const f = await framed(true);
  const refused = await run(["new", f.path, "--title", "占号", "--id", "485"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("cites it; pick another id\n");
  expect(refused.stderr).not.toContain("--from-archive");
});

test.skipIf(!archiveWrites)("G4 fix: forged expunge S-I refuses without writes; the full preview token works", async () => {
  const f = fresh(canonical);
  await applyWith(["close", f.path, "3", "--status", "已修", "--criteria", "ok"]);
  const before = sha(f.path);
  const expunge = ["expunge", f.path, "3"];
  const forged = await run([...expunge, "--if-unchanged", await forgedInput(expunge)]);
  expect(forged.code).toBe(4);
  expect(forged.stderr).toContain("E132");
  expect(sha(f.path)).toBe(before);
  const real = await applyWith(expunge);
  expect(real.code).toBe(0);
  expect(sha(f.path)).not.toBe(before);
});

