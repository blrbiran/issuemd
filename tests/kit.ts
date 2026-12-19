// The test kit: scratch directories, the canonical ledger, and fixture writers.
//
// Every test file used to carry the same prelude (`mkdtempSync` + a top-level
// `afterAll(rmSync)` + reading `fixtures/canonical-clean.md` + a three-line
// `fixture()` writer with its own counter). Isolation stays per file: each
// call makes its own directory and counter; only the code is shared. Not
// built or shipped (tsconfig includes only `bin/**` and `src/**`).
import { afterAll, afterEach, beforeEach } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveWritesSupported } from "../src/archive-file.js";
import { starterLines } from "../src/start-ledger.js";
import { envAllowsArchiveIndex } from "../src/archive-index-config.js";

/** The token a preview printed for the next command: full S-I when present, else the bare snapshot. */
export function printedToken(text: string): string {
  const token = /--if-unchanged ([0-9a-f]{16}(?:-[^\s)]+)?)(?=[\s)]|$)/u.exec(text)?.[1];
  return token ?? /snapshot: ([0-9a-f]{16}(?:-[^\s)]+)?)/u.exec(text)![1]!;
}

/**
 * Whether this run can write archive files: false on Windows, and under
 * under ISSUEMD_TEST_PLATFORM=win32 on any OS (round 70). A
 * test whose contract needs an archive write is declared with
 * `test.skipIf(!archiveWrites)`; the refusal itself is pinned by
 * src/archive-unsupported.test.ts, which runs in both modes.
 *
 * ISSUEMD_TEST_FORCE_GATES=1 opens every such gate: run the suite with it and
 * ISSUEMD_TEST_PLATFORM=win32, and the failures are exactly the tests that
 * need an archive write — the way the gated set was derived (round 70).
 */
export const archiveWrites = process.env.ISSUEMD_TEST_FORCE_GATES === "1" || archiveWritesSupported();

/**
 * Whether to skip on this platform: true on real Windows (not under
 * ISSUEMD_TEST_PLATFORM=win32, which only simulates the archive-write
 * refusal). Round 74 (spec §5): every test, or part of a test, that cannot run
 * on Windows says so through this one helper, with the reason it cannot, so
 * `grep -rn skipOnWin32 src tests` is the inventory:
 *
 *     test.skipIf(skipOnWin32(WIN32.fifo))("name", …)
 *     describe.skipIf(skipOnWin32(reason))("name", …)
 *     if (!skipOnWin32(reason)) { …one assertion or loop case… }
 *
 * It stays a `test.skipIf(…)` statement so scripts/test-ranges.mjs still
 * sees the test (the golden corpus attributes cases by it).
 */
export function skipOnWin32(reason: string): boolean {
  if (reason.trim() === "") throw new Error("skipOnWin32 needs the reason the test cannot run on Windows");
  return process.platform === "win32";
}

/** Reasons several files share. */
export const WIN32 = {
  manifest: "manifest reads are refused on Windows by contract (no O_NOFOLLOW/O_NONBLOCK); src/body-manifest-cli.test.ts pins the refusal",
  posixModes: "Windows has no POSIX permission bits: chmod cannot make a file or directory unreadable or unwritable, and modes read back as 0o666",
  fifo: "Windows has no FIFOs (MSYS mkfifo makes an emulated one that node does not see as a FIFO)",
  binSh: "no /bin/sh on Windows",
  golden: "the golden corpus tooling is POSIX-only (the harvest takes only 0o644/0o755 files, templates POSIX paths, and the fast build pins POSIX-relative bundle paths); the Linux job runs golden",
  patch: "MSYS patch(1) writes its -o output in text mode (CRLF)",
} as const;

/**
 * Whether this run lets a write leave `<archive>.idx` (false when the suite
 * is run by hand under ISSUEMD_ARCHIVE_INDEX=off, the switch paired-bench
 * and the operator use; neither CI nor `npm test` sets it). A test
 * that asserts the index exists says what it expects under off, or, when it
 * measures reads through the index, skips with `test.skipIf(!archiveIndexOn)`.
 */
export const archiveIndexOn = envAllowsArchiveIndex();

/** Use only around in-process lock-refusal tests that do not assert timing or a second attempt. */
export async function withoutLockPoll<T>(run: () => Promise<T>): Promise<T> {
  const { __withoutLockPollForTest } = await import("../src/cli-commit.js");
  return __withoutLockPollForTest(run);
}

/**
 * Pin the date every test of this file writes (`ISSUEMD_TEST_HOOKS=1` and
 * `ISSUEMD_TEST_DATE=date` around each test; earlier values come back after
 * it). Call it at module top level. The harvested cases then carry the pinned
 * date, so a test whose output only depends on the date replays faithfully
 * and can be retired into the golden corpus (round 73, spec §13 I4).
 */
export function pinnedDate(date: string): void {
  const names = ["ISSUEMD_TEST_HOOKS", "ISSUEMD_TEST_DATE"] as const;
  let saved: (string | undefined)[] = [];
  beforeEach(() => {
    saved = names.map((name) => process.env[name]);
    process.env.ISSUEMD_TEST_HOOKS = "1";
    process.env.ISSUEMD_TEST_DATE = date;
  });
  afterEach(() => {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name];
      else process.env[name] = saved[index];
    });
  });
}

/** The canonical-clean ledger text. */
export const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

/** The canonical-clean ledger text (kept for older call sites). */
export function canonicalLedger(): string {
  return canonical;
}

/**
 * `mkdtempSync(join(tmpdir(), prefix))`, removed after the file's tests.
 * Call it at module top level, where the old `afterAll` lived.
 */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Write `text` to `dir/name` and return the path. */
export function makeFixture(dir: string, name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

type DefaultText = string | (() => string);
const textOf = (text: DefaultText) => typeof text === "function" ? text() : text;

/**
 * A flat fixture writer: `fixture(text, name)` writes `dir/name`, where the
 * default name is `naming(n)` for this writer's own counter n = 1, 2, … (an
 * explicit name does not advance the counter).
 */
export function writer(dir: string, naming: (n: number) => string = (n) => `${n}.md`, defaultText: DefaultText = canonical) {
  let sequence = 0;
  return (text: string = textOf(defaultText), name: string = naming(++sequence)): string => makeFixture(dir, name, text);
}

/** One directory per fixture: `root/<n>/<name>`, so sidecar files never collide. */
export function writerInDirs(root: string, fileName = "x.md", defaultText: DefaultText = canonical) {
  let sequence = 0;
  return (text: string = textOf(defaultText), name: string = fileName): string => {
    const dir = join(root, `${++sequence}`);
    mkdirSync(dir);
    return makeFixture(dir, name, text);
  };
}

export function round42Fixtures(label: string, layout: "directory" | "flat" = "directory") {
  const root = tempDir(`issuemd-${label}-`);
  const flat = writer(root);
  const dirs = writerInDirs(root);
  return {
    root,
    fixture(text = canonical, name = "x.md"): string {
      return layout === "flat" ? flat(text) : dirs(text, name);
    },
  };
}

/**
 * #385: close in the legacy appendix form (pointers, close-note blocks and
 * criteria items records in 附录) for every test of this file, for tests of
 * the legacy movers and readers that real, unmigrated ledgers still use.
 */
export function legacyCloseForm(): void {
  let previous: string | undefined;
  beforeEach(() => { previous = process.env.ISSUEMD_TEST_CLOSED_RECORDS; process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off"; });
  afterEach(() => { if (previous === undefined) delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; else process.env.ISSUEMD_TEST_CLOSED_RECORDS = previous; });
}

/**
 * Round 10 §2.3: a write builds `<archive>.idx` only for archives of 1 MiB
 * or more. Tests of the index mechanics use small archives, so they lower
 * the threshold for every test of their file.
 */
export function indexSmallArchives(): void {
  let previous: string | undefined;
  beforeEach(() => { previous = process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES; process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES = "0"; });
  afterEach(() => { if (previous === undefined) delete process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES; else process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES = previous; });
}

/** Round 10: the Chinese starter `new` lays out for Chinese input. */
export const zhStarter = `${starterLines("zh").join("\n")}\n`;
/**
 * The 2026-12-14 to round-10 starter: zh structure, English statuses (W293
 * advises converting it). Tests written against TEMPLATE.md before round 10
 * keep their exact ledger with it.
 */
export const starter1214 = zhStarter.replace(/<!-- issuemd:statuses:begin -->[\s\S]*?<!-- issuemd:statuses:end -->/u,
  () => starterLines("en").join("\n").match(/<!-- issuemd:statuses:begin english -->[\s\S]*?<!-- issuemd:statuses:end -->/u)![0]
    .replace("| Status | Class |", "| 状态 | 分类 |"));
