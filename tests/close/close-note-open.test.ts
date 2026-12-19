import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites, skipOnWin32, WIN32 } from "../kit.js";
import { fileURLToPath } from "node:url";
import { shellWord } from "../../src/cli-preview.js";

// Round 40 §3 + §12 R10/R11 (dogfood #265): `close --note` on an open issue
// closes it, so it needs an explicit --status; earlier notes of a reopened
// issue are marked beforeReopen in show.

const root = tempDir("issuemd-round40-note-open-");
let seq = 0;
const fresh = (name = "x.md") => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, name);
  writeFileSync(path, canonical);
  return { dir, path };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const archives = (dir: string) => readdirSync(dir).filter((name) => name.endsWith(".archive.md"));
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);

/** A shim `issuemd` on PATH, so a real shell can run the printed commands. */
const shimDir = join(root, "bin");
mkdirSync(shimDir);
const repo = fileURLToPath(new URL("../..", import.meta.url));
writeFileSync(join(shimDir, "issuemd"), `#!/bin/sh\nexec bun run '${repo}bin/issuemd.ts' "$@"\n`);
chmodSync(join(shimDir, "issuemd"), 0o755);
async function sh(command: string) {
  const child = Bun.spawn(["/bin/sh", "-c", command], {
    stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${shimDir}:${process.env.PATH}` },
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}
const commandAfter = (stderr: string, prefix: string) => {
  const line = stderr.split("\n").find((entry) => entry.startsWith(prefix));
  expect(line).toBeDefined();
  return line!.slice(prefix.length);
};

test("open close --note without --status exits 2", async () => {
  const f = fresh();
  const before = sha(f.path);
  const noteFile = join(f.dir, "n.md");
  writeFileSync(noteFile, "复核：通过\n");
  for (const args of [
    ["--note", "x"],
    ["--note", "x", "--dry-run"],
    ["--note-file", noteFile],
    ["--note-file", noteFile, "--dry-run"],
  ]) {
    const result = await run(["close", f.path, "2", ...args]);
    expect({ args, code: result.code }).toEqual({ args, code: 2 });
    expect(result.stderr).toContain("issuemd close: #2 is open; --note on an open issue closes it, so name the closed status explicitly.");
    expect(result.stderr).toContain(`issuemd close ${shellWord(f.path)} 2`);
    expect(result.stderr).toContain("--status 已修");
    const noteArg = args[0] === "--note" ? "--note x" : "--note-file -";
    expect(result.stderr).toContain(`issuemd narrow ${shellWord(f.path)} 2 ${noteArg} --dry-run`);
    expect(result.stderr).not.toContain("next:");
    expect(sha(f.path)).toBe(before);
    expect(archives(f.dir)).toEqual([]);
  }
  // --json gets the failure envelope, still no write.
  const json = JSON.parse((await run(["close", f.path, "2", "--note", "x", "--json"])).stdout);
  expect(json).toMatchObject({ ok: false, code: 2, command: "close" });
  expect(sha(f.path)).toBe(before);
});

test("--if-plan without --status on an open row is refused the same way", async () => {
  const f = fresh();
  const before = sha(f.path);
  const token = `v2:2026-12-03:${"0".repeat(64)}`;
  const result = await run(["close", f.path, "2", "--note", "x", "--if-plan", token]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#2 is open; --note on an open issue closes it");
  // The stale token is not replayed: it cannot match the --status plan.
  expect(result.stderr).not.toContain(token);
  expect(sha(f.path)).toBe(before);
});

test.skipIf(skipOnWin32(WIN32.binSh))("a review hint can replay a note starting with a dash", async () => {
  const f = fresh();
  for (const targets of [["2"], ["2", "3"]]) {
    const refused = await run(["close", f.path, ...targets, "--note=-verified", "--dry-run"]);
    expect(refused.code).toBe(2);
    const result = await sh(commandAfter(refused.stderr, "  to only record a review: "));
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("-verified");
  }
});

test.skipIf(skipOnWin32(WIN32.binSh))("both printed commands run as printed", async () => {
  // A path that needs quoting proves the shellWord quoting.
  const f = fresh("it's a ledger.md");
  const refused = await run(["close", f.path, "2", "--note", "复核 通过", "--drop-body"]);
  expect(refused.code).toBe(2);
  const toClose = commandAfter(refused.stderr, "  to close it:            ");
  const toRecord = commandAfter(refused.stderr, "  to only record a review: ");
  expect(toClose).toContain("--status 已修");
  expect(toClose).toContain("'复核 通过'");

  // Only record a review: the issue stays open, the body gains the label.
  const before = sha(f.path);
  const preview = await sh(toRecord);
  expect(preview.code).toBe(0);
  expect(sha(f.path)).toBe(before);
  const recorded = await sh(commandAfter(preview.stderr, "next: "));
  expect({ code: recorded.code, stderr: recorded.code === 0 ? "" : recorded.stderr }).toEqual({ code: 0, stderr: "" });
  const view = await show(f.path, "2");
  expect(view.table).toBe("open");
  expect(view.body.text).toMatch(/\*\*复核记录（\d{4}-\d{2}-\d{2}）\*\*：复核 通过/);

  // To close it: closes with the note.
  const closed = await sh(toClose);
  expect({ code: closed.code, stderr: closed.code === 0 ? "" : closed.stderr }).toEqual({ code: 0, stderr: "" });
  const after = await show(f.path, "2");
  expect(after.table).toBe("closed");
  expect(after.status).toBe("已修");
  expect(after.closeNotes.map((note: { text: string }) => note.text)).toEqual(["复核 通过"]);
});

test.skipIf(!archiveWrites)("open close --status 已修 --note still closes", async () => {
  const f = fresh();
  const result = await run(["close", f.path, "2", "--status", "已修", "--note", "x"]);
  expect(result.code).toBe(0);
  const view = await show(f.path, "2");
  expect(view.table).toBe("closed");
  expect(view.closeNotes.map((note: { key: string }) => note.key)).toEqual(["2.1"]);
});

test.skipIf(!archiveWrites)("closed close --note without --status still appends", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "2", "--status", "已修", "--note", "first"])).code).toBe(0);
  const result = await run(["close", f.path, "2", "--note", "second"]);
  expect(result.code).toBe(0);
  expect((await show(f.path, "2")).closeNotes.map((note: { key: string }) => note.key)).toEqual(["2.1", "2.2"]);
});

test.skipIf(!archiveWrites)("reopened issue marks earlier notes", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "2", "--status", "已修", "--note", "first"])).code).toBe(0);
  const closed = await show(f.path, "2");
  expect(closed.closeNotes[0]).not.toHaveProperty("beforeReopen");
  const closedText = await run(["show", f.path, "2"]);
  expect(closedText.stdout).not.toContain("before reopen");

  expect((await run(["reopen", f.path, "2"])).code).toBe(0);
  const reopened = await show(f.path, "2");
  expect(reopened.table).toBe("open");
  expect(reopened.closeNotes[0].beforeReopen).toBe(true);
  const text = await run(["show", f.path, "2"]);
  expect(text.stdout).toMatch(/关闭复核记录 2\.1 \(\d{4}-\d{2}-\d{2}, L\d+, before reopen\)/);

  const listed = JSON.parse((await run(["list", f.path, "--json", "--with-body"])).stdout);
  const issue = listed.issues.find(({ id }: { id: string }) => id === "2");
  expect(issue?.closeNotes).toEqual(reopened.closeNotes);
  expect(issue?.closeNotesComplete).toBe(true);
});

