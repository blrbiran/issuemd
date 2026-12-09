import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir, archiveWrites, pinnedDate, skipOnWin32, WIN32 } from "../tests/kit.js";
import { shellWord } from "./cli-preview.js";

// Round 40 §4 / §12 R1 (dogfood #259): every --if-plan token binds the
// ledger's identity (real path + parent directory identity) as well as its
// content. A token previewed on one copy never applies to a byte-identical
// copy elsewhere; the same file under another spelling (relative path,
// symlink) is the same ledger.

const root = tempDir("issuemd-round40-plan-path-");
const PROSE = canonical.replace("**期望**：可拖拽并记忆。", "**期望**：可拖拽并记忆。\n\n一段散文，备份到归档文件。");
const ROUNDS2 = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  "",
  "**第三轮复核（2026-11-20）**：已修一半。",
];
const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const ROUNDS = canonical.replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n");

let seq = 0;
/** Two byte-identical ledgers named x.md in two sibling directories. */
const pair = (text: string) => {
  const base = join(root, `${++seq}`);
  const dirA = join(base, "a");
  const dirB = join(base, "b");
  mkdirSync(dirA, { recursive: true });
  mkdirSync(dirB, { recursive: true });
  const A = join(dirA, "x.md");
  const B = join(dirB, "x.md");
  writeFileSync(A, text);
  writeFileSync(B, text);
  return { base, dirA, A, B, archiveA: join(dirA, "x.archive.md"), archiveB: join(dirB, "x.archive.md") };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const planOf = (stderr: string) => /plan: (v[123]:\S+)/.exec(stderr)![1]!;
const BOUND = "(a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on ";

const cwd = process.cwd();
// Round 74 (spec §6): the date pins only with the hooks on (it was inert
// before, so these tests wrote the day they ran, and their golden cases
// changed every day).
pinnedDate("2026-12-01");
afterEach(() => { process.chdir(cwd); });

type Verb = { name: string; text: string; args: (file: string, base: string) => string[]; setup?: (base: string) => void; archive?: true; manifest?: true };
const verbs: Verb[] = [
  { name: "close --note (open row)", text: PROSE, archive: true, args: (file) => ["close", file, "2", "--status", "已修", "--note", "reviewed"] },
  { name: "close --note (closed row)", text: canonical, args: (file) => ["close", file, "1", "--note", "late review"] },
  { name: "compact --bodies keep-latest=1", text: ROUNDS, archive: true, args: (file) => ["compact", file, "--bodies", "keep-latest=1"] },
  {
    name: "close --criteria-manifest", text: canonical, archive: true, manifest: true,
    // One shared manifest, so only the ledger differs between A and B.
    setup: (base) => writeFileSync(join(base, "m.json"), JSON.stringify([{ id: "5", summary: null }])),
    args: (file, base) => ["close", file, "--criteria-manifest", join(base, "m.json")],
  },
  {
    // Fix wave: the body manifest's plan mismatch carries the same clause.
    name: "body --from-manifest", text: canonical, manifest: true,
    setup: (base) => {
      writeFileSync(join(base, "b2.md"), "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n");
      writeFileSync(join(base, "bm.json"), JSON.stringify({ version: 1, items: [{ id: "2", file: join(base, "b2.md"), allowRemove: ["根因", "期望"] }] }));
    },
    args: (file, base) => ["body", file, "--from-manifest", join(base, "bm.json")],
  },
];

for (const verb of verbs) {
  test.skipIf(!archiveWrites && verb.archive === true || verb.manifest === true && skipOnWin32(WIN32.manifest))(`#259 ${verb.name}: the token binds the ledger it was previewed on`, async () => {
    const f = pair(verb.text);
    verb.setup?.(f.base);
    const preview = await run([...verb.args(f.A, f.base), "--dry-run"]);
    expect(preview.code).toBe(0);
    const token = planOf(preview.stderr);

    // A byte-identical copy in another directory: exit 4, nothing written.
    const beforeB = sha(f.B);
    const other = await run([...verb.args(f.B, f.base), "--if-plan", token]);
    expect(other.code).toBe(4);
    expect(other.stderr).toContain(`${BOUND}${shellWord(f.B)})`);
    expect(other.stderr.split("\n")[0]).toContain(BOUND);
    expect(sha(f.B)).toBe(beforeB);
    expect(existsSync(f.archiveB)).toBe(false);

    // The previewed file with one byte changed: exit 4.
    const original = readFileSync(f.A);
    writeFileSync(f.A, original.toString("utf8").replace("128/128", "128/129"));
    const edited = await run([...verb.args(f.A, f.base), "--if-plan", token]);
    if (verb.name.startsWith("compact")) {
      expect(edited.code).toBe(0);
      expect(readFileSync(f.A, "utf8")).toContain("128/129");
      return;
    }
    expect(edited.code).toBe(4);
    expect(edited.stderr).toContain(BOUND);

    // The previewed file, unchanged: applies.
    writeFileSync(f.A, original);
    const applied = await run([...verb.args(f.A, f.base), "--if-plan", token]);
    expect({ code: applied.code, stderr: applied.code === 0 ? "" : applied.stderr }).toEqual({ code: 0, stderr: "" });
    expect(sha(f.A)).not.toBe(beforeB);
  });

  test.skipIf(!archiveWrites && verb.archive === true || verb.manifest === true && skipOnWin32(WIN32.manifest))(`#259 ${verb.name}: relative preview, absolute apply is the same ledger`, async () => {
    const f = pair(verb.text);
    verb.setup?.(f.base);
    process.chdir(f.dirA);
    const preview = await run([...verb.args("x.md", f.base), "--dry-run"]);
    expect(preview.code).toBe(0);
    process.chdir(cwd);
    const applied = await run([...verb.args(f.A, f.base), "--if-plan", planOf(preview.stderr)]);
    expect({ code: applied.code, stderr: applied.code === 0 ? "" : applied.stderr }).toEqual({ code: 0, stderr: "" });
  });
}

test.skipIf(!archiveWrites)("#259 a byte-identical copy in the same directory is another ledger (exit 4)", async () => {
  const f = pair(PROSE);
  const C = join(f.dirA, "y.md");
  writeFileSync(C, PROSE);
  const args = (file: string) => ["close", file, "2", "--status", "已修", "--note", "reviewed"];
  const token = planOf((await run([...args(f.A), "--dry-run"])).stderr);
  const result = await run([...args(C), "--if-plan", token]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain(`${BOUND}${shellWord(C)})`);
  expect(readFileSync(C, "utf8")).toBe(PROSE);
  expect(existsSync(join(f.dirA, "y.archive.md"))).toBe(false);
});

test.skipIf(!archiveWrites)("#259 a symlinked ledger and its target are the same file (close --note, compact)", async () => {
  for (const [text, args] of [
    [PROSE, (file: string) => ["close", file, "2", "--status", "已修", "--note", "reviewed"]],
    [ROUNDS, (file: string) => ["compact", file, "--bodies", "keep-latest=1"]],
  ] as const) {
    const f = pair(text);
    const link = join(f.base, "link.md");
    symlinkSync(f.A, link);
    // Preview through the link, apply on the target.
    const token = planOf((await run([...args(link), "--dry-run"])).stderr);
    const applied = await run([...args(f.A), "--if-plan", token]);
    expect({ code: applied.code, stderr: applied.code === 0 ? "" : applied.stderr }).toEqual({ code: 0, stderr: "" });
    // Preview on a fresh target, apply through the link.
    const g = pair(text);
    const link2 = join(g.base, "link.md");
    symlinkSync(g.A, link2);
    const token2 = planOf((await run([...args(g.A), "--dry-run"])).stderr);
    const applied2 = await run([...args(link2), "--if-plan", token2]);
    expect({ code: applied2.code, stderr: applied2.code === 0 ? "" : applied2.stderr }).toEqual({ code: 0, stderr: "" });
  }
});

test.skipIf(!archiveWrites)("fix wave: the clause quotes FILE for the shell and says re-run once", async () => {
  const f = pair(PROSE);
  const spaced = join(f.base, "my ledger.md");
  writeFileSync(spaced, PROSE);
  const args = (file: string) => ["close", file, "2", "--status", "已修", "--note", "reviewed"];
  const token = planOf((await run([...args(f.A), "--dry-run"])).stderr);
  const result = await run([...args(spaced), "--if-plan", token]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain(`${BOUND}'${spaced}')`);
  // Closed-row note: the old "re-run with --dry-run" tail is gone.
  const closedToken = planOf((await run(["close", f.A, "1", "--note", "late", "--dry-run"])).stderr);
  const closed = await run(["close", f.B, "1", "--note", "late", "--if-plan", closedToken]);
  expect(closed.code).toBe(4);
  expect(closed.stderr.split("\n")[0]!.match(/re-run/g)!.length).toBe(1);
});
