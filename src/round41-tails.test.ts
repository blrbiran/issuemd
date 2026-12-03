import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 Task 13 (spec F2a-F2d, G2-G5): expunged find hits, the manifest
// trailing-blank no-op, the input gate on no-change returns, and the new --id
// archived-frame hint.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-tails-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, target: join(dir, "expunged.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const gateOf = (stderr: string) => /--if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{48})?)\)/.exec(stderr)![1]!;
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

test("find: a hit in an expunged number's archived frame is table expunged; an unexpunged closed id stays closed", async () => {
  // Round 42 A2: row 6 merges into #3, so #3 cannot leave the ledger alone.
  const f = fresh(canonical.replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", ""));
  // Close #3 and #4 with their bodies backed up to the archive file, then expunge #3.
  await applyWith(["close", f.path, "3", "--status", "已修", "--criteria", "ok"]);
  await applyWith(["close", f.path, "4", "--status", "已修", "--criteria", "ok"]);
  await applyWith(["expunge", f.path, "3", "--to", f.target]);
  const json = JSON.parse((await run(["find", f.path, "--json", "--", "导出"])).stdout);
  const hits: { id: string | null; table?: string; where: string }[] = json.hits ?? json.matches ?? json;
  const archived = hits.filter((hit) => hit.where === "archive-file");
  const three = archived.filter((hit) => hit.id === "3");
  expect(three.length).toBeGreaterThan(0);
  expect(three.every((hit) => hit.table === "expunged")).toBe(true);
  const four = JSON.parse((await run(["find", f.path, "--json", "--", "滚动"])).stdout);
  const fourHits: { id: string | null; table?: string; where: string }[] = four.hits ?? four.matches ?? four;
  const closedArchived = fourHits.filter((hit) => hit.where === "archive-file" && hit.id === "4");
  expect(closedArchived.length).toBeGreaterThan(0);
  expect(closedArchived.every((hit) => hit.table === "closed")).toBe(true);
  const text = (await run(["find", f.path, "--", "导出"])).stdout;
  expect(text).toContain("expunged");
});

const manifestFor = (dir: string, id: string, body: string) => {
  writeFileSync(join(dir, "b.md"), body);
  const m = join(dir, "m.json");
  writeFileSync(m, JSON.stringify({ version: 1, items: [{ id, file: "b.md", allowRemove: ["根因", "期望"] }] }));
  return m;
};

test("manifest: an item differing from the current body only by trailing blank lines is (no changes), no replaced receipt", async () => {
  const f = fresh();
  const shown = (await run(["show", f.path, "2", "--body-only"])).stdout;
  const m = manifestFor(f.dir, "2", shown.replace(/\n+$/, "") + "\n\n\n");
  const before = read(f.path);
  const preview = await run(["body", f.path, "--from-manifest", m, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toBe("(no changes)\n");
  expect(preview.stderr).not.toContain("replaced");
  const planned = /plan: (\S+)/.exec(preview.stderr)?.[1];
  const applied = await run(["body", f.path, "--from-manifest", m, ...(planned ? ["--if-plan", planned] : ["--dry-run"])]);
  expect(applied.stdout).toBe("(no changes)\n");
  expect(applied.stderr).not.toContain("replaced");
  expect(read(f.path)).toBe(before);
});

test("manifest: changing one word in the middle is still replaced", async () => {
  const f = fresh();
  const shown = (await run(["show", f.path, "2", "--body-only"])).stdout;
  const lines = shown.replace(/\n+$/, "").split("\n");
  const i = lines.findIndex((line) => line.length > 4);
  lines[i] = lines[i]!.replace(/.$/, "X");
  const m = manifestFor(f.dir, "2", lines.join("\n") + "\n");
  const preview = await run(["body", f.path, "--from-manifest", m, "--dry-run"]);
  expect(preview.stderr).toContain("replaced");
});

/** The ledger's snapshot, from any preview. */
const snapshotOf = async (path: string) => /snapshot: ([0-9a-f]{16})/.exec((await run(["new", path, "--title", "probe", "--dry-run"])).stderr)![1]!;

test("G4: a forged S-I on a no-change path exits 4 with E132 and leaves the file alone; a bare S is unchanged", async () => {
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
  expect(bare.code).toBe(0);
  expect(bare.stdout).toBe("(no changes)\n");
  const noteArgs = ["close", f.path, "3", "--note-file", note];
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
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");

async function framed(close: boolean) {
  const f = fresh(template);
  writeFileSync(join(f.dir, "body.md"), `${rounds}\n**验收判据**\n- 甲\n`);
  expect((await run(["new", f.path, "--title", "t1", "--body-file", join(f.dir, "body.md")])).code).toBe(0);
  const dry = await run(["body", f.path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", f.path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", gateOf(dry.stderr)])).code).toBe(0);
  if (close) await applyWith(["close", f.path, "1", "--status", "已修", "--criteria", "甲"]);
  return f;
}

test("new --id: an OPEN row's archived frame cites the id -> the refusal names the body --from-archive command", async () => {
  const f = await framed(false);
  const refused = await run(["new", f.path, "--title", "占号", "--id", "485"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("archived evidence frame 1");
  expect(refused.stderr).toContain(`issuemd body '${f.path}' 1 --from-archive --dry-run (then --if-unchanged S)`);
});

test("new --id: a CLOSED owner keeps the original wording", async () => {
  const f = await framed(true);
  const refused = await run(["new", f.path, "--title", "占号", "--id", "485"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("cites it; pick another id\n");
  expect(refused.stderr).not.toContain("--from-archive");
});

test("G4 fix: expunge with a forged S-I exits 4 and writes nothing; the real S still works", async () => {
  // Round 42 A2: row 6 merges into #3, so #3 cannot leave the ledger alone.
  const f = fresh(canonical.replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", ""));
  await applyWith(["close", f.path, "3", "--status", "已修", "--criteria", "ok"]);
  const snapshot = await snapshotOf(f.path);
  const before = sha(f.path);
  const expunge = ["expunge", f.path, "3", "--to", f.target];
  const forged = await run([...expunge, "--if-unchanged", await forgedInput(expunge)]);
  expect(forged.code).toBe(4);
  expect(forged.stderr).toContain("E132");
  expect(sha(f.path)).toBe(before);
  expect(existsSync(f.target)).toBe(false);
  const real = await run(["expunge", f.path, "3", "--to", f.target, "--if-unchanged", snapshot]);
  expect(real.code).toBe(0);
  expect(existsSync(f.target)).toBe(true);
});

test("G4 fix: a committed write with the correct S-I still exits 0", async () => {
  const f = fresh();
  const body = join(f.dir, "b.md");
  writeFileSync(body, "**现象**：新。\n\n**根因**：甲\n\n**期望**：乙\n\n**验收判据**\n- 甲\n");
  const preview = await run(["body", f.path, "2", "--body-file", body, "--dry-run"]);
  const token = gateOf(preview.stderr);
  expect(token).toContain("-");
  const applied = await run(["body", f.path, "2", "--body-file", body, "--if-unchanged", token]);
  expect(applied.code).toBe(0);
});
