import { expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerIdentityDigest } from "../../src/body-manifest.js";
import { __setTestHook, type TestHook } from "../../src/io.js";
import { lockPath } from "../../src/lock.js";
import type { CliResult } from "../../src/cli-result.js";
import type { RunContext } from "../../src/cli-preview.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { executeWrite } from "../../src/write/executor.js";
import { openWriteSnapshot } from "../../src/write/snapshot.js";
import { planCell } from "../../src/write/planners/issue.js";
import type { ApplyPolicy, ExpungeToTarget, FileTarget, WritePlan } from "../../src/write/types.js";
import { payloadSha, type FrameInput } from "../../src/archive-file.js";
import { setArchivedPointer } from "../../src/ledger-edit.js";
import { inventoryExpungeTo } from "../../src/expunge-to.js";
import { parseLedger } from "../../src/ledger.js";
import { archiveWrites, pinnedDate, tempDir, skipOnWin32, WIN32 } from "../kit.js";
import { legacyKeptBodyAdvice, legacyLedgerArgument, normalizePreviewReceipt } from "../oracles/reviewed-contract-normalize.js";
import { BASE_PINS } from "../oracles/executor-base-pins-r74.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73 Task 7 (spec §6, §13 I8): status, priority and rename run through
// the write executor. Every result must equal the frozen round-73 base build's
// byte for byte (code, stdout, stderr, meta, resulting file).
//
// The frozen build (.superpowers/sdd/round73-base/build) is gitignored: its
// comparisons skip where it is missing (CI, a fresh clone) unless
// ISSUEMD_REQUIRE_BASE=1, which makes each of them fail instead. Round-closing
// gates run `ISSUEMD_REQUIRE_BASE=1 TZ=UTC bun test tests/write/write-executor.test.ts`.
// The round-74 executor branch pins (BASE_PINS) need no build: they hold the
// base build's sessions as literals.

// Round 74 (spec §6): both builds write the same pinned date, with the test
// hooks on for every call of a test (they were turned on only around the
// call a test hook watches, and off again after it). The golden harvest pins
// the date of every call it records, and the base build's calls are not
// among them.
pinnedDate("2026-12-08");

const BASE = new URL("../../.superpowers/sdd/round73-base/build/src/cli.js", import.meta.url);
const hasBase = existsSync(BASE);
// The frozen build is gitignored, so on CI and on a fresh clone every test
// that compares with it skips. ISSUEMD_REQUIRE_BASE=1 (the round-closing
// local gate sets it) turns that skip into a failure: the tests run and fail
// on the missing build, as does the check below.
const requireBase = process.env.ISSUEMD_REQUIRE_BASE === "1";
const noBase = !hasBase && !requireBase;
test.skipIf(!requireBase)("ISSUEMD_REQUIRE_BASE=1: the frozen round-73 base build is present", () => {
  expect(existsSync(BASE), `ISSUEMD_REQUIRE_BASE=1 but the frozen build is missing: ${BASE.pathname}`).toBe(true);
});
const root = tempDir("issuemd-write-executor-");
let seq = 0;

type Run = (argv: string[]) => Promise<CliResult>;
let baseRun: Run | undefined;
const loadBase = async (): Promise<Run> => {
  if (!hasBase) throw new Error(`the frozen round-73 base build is missing: ${BASE.pathname} (ISSUEMD_REQUIRE_BASE=1 makes this a failure, not a skip)`);
  return baseRun ??= ((await import(BASE.href)) as { run: Run }).run;
};

const FIXTURES = ["canonical-clean.md", "crlf-bom.md"];
const fileFixture = (name: string) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));
/** Derived ledgers: canonical-clean with #2 sharing its row with #21, which has no body. */
const DERIVED: Record<string, () => Buffer> = {
  "shared-row.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2, 21 | 未决 | P1 | 侧栏宽度不可调 |")),
  /** #2 with a dated review round, which `body --to-archive --block` can move. */
  "review-round.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
  /** A custom H2 between 正文 and 附录, which `section` can drop or move. */
  "custom-h2.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("\n## 附录\n", "\n## 设计笔记\n\n侧栏宽度方案：拖拽柄 + localStorage。\n\n### 备选\n\n固定三档宽度。\n\n## 附录\n")),
  /** An unclosed comment opens 附录: a kept body inserted there is invisible, so close --keep-body fails its v3 proof after the plan token. */
  "appendix-comment.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("## 附录\n", "## 附录\n<!--\n")),
  /** custom-h2 and two-rounds at once: compact moves a section and a body round in one run. */
  "compact-all.md": () => Buffer.from(DERIVED["custom-h2.md"]!().toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-28）**：初测失败。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
  /** #2 with two dated review rounds, so `--keep-latest 1` moves the older one. */
  "two-rounds.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-28）**：初测失败。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
};
const fixture = (name: string) => DERIVED[name]?.() ?? fileFixture(name);
/** Write an input file next to the ledger and return its path. */
const beside = (path: string, name: string, text: string) => {
  const input = join(dirname(path), name);
  writeFileSync(input, text);
  return input;
};

function fresh(name: string) {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, fixture(name));
  return { dir, path };
}

/** Adapt the explicitly changed human views, leaving tokens, diffs and file effects in the comparison. */
function reviewedPresentation(result: CliResult, criteriaWipe = false): CliResult {
  // Dated close previews now carry an r1 effect suffix. Only this intentional
  // addition is projected away; each executable is applied with its own token.
  const closeDateSuffix = result.code === 0 && ((result.meta?.dryRun && /^next: issuemd close /m.test(result.stderr)) ||
    (/^\{"ok":true,"code":0,"command":"close",/u.test(result.stdout) && /"dryRun":true/u.test(result.stdout)))
    ? /(\b[0-9a-f]{16}-[0-9a-f]{48})-r1-2026-12-08-[0-9a-f]{64}\b/g : undefined;
  const closeToken = (text: string) => closeDateSuffix ? text.replace(closeDateSuffix, "$1") : text;
  const message = (text: string) => legacyKeptBodyAdvice(criteriaWipe
    ? text.replace(/^warning: #\d+[a-z]? loses text in \*\*验收判据\*\* \(emptied\)\n/gm, "")
      .replace(/(removed \d+ of \d+ criteria items) with \*\*验收判据\*\* \(\d+ lines, \d+ bytes\)/g, "$1") : text)
    .replace("the destination relative to the resolved ledger's directory (--to is resolved from the current working directory)", "the destination relative to the ledger's directory")
    // Q2′ (2026-12-18): a text-mode write names the content warnings it leaves; the base printed W206 only.
    .replace(/^warning: W(?!206)\d{3} L\d+: [^\n]*\n/gmu, "")
    // #385: compact's usage names the --closed-records mode on a second line.
    .replace(/\n {16}or: issuemd compact FILE --closed-records [^\n]*/u, "")
    .replace(/Close it first: issuemd close [^\n]+ --status S(?=; nothing written)/g, "Choose the appropriate closed status and preview closing it (see issuemd close --help)")
    // #337: the refusal names a real status instead of the literal `--status S`.
    .replace("to close it with supplied criteria pass --status S explicitly (e.g. --status 已修); ", "to close it with supplied criteria: <CLOSE-STATUS>; ")
    .replace("to close it with supplied criteria, pass a closed status explicitly (for example --status 已修) together with --criteria TEXT; ", "to close it with supplied criteria: <CLOSE-STATUS>; ")
    .replace(/\. Write one criterion per line with issuemd criteria FILE [\da-z]+ --criteria-file -/g, "")
    // The --move-progress hint names the real id.
    .replace(/use 'issuemd rename (.+?) \d+[a-z]? <title>', then preserve the progress note with 'issuemd body (.+?) \d+[a-z]? --append/g,
      "use 'issuemd rename $1 ID <title>', then preserve the progress note with 'issuemd body $2 ID --append")
    .replace(/(?:\. Write (?:criteria as a Markdown list such as '- item'|the criteria) in a file, then preview with issuemd criteria .*? --criteria-file PATH --dry-run \(use a Markdown list such as '- item' for multiple criteria\)|\. Preview adding them with issuemd criteria .*? --criteria 'TEXT' --dry-run \(several items: --criteria-file PATH with a Markdown list such as '- item'(?:; FILE is the ledger path)?\))/g, "")
    .replace(/issuemd criteria: #(\d+) is closed; preview correcting its table cell with issuemd close .*? --criteria-file PATH --dry-run \(use a one-line file: close stores one table cell\)/g,
      "issuemd criteria: #$1 is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell")
    .replace(/issuemd narrow: #(\d+) is closed; preview correcting its table cell with issuemd close .*? --criteria-file PATH --dry-run \(use a one-line file: close stores one table cell\)/g,
      "issuemd narrow: #$1 is closed; use 'issuemd close FILE ID --criteria TEXT' to correct its table cell")
    .replace(/To keep them, include the original \*\*(.*?)\*\* block in the new body \(issuemd show .*? --body-only prints it\), or preview editing only the criteria with issuemd criteria .*? --criteria-file PATH --dry-run \(use a Markdown list such as '- item' for multiple criteria\); to delete them on purpose, pass --drop-criteria/g,
      "To keep them, include the original **$1** block in the new body (issuemd show FILE ID --body-only prints it), or edit only the criteria with 'issuemd criteria FILE ID --criteria TEXT'; to delete them on purpose, pass --drop-criteria")
    .replace(/To edit its criteria without closing, preview with issuemd criteria .*? --criteria-file PATH --dry-run \(use a Markdown list such as '- item' for multiple criteria\)\./g,
      "To edit its criteria without closing, use 'issuemd criteria FILE ID --criteria TEXT'.")
    .replace(/L(\d+): \*\*关闭时判据\*\* differs from .*?; Read both with issuemd show (.*?) (\d+[a-z]?) --body-only\. Keep the history\..*?(?=; nothing written)/g,
      (_match, line: string, file: string, id: string) => `L${line}: **关闭时判据** differs from **验收判据**; closing from the body would use 验收判据 — update 验收判据 (issuemd criteria ${file} ${id} --criteria-file F), preview dropping the old line (issuemd body ${file} ${id} --drop-block 关闭时判据 --dry-run), or close with reviewed --criteria TEXT`)
    .replace(/^(  to only record a review: )(?:printf .* \| issuemd body .* --append --body-file -|issuemd narrow .* --dry-run)$/gm, "$1<REVIEW-PREVIEW>")
    .replace(/^(usage: issuemd prune .*--if-unchanged) S-I(?=\))/gm, "$1 SNAPSHOT")
    .replace(/^(usage: issuemd expunge .*--if-unchanged) S-I\) \[--json\] \(records PATH relative to the resolved ledger\)/gm, "$1 S) [--json] (records ledger-relative PATH)");
  // The evidence receipt gains a projection of retained source labels. The
  // focused selection tests pin it; the frozen executor still checks every
  // preceding field and the actual file effects.
  const withoutRetained = (items: unknown[]) => items.map((item) => {
    if (!item || typeof item !== "object" || !("retainedLabels" in item)) return item;
    const { retainedLabels, ...legacy } = item;
    expect(Array.isArray(retainedLabels)).toBe(true);
    return legacy;
  });
  const view = ({ conflict, pointers, ...body }: Record<string, unknown>): Record<string, unknown> => {
    if (conflict !== undefined) expect(conflict).toMatchObject({ kind: "duplicate-label", label: expect.any(String) });
    if (pointers !== undefined) expect(Array.isArray(pointers)).toBe(true);
    // The base only reported an alternate snapshot on this v2 path if it read inputs.
    if (closeDateSuffix && typeof body.ifUnchanged === "string" && body.ifUnchanged.slice(33, 49) === "e3b0c44298fc1c14" &&
        closeToken(body.ifUnchanged) !== body.ifUnchanged && typeof body.nextCommand === "string" && body.nextCommand.includes(" --if-plan ")) delete body.ifUnchanged;
    const { pointers: nestedPointers, ...extra } = (body.extra ?? {}) as Record<string, unknown>;
    if (nestedPointers !== undefined) expect(Array.isArray(nestedPointers)).toBe(true);
    return {
      ...body,
      ...(Array.isArray(body.items) ? { items: withoutRetained(body.items) } : {}),
      ...(Array.isArray(extra.items) ? { extra: { ...extra, items: withoutRetained(extra.items) } } : {}),
      ...(typeof body.receipt === "string" ? { receipt: normalizePreviewReceipt(body.receipt, body.diff, body.noChanges) } : {}),
      ...(typeof body.ifUnchanged === "string" ? { ifUnchanged: closeToken(body.ifUnchanged) } : {}),
      ...(typeof body.nextCommand === "string" ? { nextCommand: closeToken(body.nextCommand) } : {}),
      ...(typeof body.report === "string" ? { report: message(body.report) } : {}),
      ...(typeof body.error === "string" ? { error: message(body.error) } : {}),
      ...(Array.isArray(body.warnings) ? { warnings: body.warnings
        // An explicit wipe is reported once as W276 (#257).
        .filter((warning) => !criteriaWipe || warning.code !== "W280" || warning.label !== "验收判据" || warning.change !== "emptied")
        .map((warning) => ["W250", "W261"].includes(warning.code) ? { ...warning, message: message(warning.message) } : warning) } : {}),
    };
  };
  const stdout = result.stdout.startsWith("{") && result.stdout.endsWith("\n")
    ? message(JSON.stringify(view(JSON.parse(result.stdout)))) + "\n" : message(result.stdout);
  const { meta, ...rest } = result;
  const comparableMeta = meta && view(meta as Record<string, unknown>);
  return { ...rest, stdout: closeToken(stdout), stderr: closeToken(message(result.stderr)), ...(comparableMeta && Object.keys(comparableMeta).length ? { meta: comparableMeta } : {}) };
}

/** Replace what differs between two temp copies: the directory and the ledger identity digest. */
function normalize(value: unknown, dir: string, path: string, maskTokenInputs = false, maskArchiveOperation = false, criteriaWipe = false): unknown {
  const digest = ledgerIdentityDigest(path);
  // Task 10b: a close plan token binds the ledger's identity (its real path), so it differs per copy.
  // The real directory first: on macOS a temp directory's real path adds a
  // /private prefix, which an opened path names and the pinned sessions must not.
  const real = realpathSync(dir);
  if (value && typeof value === "object" && "stdout" in value && "stderr" in value) value = reviewedPresentation(value as CliResult, criteriaWipe);
  const text = legacyLedgerArgument(JSON.stringify(value ?? null), path);
  let out = (real === dir ? text : text.split(real).join("$DIR")).split(dir).join("$DIR").split(digest).join("<ID>")
    .replace(/v[12]:(?:\d{4}-\d{2}-\d{2}:)?[0-9a-f]{64}/g, "<PLAN>")
    // Task 10d: a compact v3 intent's checksum binds the ledger's identity too.
    .replace(/(?:v3|e1):\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}/g, "<PLAN3>")
    // Round 11 §1: CLI prose is English in a Chinese ledger too.
    .replaceAll("not evidence; put the archived rounds back", "not evidence; 这是外移指针，用 `--from-archive`: put the archived rounds back")
    .replaceAll("; body title: ", "；正文标题: ");
  // Round 11 §6 (D2): a non-fixed close's reason no longer reports an override of the body's criteria.
  if (/\bclosed? as 延后/u.test(out)) out = out.replace(/#\d+ closing criteria override: .*?\\n/gu, "");
  // #326: `sync --expunged` now binds the archive it read (§3), so its inputs
  // segment is a witness digest the round-73 build never had, and the preview
  // JSON gains an `inputs` field. Mask that one segment and drop the additive
  // field for these cases only; every other byte still compares to the base.
  if (maskTokenInputs) out = out
    .replace(/([0-9a-f]{16}-<ID>)(?:[0-9a-f]{16})([0-9a-f]{16})/g, "$1<INPUTS>$2")
    .replace(/,\\?"inputs\\?":\\?"[0-9a-f]{16}\\?"/g, "");
  // Selection and pointer layout are versioned in the reviewed operation.
  // Keep comparing the snapshot, identity, inputs and every file effect.
  if (maskArchiveOperation) out = out.replace(/([0-9a-f]{16}-<ID>(?:<INPUTS>|[0-9a-f]{16}))[0-9a-f]{16}/g, "$1<OP>");
  return JSON.parse(out);
}

const tokenOf = (stderr: string) => /add (?:--confirm )?--if-unchanged (\S+)\)/.exec(stderr)?.[1] ??
  /^exact same-day alternative: --if-unchanged (\S+)$/m.exec(stderr)?.[1];

/** Frozen round 73 did not print the intent transport. Compare the still-supported exact gate and all effects. */
function comparableEvidencePreview(result: CliResult, args: string[]): CliResult {
  if (args[0] !== "body" || !args.includes("--to-archive")) return result;
  if (result.code === 2 && result.stderr.includes("--if-plan expects the e1, v3 or v2 token")) {
    const legacy = (text: string) => text.replace("--if-plan expects the e1, v3 or v2 token from the preview", "--to-archive is its own mode; do not combine it with --if-plan");
    return { ...result, stdout: legacy(result.stdout), stderr: legacy(result.stderr) };
  }
  if (!args.includes("--dry-run") || result.code !== 0) return result;
  const view = <T extends { plan?: string; ifUnchanged?: string; report?: string; nextCommand?: string }>(object: T) => {
    const { plan, ...rest } = object;
    if (!plan) return object;
    expect(plan).toMatch(/^e1:/);
    expect(rest.ifUnchanged).toMatch(/^[a-f0-9]{16}-[a-f0-9]{48}$/);
    if (rest.report) rest.report = rest.report.replace(`plan: ${plan}\n`, "").replace(`exact same-day alternative: --if-unchanged ${rest.ifUnchanged}\n`, "");
    if (rest.nextCommand) rest.nextCommand = rest.nextCommand.replace(`--if-plan ${plan}`, `--if-unchanged ${rest.ifUnchanged}`);
    return rest;
  };
  if (args.includes("--json")) return { ...result, stdout: JSON.stringify(view(JSON.parse(result.stdout))) + "\n" };
  const exact = tokenOf(result.stderr), plan = result.meta?.plan;
  if (!plan || !exact) return result;
  return { ...result, stderr: result.stderr.replace(`plan: ${plan}\n`, "").replace(`exact same-day alternative: --if-unchanged ${exact}\n`, "")
    .replace(`(apply exactly this preview: add --if-plan ${plan})`, "(apply this reviewed operation: add --if-unchanged " + exact + ")")
    .replace(`--if-plan ${plan}`, `--if-unchanged ${exact}`), meta: view(result.meta!) };
}

function comparableBodyPreview(result: CliResult, args: string[]): CliResult {
  if (result.code !== 0 || args[0] !== "body" || !args.includes("--body-file") || !args.includes("--dry-run")) return result;
  const json = args.includes("--json") ? JSON.parse(result.stdout) : undefined;
  const token: string | undefined = json?.ifUnchanged ?? tokenOf(result.stderr);
  if (!token || result.stdout.startsWith("(no changes)") || json?.noChanges) return result;
  const revision = args.includes("--append") && !args.includes("--before") ? "r[12]" : "r1";
  expect(token).toMatch(new RegExp(`^[a-f0-9]{16}-[a-f0-9]{48}-${revision}-2026-12-08-[a-f0-9]{64}$`));
  const legacy = token.slice(0, 65);
  const dropLocation = (text: string) => text.replace(/^append in #\d+[a-z]? [^\n]+\n/m, "");
  if (args.includes("--append")) expect(json?.report ?? result.meta?.report).toMatch(/^append in #\d+[a-z]? /);
  if (json) {
    json.ifUnchanged = legacy;
    json.nextCommand = json.nextCommand.replace(token, legacy);
    if (json.report) json.report = dropLocation(json.report) || undefined;
    return { ...result, stdout: JSON.stringify(json) + "\n" };
  }
  const meta = result.meta && { ...result.meta, ifUnchanged: legacy, nextCommand: result.meta.nextCommand?.replace(token, legacy), report: result.meta.report ? dropLocation(result.meta.report) || undefined : undefined };
  return { ...result, stderr: dropLocation(result.stderr).replaceAll(token, legacy), meta };
}

/** The archive file next to a ledger, or null. */
const archiveText = (path: string) => {
  const archive = path.replace(/\.md$/, ".archive.md");
  return existsSync(archive) ? readFileSync(archive, "utf8") : null;
};

/**
 * Run the same session (preview, preview --json, token apply, plain apply
 * --json) against both builds. `tokenJson` adds a token apply with --json on
 * a third copy (the applied `extra.archive` envelope).
 */
async function sameAsBase(fixtureName: string, argv: (path: string) => string[], setup?: (run: Run, path: string) => Promise<void>, tokenJson = false, applyFlags: string[] = []) {
  const base = await loadBase();
  const session = async (runner: Run, reviewedBody = false) => {
    const a = fresh(fixtureName);
    const b = fresh(fixtureName);
    // The third copy exists only for the token apply with --json.
    const c = tokenJson ? fresh(fixtureName) : undefined;
    // The setup always runs with the base build, so both sessions start from the same files.
    if (setup) for (const copy of [a, b, c]) if (copy) await setup(base, copy.path);
    const out: unknown[] = [];
    // Some builders write input fixtures beside the ledger. Never call one
    // with a dummy filename relative to the checkout just to inspect flags.
    const previewArgs = argv(a.path);
    const expunged = ["--expunged", "--to-archive", "--criteria-to-archive", "--notes-to-archive"].some((flag) => previewArgs.includes(flag));
    const select = (previewArgs[0] === "body" || previewArgs[0] === "section") && previewArgs.includes("--to-archive");
    const criteriaWipe = previewArgs[0] === "body" && previewArgs.includes("--drop-criteria");
    const dry = await runner([...previewArgs, "--dry-run"]);
    const dryJson = await runner([...argv(a.path), "--dry-run", "--json"]);
    out.push(normalize(reviewedBody ? comparableBodyPreview(dry, [...previewArgs, "--dry-run"]) : dry, a.dir, a.path, expunged, select, criteriaWipe));
    out.push(normalize(reviewedBody ? comparableBodyPreview(dryJson, [...previewArgs, "--dry-run", "--json"]) : dryJson, a.dir, a.path, expunged, select, criteriaWipe));
    const token = tokenOf(dry.stderr);
    if (token) {
      out.push(normalize(await runner([...argv(a.path), "--if-unchanged", token, ...applyFlags]), a.dir, a.path, expunged, select, criteriaWipe));
      out.push(readFileSync(a.path, "utf8"), archiveText(a.path));
    }
    if (c) {
      const again = tokenOf((await runner([...argv(c.path), "--dry-run"])).stderr);
      expect(again).toBeDefined();
      out.push(normalize(await runner([...argv(c.path), "--if-unchanged", again!, "--json", ...applyFlags]), c.dir, c.path, expunged, select, criteriaWipe));
      out.push(readFileSync(c.path, "utf8"), archiveText(c.path));
    }
    const beforeDirect = readFileSync(b.path);
    const direct = [...argv(b.path), "--json", ...applyFlags];
    let effect = await runner(direct);
    if (reviewedBody && effect.code === 2 && /^(?:issuemd criteria|issuemd narrow): removing or replacing existing criteria needs --dry-run/m.test(effect.stderr)) {
      expect(readFileSync(b.path)).toEqual(beforeDirect);
      const again = tokenOf((await runner([...argv(b.path), "--dry-run"])).stderr);
      expect(again).toBeDefined();
      effect = await runner([...direct, "--if-unchanged", again!]);
    }
    out.push(normalize(effect, b.dir, b.path, expunged, select, criteriaWipe));
    out.push(readFileSync(b.path, "utf8"), archiveText(b.path));
    out.push(normalize(await runner([...argv(b.path), ...applyFlags]), b.dir, b.path, expunged, select, criteriaWipe));
    return out;
  };
  const expected = await session(async (args) => {
    const result = await base(args);
    if (!archiveWrites && args.includes("--criteria-to-archive") && result.code === 2) {
      // The historical unsupported message conflates copying a criteria
      // record with choosing where close stores a body. Keep the refusal
      // and all file comparisons; the obsolete body flag advice is gone.
      const removeBodyAdvice = (text: string) => text.replace("not supported on this platform; use --keep-body or --drop-body", "not supported on this platform");
      return { ...result, stderr: removeBodyAdvice(result.stderr), stdout: removeBodyAdvice(result.stdout) };
    }
    if (result.code !== 0 || !args.includes("--dry-run") || !["prune", "rename", "close"].includes(args[0]!)) return result;
    // #253: adjust only the old preview's action reports; applies, candidate
    // bytes, warnings, and the remaining preview output still compare exactly.
    const intent = (text: string) => {
      switch (args[0]) {
        case "prune": return text.replace(/^pruned (#[\da-z]+ archive at L\d+-L\d+)$/gm, "would prune $1")
          .replace(/^moved (#[\da-z]+ kept body \(L\d+-L\d+, \d+ lines\) to .+)$/gm, "would move $1");
        case "rename": return text.replace(/^updated (#[\da-z]+ (?:table summary|body title|kept-body title): )/gm, "would update $1")
          .replace(/^W205: the new title contains a pipe; it was escaped in the table cell$/gm, "W205: the new title contains a pipe; it would be escaped in the table cell");
        default: return text.replace(/^updated (#[\da-z]+ criteria: )/gm, "would update $1")
          .replace(/^removed (the stale criteria items record at L\d+; item boundaries) are now unknown$/gm, "would remove $1 would be unknown");
      }
    };
    const view = <T extends { report?: string }>(meta: T): T => meta.report === undefined ? meta : { ...meta, report: intent(meta.report) };
    return { ...result, stderr: intent(result.stderr), ...(result.meta ? { meta: view(result.meta) } : {}),
      ...(args.includes("--json") ? { stdout: JSON.stringify(view(JSON.parse(result.stdout))) + "\n" } : {}) };
  });
  // #326 adds a preview report, not a new write effect or a different gate.
  // Assert that addition and compare every remaining byte to the old engine.
  const candidate: Run = async (args) => {
    const result = await run(args);
    if (args[0] === "body" && args.includes("--to-archive")) return comparableEvidencePreview(result, args);
    if (args[0] === "sync" && args.includes("--archive-lost") && result.code === 2 && result.stderr.includes("a matching companion may still be available")) {
      // Frozen replay keeps the refusal and persistence assertions, not the obsolete header-edit recipe.
      expect(result.stderr).toContain("issuemd archive");
      const oldAdvice = (text: string) => text.replace(/a matching companion may still be available; 'x\.old\.archive\.md'.*?(?= \(see 'issuemd check' W278\))/u,
        "'x.old.archive.md' beside the ledger holds every frame it points to, so nothing is lost: copy 'x.old.archive.md' to 'x.archive.md' and edit its first two lines to `# x.md 归档` and `<!-- issuemd:archive-file:v1 ledger=x.md -->`");
      return { ...result, stdout: oldAdvice(result.stdout), stderr: oldAdvice(result.stderr) };
    }
    // Heading model (2026-12-19): a kept body wrapped in a comment is a
    // structural heading whose frame is refused for that reason; the base
    // build did not see the heading at all. Same refusal, same exit.
    if (args[0] === "close" && result.stderr.includes("refusing to write v3 archive")) {
      const base = (text: string) => text.replace(/(refusing to write v3 archive for #(\w+): )archive heading is hidden by (?:a code fence|raw HTML|an HTML comment)/gu,
        "$1expected one visible archive for #$2; found 0");
      return { ...result, stdout: base(result.stdout), stderr: base(result.stderr) };
    }
    if (args[0] !== "sync" || !args.includes("--expunged") || !args.includes("--dry-run")) return result;
    const jsonOutput = args.includes("--json") ? JSON.parse(result.stdout) : undefined;
    const retirement = result.meta?.extra?.retirement ?? jsonOutput?.retirement;
    if (!retirement) return result;
    expect(retirement).toEqual({ ids: [5], missing: [5], registeredRemoved: [], before: "", after: "5" });
    const report = "retire 1 id(s): 5\nsources: W282 5; cited ids within the allocation range (none)\nexpunged marker: (none) → 5\n";
    if (args.includes("--json")) {
      const { retirement: shown, ...json } = JSON.parse(result.stdout);
      expect(shown).toEqual(retirement);
      expect(json.report.startsWith(report)).toBe(true);
      return { ...result, stdout: JSON.stringify({ ...json, report: json.report.slice(report.length) }) + "\n" };
    }
    const { report: printed, extra, ...meta } = result.meta!;
    expect(printed).toBe(report);
    expect(Object.keys(extra!)).toEqual(["retirement"]);
    return { ...result, stderr: result.stderr.replace(report, ""), meta };
  };
  const actual = await session(candidate, true);
  expect(actual).toEqual(expected);
}

const CASES: [string, (path: string) => string[]][] = [
  ["status single", (path) => ["status", path, "2", "观察"]],
  ["status batch with one already at the value", (path) => ["status", path, "2", "4", "观察"]],
  ["status batch with a refused id", (path) => ["status", path, "2", "1", "观察"]],
  ["status batch with a missing id", (path) => ["status", path, "2", "99", "观察"]],
  ["status closed-category refusal", (path) => ["status", path, "2", "已修"]],
  ["status same value", (path) => ["status", path, "2", "未决"]],
  ["priority single", (path) => ["priority", path, "3", "P1"]],
  ["priority batch clearing", (path) => ["priority", path, "2", "4", ""]],
  ["priority batch with one already at the value", (path) => ["priority", path, "2", "3", "P2"]],
  ["rename", (path) => ["rename", path, "2", "侧栏宽度可调"]],
  ["rename with a pipe", (path) => ["rename", path, "2", "侧栏 | 宽度"]],
  ["rename to the same title", (path) => ["rename", path, "3", "导出 CSV 丢空行"]],
  ["rename onto an open twin", (path) => ["rename", path, "2", "导出 CSV 丢空行"]],
  ["rename a closed row", (path) => ["rename", path, "1", "登录页不再闪烁"]],
  ["rename a missing id", (path) => ["rename", path, "99", "无"]],
  // Task 8: new, split, limits, criteria, narrow.
  ["new (stdout is the id)", (path) => ["new", path, "--title", "新问题"]],
  ["new with a body file and an --id jump", (path) => ["new", path, "--title", "新问题 | 管道", "--id", "25", "--body-file", beside(path, "body.md", "**现象**：x\n**验收判据**：y\n")]],
  ["new with an over-limit body", (path) => ["new", path, "--title", "大正文", "--body-file", beside(path, "big.md", "**现象**：" + "长".repeat(8000) + "\n**验收判据**：y\n")]],
  ["new onto an open twin", (path) => ["new", path, "--title", "导出 CSV 丢空行"]],
  ["new with a reused --id", (path) => ["new", path, "--title", "旧号", "--id", "1"]],
  ["split a closed range", (path) => ["split", path, "9"]],
  ["split an id with its own row", (path) => ["split", path, "2"]],
  ["limits set", (path) => ["limits", path, "--body-bytes", "4000", "--body-lines", "80"]],
  ["limits clear", (path) => ["limits", path, "--clear"]],
  ["criteria", (path) => ["criteria", path, "2", "--criteria", "重启后保持；拖拽流畅"]],
  ["criteria dropping items", (path) => ["criteria", path, "3", "--criteria-file", beside(path, "c.md", "1. 一\n2. 二\n")]],
  // 2026-12-18: `criteria` on a closed id and `close --criteria` without
  // --status changed on purpose (#188 overturned); tests/close/closed-criteria.test.ts.
  ["narrow with a note and a status", (path) => ["narrow", path, "2", "--criteria", "只看重启", "--note", "复核：范围收窄", "--status", "观察"]],
  ["narrow with an authored label", (path) => ["narrow", path, "4", "--criteria", "1000 行即可", "--note", "**复核记录**：缩小"]],
  // Task 9a: the ledger-only body verbs.
  ["body replace (W280 block removal)", (path) => ["body", path, "2", "--body-file", beside(path, "b.md", "**现象**：侧栏固定 240px。\n**验收判据**：重启后保持上次宽度。\n")]],
  ["body replace with the same body", (path) => ["body", path, "3", "--body-file", beside(path, "b.md", "**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n")]],
  ["body replace wiping the criteria (refusal)", (path) => ["body", path, "2", "--body-file", beside(path, "b.md", "**现象**：x\n")]],
  ["body replace with --drop-criteria and an explicit empty heading", (path) => ["body", path, "2", "--drop-criteria", "--body-file", beside(path, "b.md", "**现象**：x\n\n**验收判据**\n")]],
  ["body append (dated label under the criteria)", (path) => ["body", path, "2", "--append", "--body-file", beside(path, "a.md", "复测通过\n")]],
  ["body append with its own label", (path) => ["body", path, "4", "--append", "--body-file", beside(path, "a.md", "**复核记录（2026-12-01）**：帧率 58\n")]],
  ["body append --before", (path) => ["body", path, "3", "--append", "--before", "根因", "--body-file", beside(path, "a.md", "**复现**：三行空行\n")]],
  ["body append a duplicate label (refusal)", (path) => ["body", path, "3", "--append", "--body-file", beside(path, "a.md", "**现象**：again\n")]],
  ["body empty body file", (path) => ["body", path, "2", "--body-file", beside(path, "e.md", "\n")]],
  ["body on a closed id", (path) => ["body", path, "1", "--body-file", beside(path, "b.md", "x\n")]],
  ["body --move-evidence", (path) => ["body", path, "2", "--move-evidence", "根因"]],
  ["body --move-evidence of a missing label", (path) => ["body", path, "2", "--move-evidence", "根原"]],
  ["body --relabel", (path) => ["body", path, "2", "--relabel", "根因", "--to", "原因"]],
  ["body --relabel to an existing label", (path) => ["body", path, "2", "--relabel", "根因", "--to", "期望"]],
  ["body --relabel with a bad --occurrence (after the guard)", (path) => ["body", path, "2", "--relabel", "根因", "--to", "原因", "--occurrence", "0"]],
  ["body --relabel with an empty --to (after the guard)", (path) => ["body", path, "2", "--relabel", "根因", "--to", " "]],
  ["body --drop-block", (path) => ["body", path, "3", "--drop-block", "期望"]],
  ["body --drop-block of a missing label", (path) => ["body", path, "3", "--drop-block", "期待"]],
  ["body --from-archive without pointers", (path) => ["body", path, "2", "--from-archive"]],
  ["body --from-archive with --keep (after the guard)", (path) => ["body", path, "2", "--from-archive", "--keep", "x"]],
  ["body --from-archive on a closed id", (path) => ["body", path, "1", "--from-archive"]],
  // Task 9b: --to-archive without anything to move, and its refusals.
  ["body --to-archive with no review round (no changes)", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive --all-open with no review round", (path) => ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"]],
  ["body --to-archive --keep-latest 0 (refusal)", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "0"]],
  ["body --to-archive on a closed id", (path) => ["body", path, "1", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive of a missing block", (path) => ["body", path, "2", "--to-archive", "--block", "复核记录"]],
  ["body --to-archive without a selection (after the guard)", (path) => ["body", path, "2", "--to-archive"]],
  ["body --to-archive --all-open with an id (after the guard)", (path) => ["body", path, "2", "--to-archive", "--all-open", "--keep-latest", "0"]],
  ["body --to-archive with --if-plan (its own mode)", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "0", "--if-plan", "v1:x"]],
  // Task 10a: reopen and section.
  ["reopen a closed id (skeleton body)", (path) => ["reopen", path, "1"]],
  ["reopen a closed id with --status", (path) => ["reopen", path, "1", "--status", "观察"]],
  ["reopen a closed id with no priority", (path) => ["reopen", path, "5"]],
  ["reopen a merged duplicate", (path) => ["reopen", path, "6"]],
  ["reopen an already-open id (no changes)", (path) => ["reopen", path, "2"]],
  ["reopen an open id at its own status (no changes)", (path) => ["reopen", path, "4", "--status", "观察"]],
  ["reopen an open id to another open status", (path) => ["reopen", path, "2", "--status", "观察"]],
  ["reopen a missing id", (path) => ["reopen", path, "99"]],
  ["reopen an id inside a closed range", (path) => ["reopen", path, "9"]],
  ["reopen with a closed --status", (path) => ["reopen", path, "1", "--status", "已修"]],
  ["reopen --skeleton without a pointer", (path) => ["reopen", path, "1", "--skeleton"]],
  ["section --drop of a 附录 subsection", (path) => ["section", path, "### 2026-11-20 复核记录", "--drop"]],
  ["section --drop of a missing title", (path) => ["section", path, "设计笔记", "--drop"]],
  ["section --drop of a core section", (path) => ["section", path, "索引", "--drop"]],
  ["section --drop with a bad --occurrence (after the open)", (path) => ["section", path, "### 2026-11-20 复核记录", "--drop", "--occurrence", "0"]],
  ["section with two modes", (path) => ["section", path, "### 2026-11-20 复核记录", "--drop", "--to-archive"]],
  ["section --from-archive without pointers (no changes)", (path) => ["section", path, "### 2026-11-20 复核记录", "--from-archive"]],
  ["section --from-archive of a missing title", (path) => ["section", path, "设计笔记", "--from-archive"]],
  ["section --to-archive with a bad --occurrence", (path) => ["section", path, "### 2026-11-20 复核记录", "--to-archive", "--occurrence", "0"]],
  ["section --to-archive of a missing title", (path) => ["section", path, "设计笔记", "--to-archive"]],
  // Task 10b: close (single, closed row, batch) without archive frames.
  ["close --drop-body", (path) => ["close", path, "2", "--drop-body"]],
  ["close --keep-body (W250)", (path) => ["close", path, "2", "--keep-body"]],
  ["close --no-criteria --drop-body", (path) => ["close", path, "3", "--no-criteria", "--drop-body"]],
  ["close with an escaped pipe in --criteria", (path) => ["close", path, "2", "--status", "已修", "--criteria", "宽度 | 记忆", "--drop-body"]],
  ["close --keep-body with a pipe in --criteria", (path) => ["close", path, "4", "--status", "延后", "--criteria", "a \\| b", "--keep-body"]],
  ["close with an open --status (refusal)", (path) => ["close", path, "2", "--status", "未决", "--drop-body"]],
  ["close a missing id", (path) => ["close", path, "99"]],
  ["close an id inside a closed range", (path) => ["close", path, "9"]],
  ["close an open id with --note and no --status", (path) => ["close", path, "2", "--note", "复核"]],
  ["close --keep-body --note (no frames)", (path) => ["close", path, "2", "--status", "已修", "--keep-body", "--note", "复核：通过"]],
  ["close --drop-body --note-file", (path) => ["close", path, "3", "--status", "已修", "--drop-body", "--note-file", beside(path, "n.md", "第一行\n第二行\n")]],
  ["close a multi-line --criteria-file (refusal after the open)", (path) => ["close", path, "2", "--status", "已修", "--criteria-file", beside(path, "c.md", "一\n二\n")]],
  ["close a closed id at its state (no changes)", (path) => ["close", path, "1"]],
  ["close a closed id with another --status", (path) => ["close", path, "1", "--status", "延后"]],
  ["close a closed id with --keep-body", (path) => ["close", path, "1", "--keep-body"]],
  ["close a closed id with new --criteria", (path) => ["close", path, "1", "--criteria", "新判据 | 管道"]],
  ["close a closed id with its own --criteria (no changes)", (path) => ["close", path, "1", "--criteria", "`a1b2c3d`：连续 3 轮 12/12"]],
  ["close a closed id with --criteria and --status", (path) => ["close", path, "1", "--criteria", "x", "--status", "已修"]],
  ["close a closed id with --note", (path) => ["close", path, "1", "--note", "复核：仍然通过"]],
  ["close a closed id with --note and criteria flags", (path) => ["close", path, "1", "--note", "x", "--no-criteria"]],
  ["close a closed id with --note and another --status", (path) => ["close", path, "1", "--note", "x", "--status", "延后"]],
  ["close a closed id with --note --supersedes of a missing key", (path) => ["close", path, "1", "--note", "x", "--supersedes", "1.1"]],
  ["close --replace-archived-criteria on an open id", (path) => ["close", path, "2", "--criteria", "x", "--replace-archived-criteria"]],
  ["close batch --no-criteria --drop-body", (path) => ["close", path, "2", "3", "--no-criteria", "--drop-body"]],
  ["close batch --keep-body (W250 per id)", (path) => ["close", path, "2", "3", "--keep-body"]],
  ["close batch with a closed and a missing id", (path) => ["close", path, "2", "1", "99", "--drop-body"]],
  ["close batch with --note and no --status", (path) => ["close", path, "2", "3", "--note", "x"]],
  ["close batch --drop-body --note --status", (path) => ["close", path, "2", "4", "--drop-body", "--note", "批量复核", "--status", "已修"]],
  ["close batch with a repeated id", (path) => ["close", path, "2", "2"]],
  ["close batch with --criteria", (path) => ["close", path, "2", "3", "--criteria", "x"]],
  ["close batch with an open --status", (path) => ["close", path, "2", "3", "--status", "观察"]],
  // Task 10b: --if-plan refusals (the stale token, the wrapped 2/3 → 4 with its lead line, and the unwrapped usage refusals).
  ["close --if-plan with a stale token", (path) => ["close", path, "2", "--status", "已修", "--drop-body", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan with an open --status (wrapped)", (path) => ["close", path, "2", "--status", "未决", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan of a missing id", (path) => ["close", path, "99", "--status", "已修", "--note", "x", "--if-plan", `v2:2026-12-01:${"0".repeat(64)}`]],
  ["close --if-plan on an open id without --status (not wrapped)", (path) => ["close", path, "2", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan with a multi-line --criteria-file (not wrapped)", (path) => ["close", path, "2", "--status", "已修", "--note", "x", "--criteria-file", beside(path, "c.md", "一\n二\n"), "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan on a closed id's note with a stale token", (path) => ["close", path, "1", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan without a note", (path) => ["close", path, "2", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan with --dry-run", (path) => ["close", path, "2", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`, "--dry-run"]],
  ["close batch with --if-plan", (path) => ["close", path, "2", "3", "--if-plan", `v1:${"0".repeat(64)}`]],
];

/** Cases that need a ledger of their own. */
type Setup = (run: Run, path: string) => Promise<void>;
/** Move #2's review round to the archive, leaving an evidence pointer in its body (base build). */
const archivedEvidence: Setup = async (runner, path) => {
  const argv = ["body", path, "2", "--to-archive", "--block", "复核记录（2026-11-30）"];
  const dry = await runner([...argv, "--dry-run"]);
  const applied = await runner([...argv, "--if-unchanged", tokenOf(dry.stderr)!]);
  if (applied.code !== 0) throw new Error(`setup failed: ${applied.stderr}`);
};
/** Apply a previewed command with its token (base build). */
const applied = async (runner: Run, argv: string[]) => {
  const dry = await runner([...argv, "--dry-run"]);
  const token = tokenOf(dry.stderr);
  const result = await runner([...argv, ...(token ? ["--if-unchanged", token] : [])]);
  if (result.code !== 0) throw new Error(`setup failed: ${dry.stderr}${result.stderr}`);
};
/** Close an id (a default close backs a prose body up to the archive file); `gone` then deletes the archive. */
const closed = (id: string, flag?: string, gone = false): Setup => async (runner, path) => {
  await applied(runner, ["close", path, id, "--status", "已修", ...(flag ? [flag] : [])]);
  if (gone) rmSync(path.replace(/\.md$/, ".archive.md"));
};
/** Record a close note on a closed id (base build). */
const noted = (id: string, text: string, flags: string[] = []): Setup => async (runner, path) => {
  const result = await runner(["close", path, id, "--note", text, ...flags]);
  if (result.code !== 0) throw new Error(`setup failed: ${result.stderr}`);
};
const renamed = (id: string, title: string): Setup => async (runner, path) => applied(runner, ["rename", path, id, title]);
/** Move the custom H2 out to the archive file (base build). */
const sectionMoved: Setup = async (runner, path) => applied(runner, ["section", path, "设计笔记", "--to-archive"]);
type ComparisonCase = [label: string, fixture: string, argv: (path: string) => string[], setup?: Setup, tokenJson?: boolean, companionPolicy?: boolean];
const OWN_CASES: ComparisonCase[] = [
  ["split a shared open row (W212, missing body)", "shared-row.md", (path) => ["split", path, "21"]],
  // Task 9b: --to-archive publishes frames (preview summary, created note, extra.archive).
  ["body --to-archive --block", "review-round.md", (path) => ["body", path, "2", "--to-archive", "--block", "复核记录（2026-11-30）"], undefined, true],
  ["body --to-archive --keep-latest 1", "two-rounds.md", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"], undefined, true],
  ["body --to-archive --all-open --keep-latest 1", "two-rounds.md", (path) => ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"], undefined, true],
  ["body --to-archive --keep-latest 1 keeps the only round", "review-round.md", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive into an existing archive", "review-round.md", (path) => ["body", path, "4", "--to-archive", "--block", "复核记录（2026-12-01）"], async (runner, path) => {
    await archivedEvidence(runner, path);
    const argv = ["body", path, "4", "--append", "--body-file", beside(path, "r.md", "**复核记录（2026-12-01）**：帧率 58\n")];
    const applied = await runner(argv);
    if (applied.code !== 0) throw new Error(`setup failed: ${applied.stderr}`);
  }, true],
  ["body --from-archive restoring a pointer", "review-round.md", (path) => ["body", path, "2", "--from-archive"], archivedEvidence],
  ["body --relabel of a pointer block (refusal)", "review-round.md", (path) => ["body", path, "2", "--relabel", "外移记录", "--to", "x"], archivedEvidence],
  ["body --drop-block of a pointer block (refusal)", "review-round.md", (path) => ["body", path, "2", "--drop-block", "外移记录"], archivedEvidence],
  ["body --from-archive with the archive gone", "review-round.md", (path) => ["body", path, "2", "--from-archive"], async (runner, path) => {
    await archivedEvidence(runner, path);
    rmSync(path.replace(/\.md$/, ".archive.md"));
  }],
  // Task 10a: reopen restoring a body (from a frame, from 附录), refusing, and the skeleton fallback.
  ["reopen restoring a backed-up body", "canonical-clean.md", (path) => ["reopen", path, "2"], closed("2")],
  ["reopen restoring a kept body", "canonical-clean.md", (path) => ["reopen", path, "2"], closed("2", "--keep-body")],
  ["reopen onto an open twin", "canonical-clean.md", (path) => ["reopen", path, "6"], renamed("3", "重复的导出问题")],
  ["reopen onto an open twin with --allow-duplicate-title", "canonical-clean.md", (path) => ["reopen", path, "6", "--allow-duplicate-title"], renamed("3", "重复的导出问题")],
  ["reopen with the backed-up body gone", "canonical-clean.md", (path) => ["reopen", path, "2"], closed("2", undefined, true)],
  ["reopen --skeleton with the backed-up body gone", "canonical-clean.md", (path) => ["reopen", path, "2", "--skeleton"], closed("2", undefined, true)],
  ["reopen --skeleton with the backed-up body there", "canonical-clean.md", (path) => ["reopen", path, "2", "--skeleton"], closed("2")],
  // Task 10a: section --drop of a custom H2, and the archive moves.
  ["section --drop of a custom H2", "custom-h2.md", (path) => ["section", path, "设计笔记", "--drop"]],
  ["section --to-archive of a custom H2", "custom-h2.md", (path) => ["section", path, "设计笔记", "--to-archive"], undefined, true],
  ["section --to-archive of a 附录 subsection", "canonical-clean.md", (path) => ["section", path, "### 2026-11-20 复核记录", "--to-archive"], undefined, true],
  ["section --to-archive of a moved section (no changes)", "custom-h2.md", (path) => ["section", path, "设计笔记", "--to-archive"], sectionMoved],
  ["section --from-archive restoring the pointers", "custom-h2.md", (path) => ["section", path, "设计笔记", "--from-archive"], sectionMoved, true],
  ["section --from-archive with the archive gone", "custom-h2.md", (path) => ["section", path, "设计笔记", "--from-archive"], async (runner, path) => {
    await sectionMoved(runner, path);
    rmSync(path.replace(/\.md$/, ".archive.md"));
  }],
  // Task 10b: close with a body backup frame, notes on closed rows, and batches that back bodies up.
  ["close (body backup)", "canonical-clean.md", (path) => ["close", path, "2"], undefined, true],
  ["close --archive-patch (body backup)", "canonical-clean.md", (path) => ["close", path, "3", "--status", "已修", "--archive-patch"], undefined, true],
  ["close --no-criteria (body backup of the whole body)", "canonical-clean.md", (path) => ["close", path, "4", "--no-criteria"], undefined, true],
  ["close --status --criteria with a pipe (body backup)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "延后", "--criteria", "宽度 | 记忆"], undefined, true],
  ["close --note --status (body backup, plan line)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "已修", "--note", "复核：通过"], undefined, false, true],
  ["close a backed-up id again (resume, no changes)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "已修"], closed("2")],
  ["close a backed-up id with its frame gone (W278)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "已修"], closed("2", undefined, true)],
  ["close a backed-up id --criteria-from-body (resume)", "canonical-clean.md", (path) => ["close", path, "2", "--criteria-from-body"], closed("2")],
  ["close a closed id's second note", "canonical-clean.md", (path) => ["close", path, "1", "--note", "复核二"], noted("1", "复核一")],
  ["close a closed id's note again (duplicate, no changes)", "canonical-clean.md", (path) => ["close", path, "1", "--note", "复核一"], noted("1", "复核一")],
  ["close a closed id's note --supersedes", "canonical-clean.md", (path) => ["close", path, "1", "--note", "更正", "--supersedes", "1.1"], noted("1", "复核一")],
  ["close a closed id's note --supersedes again", "canonical-clean.md", (path) => ["close", path, "1", "--note", "再更正", "--supersedes", "1.1"], async (runner, path) => {
    await noted("1", "复核一")(runner, path);
    await noted("1", "更正", ["--supersedes", "1.1"])(runner, path);
  }],
  ["close a backed-up id's note (history in the archive)", "canonical-clean.md", (path) => ["close", path, "2", "--note", "关后复核"], closed("2")],
  ["close batch (body backups)", "canonical-clean.md", (path) => ["close", path, "2", "3"], undefined, true],
  ["close batch --archive-patch with a note (body backups)", "canonical-clean.md", (path) => ["close", path, "2", "4", "--status", "已修", "--note", "批量", "--archive-patch"], undefined, true],
  // Task 10b fix: a stale token meets a refusal planOpenClose returns after the token (the keep-body v3 proof);
  // the stale wording wins, as before. The preview (no token) shows the v3 refusal itself.
  ["close --keep-body --note with a stale token and a failing v3 proof", "appendix-comment.md", (path) => ["close", path, "2", "--keep-body", "--status", "已修", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --keep-body --note with a failing v3 proof", "appendix-comment.md", (path) => ["close", path, "2", "--keep-body", "--status", "已修", "--note", "x"]],
  ["close batch of three (body backups)", "canonical-clean.md", (path) => ["close", path, "2", "3", "4", "--status", "已修"], undefined, true],
  // Task 10c: close --criteria-to-archive and --notes-to-archive publish frames.
  ["close --criteria-to-archive", "canonical-clean.md", (path) => ["close", path, "1", "--criteria-to-archive", "--summary", "1 条判据"], undefined, true],
  ["close --criteria-to-archive --summary", "crlf-bom.md", (path) => ["close", path, "5", "--criteria-to-archive", "--summary", "产品裁决"], undefined, true],
  ["close --criteria-to-archive already moved (no changes)", "canonical-clean.md", (path) => ["close", path, "1", "--criteria-to-archive"],
    async (runner, path) => applied(runner, ["close", path, "1", "--criteria-to-archive"])],
  ["close --criteria-to-archive of an open id (refusal)", "canonical-clean.md", (path) => ["close", path, "2", "--criteria-to-archive"]],
  ["close --criteria-to-archive of a missing id (refusal)", "canonical-clean.md", (path) => ["close", path, "99", "--criteria-to-archive"]],
  ["close --criteria-to-archive with a too-long --summary (refusal)", "canonical-clean.md", (path) => ["close", path, "5", "--criteria-to-archive", "--summary", "这是一段比原来的判据单元格还要长得多的摘要文字"]],
  ["close --notes-to-archive", "canonical-clean.md", (path) => ["close", path, "1", "--notes-to-archive", "--keep-latest", "1"],
    async (runner, path) => { await noted("1", "复核一")(runner, path); await noted("1", "复核二")(runner, path); }, true],
  ["close --notes-to-archive with nothing to move (no changes)", "canonical-clean.md", (path) => ["close", path, "1", "--notes-to-archive", "--keep-latest", "5"], noted("1", "复核一")],
  ["close --notes-to-archive of a missing id (refusal)", "canonical-clean.md", (path) => ["close", path, "99", "--notes-to-archive", "--keep-latest", "1"]],
  ["close --notes-to-archive with a bad id (refusal after the guard)", "canonical-clean.md", (path) => ["close", path, "x1", "--notes-to-archive", "--keep-latest", "1"]],
];
for (const [label, name, argv, setup, writesFrames, companionPolicy] of OWN_CASES) {
  // Older builds cannot predict auto-inline storage; the Windows close
  // fixture pins the current policy directly (archive-unsupported.test.ts).
  test.skipIf(noBase || ((setup != null || writesFrames === true || companionPolicy === true) && !archiveWrites))(`${label} (${name}) matches the round-73 base build`, async () => {
    await sameAsBase(name, argv, setup, writesFrames ?? false);
  });
}

for (const name of FIXTURES) {
  for (const [label, argv] of CASES) {
    test.skipIf(noBase)(`${label} (${name}) matches the round-73 base build`, async () => {
      if (label !== "body empty body file") return sameAsBase(name, argv);
      const { path } = fresh(name);
      const before = readFileSync(path);
      const args = argv(path);
      const base = await loadBase();
      expect((await base(args)).code).toBe(0);
      for (const flags of [[], ["--dry-run"], ["--json"]]) {
        const result = await run([...args, ...flags]);
        expect(result.code).toBe(2);
        expect(result.stderr).toContain("--body-file is empty");
        expect(readFileSync(path)).toEqual(before);
      }
    });
  }
}

// Task 11: prune. Its apply is `--confirm --if-unchanged TOKEN`; the plain
// runs with --confirm alone hit the guard.
/** Apply a previewed `--confirm` command with its token (base build). */
const confirmed = (argv: (path: string) => string[]): Setup => async (runner, path) => {
  const dry = await runner([...argv(path), "--dry-run"]);
  const result = await runner([...argv(path), "--confirm", "--if-unchanged", tokenOf(dry.stderr)!]);
  if (result.code !== 0) throw new Error(`setup failed: ${dry.stderr}${result.stderr}`);
};
const keptBody = closed("2", "--keep-body");
const PRUNE_CASES: [string, (path: string) => string[], Setup?, boolean?][] = [
  ["prune a kept body", (path) => ["prune", path, "2"], keptBody],
  ["prune --to-archive of a kept body", (path) => ["prune", path, "2", "--to-archive"], keptBody, true],
  ["prune --to-archive again (no changes)", (path) => ["prune", path, "2", "--to-archive"], async (runner, path) => {
    await keptBody(runner, path);
    await confirmed((at) => ["prune", at, "2", "--to-archive"])(runner, path);
  }],
  ["prune of a body in the archive file (refusal)", (path) => ["prune", path, "2"], closed("2")],
  ["prune --to-archive of a body in the archive file (no changes)", (path) => ["prune", path, "2", "--to-archive"], closed("2")],
  ["prune --to-archive with the archive file gone (W278)", (path) => ["prune", path, "2", "--to-archive"], closed("2", undefined, true)],
  ["prune of an open id (refusal)", (path) => ["prune", path, "3"]],
  ["prune of a missing id (refusal)", (path) => ["prune", path, "99"]],
  ["prune of an id without a kept body (refusal)", (path) => ["prune", path, "1"]],
];
for (const [label, argv, setup, writesFrames] of PRUNE_CASES) {
  test.skipIf(noBase || (setup != null || writesFrames === true) && !archiveWrites)(`${label} matches the round-73 base build`, async () => {
    await sameAsBase("canonical-clean.md", argv, setup, writesFrames ?? false, ["--confirm"]);
  });
}
/** `argv` with its `option` value replaced, or the option appended when it has none. */
const withOption = (argv: readonly string[], option: string, value: string) => {
  const at = argv.indexOf(option);
  return at < 0 ? [...argv, option, value] : [...argv.slice(0, at + 1), value, ...argv.slice(at + 2)];
};

test.skipIf(noBase)("expunge --to an archive file is refused", async () => {
  const { path } = fresh("canonical-clean.md");
  const before = readFileSync(path);
  const refused = await run(["expunge", path, "1", "--to", join(dirname(path), "x.archive.md"), "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("it is an archive file (*.archive.md), which holds issuemd frames");
  expect(readFileSync(path)).toEqual(before);
});

test.skipIf(noBase)("prune's guard refusals match the round-73 base build", async () => {
  const base = await loadBase();
  const session = async (runner: Run) => {
    const { path } = fresh("canonical-clean.md");
    return Promise.all([
      runner(["prune", path, "2"]), runner(["prune", path, "2", "--dry-run", "--confirm"]), runner(["prune", path, "2", "--confirm"]),
      runner(["prune", path, "2", "--dry-run", "--if-unchanged", "0123456789abcdef"]), runner(["prune", path]), runner(["prune", path, "2", "--json"]),
    ]);
  };
  expect((await session(run)).map((result) => reviewedPresentation(result))).toEqual((await session(base)).map((result) => reviewedPresentation(result)));
  // #405 (2026-12-18): a missing ledger reads 'not found' on writes as on reads, no longer the base's raw lstat error.
  const missing = await run(["prune", join(root, "missing.md"), "2", "--dry-run"]);
  expect(missing.code).toBe(2);
  expect(missing.stderr).toBe(`issuemd: cannot open '${join(root, "missing.md")}': not found\n`);
});

// Task 11: every sync mode. Setups edit the ledger directly (or run the base
// build); `--criteria-items` applies with `--confirm --if-unchanged TOKEN`.
/** Replace text in the ledger before the session. */
const edited = (...pairs: [string, string][]): Setup => async (_runner, path) => {
  let text = readFileSync(path, "utf8");
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`setup failed: '${from}' not in the ledger`);
    text = text.replace(from, to);
  }
  writeFileSync(path, text);
};
const then = (...steps: Setup[]): Setup => async (runner, path) => { for (const step of steps) await step(runner, path); };
const driftedTitle = edited(["| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度可调，已落地 |"]);
const legacyCell = (cell: string): Setup => async (runner, path) => applied(runner, ["close", path, "2", "--status", "已修", "--criteria", cell, "--drop-body"]);
const recorded = then(legacyCell("1. 甲；2. 乙；3. 丙"), confirmed((at) => ["sync", at, "--criteria-items"]));
const SYNC_CASES: [string, (path: string) => string[], Setup?, string[]?, boolean?][] = [
  ["sync --guide (no changes)", (path) => ["sync", path, "--guide"]],
  ["sync --guide rewriting a block", (path) => ["sync", path, "--guide"], edited(["| 看开放项 | `issuemd list FILE` |\n", ""])],
  ["sync --guide without its section (refusal)", (path) => ["sync", path, "--guide"], edited(["## 状态口径\n", "## 状态\n"])],
  ["sync --guide with a W203 reference", (path) => ["sync", path, "--guide"], edited(["## 怎么用\n\n", "## 怎么用\n\n先读 `## 设计笔记`。\n\n"], ["| 看开放项 | `issuemd list FILE` |\n", ""])],
  ["sync --fix-tables (no changes)", (path) => ["sync", path, "--fix-tables"]],
  ["sync --fix-tables restoring a separator", (path) => ["sync", path, "--fix-tables"], edited(["| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", "| # | 状态 | P | 摘要 |\n"])],
  ["sync --titles (no changes)", (path) => ["sync", path, "--titles"]],
  ["sync --titles with drift (refusal)", (path) => ["sync", path, "--titles"], driftedTitle],
  ["sync --titles --prefer table with progress text (refusal)", (path) => ["sync", path, "--titles", "--prefer", "table"], driftedTitle],
  ["sync --titles --prefer table", (path) => ["sync", path, "--titles", "--prefer", "table"], edited(["| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度固定 |"])],
  ["sync --titles --prefer body --drop-progress", (path) => ["sync", path, "--titles", "--prefer", "body", "--drop-progress"], driftedTitle],
  ["sync --titles --prefer body --move-progress", (path) => ["sync", path, "--titles", "--prefer", "body", "--move-progress"], driftedTitle],
  ["sync --titles --move-progress with undrifted progress (notes)", (path) => ["sync", path, "--titles", "--prefer", "body", "--move-progress"],
    edited(["| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度不可调，已落地 |"], ["### Issue 2: 侧栏宽度不可调", "### Issue 2: 侧栏宽度不可调，已落地"])],
  ["sync --criteria-labels (no changes)", (path) => ["sync", path, "--criteria-labels"]],
  ["sync --criteria-labels of prose (skipped)", (path) => ["sync", path, "--criteria-labels"], edited(["**验收判据**：重启后保持上次宽度。", "**验收标准**：重启后保持上次宽度。"])],
  ["sync --criteria-labels --force", (path) => ["sync", path, "--criteria-labels", "--force"], edited(["**验收判据**：重启后保持上次宽度。", "**验收标准**：重启后保持上次宽度。"])],
  ["sync --criteria-labels of a list", (path) => ["sync", path, "--criteria-labels"], edited(["**验收判据**：重启后保持上次宽度。", "**验收标准**：\n\n1. 重启后保持上次宽度。\n2. 拖拽流畅。"])],
  ["sync --merge-nearby (no changes)", (path) => ["sync", path, "--merge-nearby"]],
  ["sync --merge-nearby folding a supplement", (path) => ["sync", path, "--merge-nearby"], edited(["**验收判据**：重启后保持上次宽度。", "**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n2. 乙。"])],
  ["sync --fix-hashes (no changes)", (path) => ["sync", path, "--fix-hashes"]],
  ["sync --fix-hashes wrapping and skipping", (path) => ["sync", path, "--fix-hashes"], edited(["**根因**：宽度写死在 CSS 变量。", "**根因**：宽度写死在 CSS 变量，见 a1b2c3d4e5f6。"], ["| `npm test` | 128/128 |", "| `npm test` | 128/128 deadbeef1234 |"])],
  ["sync --fix-hashes --require-complete (refusal)", (path) => ["sync", path, "--fix-hashes", "--require-complete"], edited(["**根因**：宽度写死在 CSS 变量。", "**根因**：宽度写死在 CSS 变量，见 a1b2c3d4e5f6。"], ["| `npm test` | 128/128 |", "| `npm test` | 128/128 deadbeef1234 |"])],
  ["sync --expunged (no changes)", (path) => ["sync", path, "--expunged"]],
  ["sync --expunged retiring a deleted row", (path) => ["sync", path, "--expunged"], edited(["| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", ""])],
  ["sync --blank-lines (no changes)", (path) => ["sync", path, "--blank-lines"]],
  ["sync --blank-lines collapsing a run", (path) => ["sync", path, "--blank-lines"], edited(["## 附录\n\n", "## 附录\n\n说明一。\n\n\n\n说明二。\n\n"])],
  ["sync --archive-lost (no changes)", (path) => ["sync", path, "--archive-lost"]],
  ["sync --criteria-items (no changes)", (path) => ["sync", path, "--criteria-items"], undefined, ["--confirm"]],
  ["sync --criteria-items --drop-record of a missing record (refusal)", (path) => ["sync", path, "--criteria-items", "--drop-record", "1"], undefined, ["--confirm"]],
  // Pre-open refusals stay in the command, in their order.
  ["sync without a mode", (path) => ["sync", path]],
  ["sync with two modes", (path) => ["sync", path, "--guide", "--titles"]],
  ["sync --drop-record without --criteria-items", (path) => ["sync", path, "--drop-record", "1"]],
  ["sync --require-complete without --fix-hashes", (path) => ["sync", path, "--guide", "--require-complete"]],
  ["sync --prefer without --titles", (path) => ["sync", path, "--guide", "--prefer", "body"]],
  ["sync --titles --prefer other", (path) => ["sync", path, "--titles", "--prefer", "other"]],
];
/** Cases whose setup closes with the base build (an archive file, or a body backup). */
const SYNC_ARCHIVE_CASES: [string, (path: string) => string[], Setup?, string[]?, boolean?][] = [
  ["sync --archive-lost with the archive file there (refusal)", (path) => ["sync", path, "--archive-lost"], closed("2")],
  ["sync --archive-lost recording lost pointers", (path) => ["sync", path, "--archive-lost"], closed("2", undefined, true)],
  ["sync --archive-lost with a sibling holding the frames (refusal)", (path) => ["sync", path, "--archive-lost"], async (runner, path) => {
    await closed("2")(runner, path);
    const archive = path.replace(/\.md$/, ".archive.md");
    writeFileSync(path.replace(/\.md$/, ".old.archive.md"), readFileSync(archive));
    rmSync(archive);
  }],
  ["sync --criteria-items recording a split", (path) => ["sync", path, "--criteria-items"], legacyCell("1. 甲；2. 乙；3. 丙"), ["--confirm"]],
  ["sync --criteria-items with an unprovable cell (no changes, notes)", (path) => ["sync", path, "--criteria-items"], legacyCell("甲和乙"), ["--confirm"]],
  ["sync --criteria-items --drop-record", (path) => ["sync", path, "--criteria-items", "--drop-record", "2"], recorded, ["--confirm"]],
];
for (const [label, argv, setup, flags] of SYNC_CASES) {
  // A setup edits LF text, so it runs on the LF fixture only.
  for (const name of setup ? ["canonical-clean.md"] : FIXTURES) {
    test.skipIf(noBase)(`${label} (${name}) matches the round-73 base build`, async () => {
      await sameAsBase(name, argv, setup, false, flags ?? []);
    });
  }
}
for (const [label, argv, setup, flags] of SYNC_ARCHIVE_CASES) {
  test.skipIf(noBase || !archiveWrites)(`${label} matches the round-73 base build`, async () => {
    await sameAsBase("canonical-clean.md", argv, setup, false, flags ?? []);
  });
}
// Task 11 review: #2's evidence pointer sits in its kept body and the archive
// is gone, so nothing is recorded as lost and the next command is the reopen.
test.skipIf(noBase || !archiveWrites)("sync --archive-lost with only a kept body left (reopen nextCommand) matches the round-73 base build", async () => {
  await sameAsBase("review-round.md", (path) => ["sync", path, "--archive-lost"], then(archivedEvidence, closed("2", "--keep-body", true)));
  // Task 12 review: the case must reach the reopen branch, not only match.
  const { path } = fresh("review-round.md");
  await then(archivedEvidence, closed("2", "--keep-body", true))(await loadBase(), path);
  const preview = await run(["sync", path, "--archive-lost", "--dry-run", "--json"]);
  expect((JSON.parse(preview.stdout) as { nextCommand?: string }).nextCommand).toBe(`issuemd reopen ${ledgerArgument(path)} 2`);
});
test.skipIf(noBase || !archiveWrites)("sync --criteria-items --drop-record retried after it landed (no changes) matches the round-73 base build", async () => {
  const base = await loadBase();
  const session = async (runner: Run) => {
    const { dir, path } = fresh("canonical-clean.md");
    await recorded(base, path);
    const argv = ["sync", path, "--criteria-items", "--drop-record", "2"];
    await confirmed(() => argv)(base, path);
    const snapshot = (JSON.parse((await base(["check", path, "--json"])).stdout) as { snapshot: string }).snapshot;
    return [
      normalize(await runner([...argv, "--confirm", "--if-unchanged", snapshot]), dir, path),
      normalize(await runner([...argv, "--confirm", "--if-unchanged", snapshot, "--json"]), dir, path),
      normalize(await runner([...argv, "--confirm", "--dry-run", "--if-unchanged", snapshot]), dir, path),
      readFileSync(path, "utf8"),
    ];
  };
  expect(await session(run)).toEqual(await session(base));
});

test("the confirm guard refuses before the ledger opens, with the policy's wording", () => {
  const missing = join(root, "missing.md");
  const context: RunContext = { argv: [], reads: [], file: missing };
  const planner = () => { throw new Error("the planner must not run"); };
  const guard = (confirm: boolean) => ({ kind: "confirm" as const, confirm, choose: "choose\n", needsToken: "needs\n", tokenWithoutConfirm: "belongs\n" });
  const gated: RunContext = { ...context, gate: { ledger: "x" } };
  expect(executeWrite(context, missing, false, { guard: guard(false) }, planner, {}).stderr).toBe("choose\n");
  expect(executeWrite(context, missing, true, { guard: guard(true) }, planner, {}).stderr).toBe("choose\n");
  expect(executeWrite(context, missing, false, { guard: guard(true) }, planner, {}).stderr).toBe("needs\n");
  expect(executeWrite(gated, missing, true, { guard: guard(false) }, planner, {}).stderr).toBe("belongs\n");
  // Past the guard, an input refusal comes next, still before the open.
  expect(executeWrite(context, missing, true, { guard: guard(false) }, planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
  expect(executeWrite(gated, missing, false, { guard: guard(true) }, planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
});

test("a ledger changed between read and write is refused with the no-frame wording", async () => {
  const { path } = fresh("canonical-clean.md");
  let changed = false;
  __setTestHook((stage) => {
    if (stage === "parse-ledger" && !changed) {
      changed = true;
      writeFileSync(path, readFileSync(path, "utf8") + "\n");
    }
  });
  try {
    const result = await run(["status", path, "2", "观察"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`issuemd: E130 '${path}' changed after it was read; re-read and retry\n`);
    expect(result.meta?.retry?.reason).toBe("ledger-changed");
  } finally {
    __setTestHook(undefined);
  }
  expect(readFileSync(path, "utf8")).toBe(fixture("canonical-clean.md").toString("utf8") + "\n");
});

test("the executor returns a planner's early result and refusal untouched, and calls finish on the commit", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const done = { code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: true, snapshot: "x", warnings: [] } };
  expect(executeWrite(context, path, true, { guard: { kind: "none" } }, () => ({ done }), {})).toBe(done);
  const refusal = { code: 2, stdout: "", stderr: "no\n" };
  expect(executeWrite(context, path, true, { guard: { kind: "none" } }, () => refusal, {})).toBe(refusal);
  const seen: string[] = [];
  const result = executeWrite(context, path, true, { guard: { kind: "none" } }, (snap) => {
    seen.push(snap.file);
    return {
      change: { edits: [] },
      gate: { receipt: "nothing" },
      finish: (committed) => ({ ...committed, stderr: committed.stderr + "finished\n" }),
    };
  }, {});
  expect(seen).toEqual([path]);
  expect(result.stdout).toBe("(no changes)\n");
  expect(result.stderr.endsWith("finished\n")).toBe(true);
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

test("the preview-required guard refuses before the ledger opens; an input refusal ranks after it", () => {
  const missing = join(root, "missing.md");
  const context: RunContext = { argv: [], reads: [], file: missing };
  const guard = { kind: "preview-required" as const, message: (file: string) => `issuemd x: ${file} needs --dry-run\n` };
  const planner = () => { throw new Error("the planner must not run"); };
  const refused = executeWrite(context, missing, false, { guard }, planner, { code: 2, stdout: "", stderr: "late\n" });
  expect(refused).toEqual({ code: 2, stdout: "", stderr: `issuemd x: ${missing} needs --dry-run\n` });
  // A preview passes the guard; the input refusal comes next, still before the open.
  expect(executeWrite(context, missing, true, { guard }, planner, { code: 2, stdout: "", stderr: "late\n" }))
    .toEqual({ code: 2, stdout: "", stderr: "late\n" });
  // An apply with --if-unchanged passes the guard too.
  const gated: RunContext = { ...context, gate: { ledger: "x" } };
  expect(executeWrite(gated, missing, false, { guard }, planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
});

// Task 9b: body --from-manifest. The plan token binds the ledger's identity,
// so the previews run on one copy with both builds (tokens equal, no
// normalization); each build then applies the token on its own copy.
type ManifestItem = { id: string; body: string; allowRemove?: string[] };
const MANIFEST_ITEMS: Record<string, ManifestItem[]> = {
  "two bodies": [
    { id: "2", body: "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n", allowRemove: ["根因", "期望"] },
    { id: "4", body: "**现象**：滚动 60fps。\n\n**验收判据**：2000 行滚动不低于 50fps。\n", allowRemove: ["根因", "期望"] },
  ],
  "an unlisted block removal (refusal)": [{ id: "2", body: "**现象**：x\n**验收判据**：重启后保持上次宽度。\n" }],
  "the same body (no changes)": [{ id: "3", body: "**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n" }],
  "a closed id (refusal)": [{ id: "1", body: "x\n" }],
};
/** Write the manifest and its item files beside the ledger. */
function manifestBeside(path: string, items: ManifestItem[]): string {
  const entries = items.map((item, index) => ({ id: item.id, file: `item-${index}.md`, ...(item.allowRemove ? { allowRemove: item.allowRemove } : {}) }));
  items.forEach((item, index) => beside(path, `item-${index}.md`, item.body));
  return beside(path, "m.json", JSON.stringify({ version: 1, items: entries }));
}
const planOf = (stderr: string) => /^plan: (\S+)$/m.exec(stderr)?.[1];

for (const name of FIXTURES) {
  for (const [label, items] of Object.entries(MANIFEST_ITEMS)) {
    test.skipIf(noBase)(`body --from-manifest: ${label} (${name}) matches the round-73 base build`, async () => {
      const base = await loadBase();
      const shared = fresh(name);
      const m = manifestBeside(shared.path, items);
      const argv = ["body", shared.path, "--from-manifest", m];
      const previews = async (runner: Run) => [
        await runner([...argv, "--dry-run"]),
        await runner([...argv, "--dry-run", "--json"]),
        // Refusals before the open: no flag, both flags, a malformed token, --if-unchanged.
        await runner(argv),
        await runner([...argv, "--dry-run", "--if-plan", "v1:x"]),
        await runner([...argv, "--if-plan", "v1:x"]),
        await runner([...argv, "--dry-run", "--if-unchanged", "x"]),
        // A well-formed token that is not this plan's.
        await runner([...argv, "--if-plan", `v1:${"0".repeat(64)}`]),
      ];
      const expected = await previews(base);
      expect((await previews(run)).map((result) => reviewedPresentation(result))).toEqual(expected.map((result) => reviewedPresentation(result)));
      expect(Buffer.compare(readFileSync(shared.path), fixture(name))).toBe(0);
      // An unchanged plan prints no plan: line; its token is the --json preview's `plan`.
      const planFrom = (text: CliResult, json: CliResult) => planOf(text.stderr) ?? (JSON.parse(json.stdout) as { plan?: string }).plan;
      const token = planFrom(expected[0]!, expected[1]!);
      if (!token) return;
      const apply = async (runner: Run, json: boolean) => {
        const copy = fresh(name);
        const mc = manifestBeside(copy.path, items);
        const at = ["body", copy.path, "--from-manifest", mc];
        const planned = planFrom(await runner([...at, "--dry-run"]), await runner([...at, "--dry-run", "--json"]))!;
        expect(planned).toBeDefined();
        const out = await runner([...at, "--if-plan", planned, ...(json ? ["--json"] : [])]);
        return [normalize(out, copy.dir, copy.path), readFileSync(copy.path, "utf8")];
      };
      for (const json of [false, true]) expect(await apply(run, json)).toEqual(await apply(base, json));
    });
  }
}

test("the dry-run-xor-if-plan guard refuses before the ledger opens", () => {
  const missing = join(root, "missing.md");
  const context: RunContext = { argv: [], reads: [], file: missing };
  const planner = () => { throw new Error("the planner must not run"); };
  const policy = (given?: string) => ({
    guard: { kind: "dry-run-xor-if-plan" as const, message: "issuemd x: choose one\n" },
    planToken: { compute: () => "t", stale: "stale\n", ...(given != null ? { given } : {}) },
    sourceGate: false as const,
  });
  expect(executeWrite(context, missing, false, policy(), planner, {})).toEqual({ code: 2, stdout: "", stderr: "issuemd x: choose one\n" });
  expect(executeWrite(context, missing, true, policy("t"), planner, {})).toEqual({ code: 2, stdout: "", stderr: "issuemd x: choose one\n" });
  expect(executeWrite(context, missing, true, policy(), planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
});

// Task 10b: close --note previews print a plan token bound to the ledger's
// identity; each build applies its own preview's token on its own copy, with
// and without --json, and the normalized output and files must match.
const CLOSE_PLANS: [string, (path: string) => string[], Setup?][] = [
  ["an open id with --note (body backup)", (path) => ["close", path, "2", "--status", "已修", "--note", "复核：通过"]],
  ["an open id with --note-file --drop-body", (path) => ["close", path, "3", "--status", "已修", "--drop-body", "--note-file", beside(path, "n.md", "第一行\n第二行\n")]],
  ["an open id with --note --keep-body", (path) => ["close", path, "4", "--status", "延后", "--keep-body", "--note", "保留正文"]],
  ["a closed id's note", (path) => ["close", path, "1", "--note", "复核：仍然通过"]],
  ["a closed id's note --supersedes", (path) => ["close", path, "1", "--note", "更正", "--supersedes", "1.1"], noted("1", "复核一")],
];
for (const [label, argv, setup] of CLOSE_PLANS) {
  test.skipIf(noBase || !archiveWrites)(`close --if-plan: ${label} matches the round-73 base build`, async () => {
    const base = await loadBase();
    const apply = async (runner: Run, json: boolean) => {
      const copy = fresh("canonical-clean.md");
      if (setup) await setup(base, copy.path);
      const at = argv(copy.path);
      const text = await runner([...at, "--dry-run"]);
      const preview = await runner([...at, "--dry-run", "--json"]);
      const planned = planOf(text.stderr);
      expect(planned).toBeDefined();
      expect((JSON.parse(preview.stdout) as { plan?: string }).plan).toBe(planned);
      const out = await runner([...at, "--if-plan", planned!, ...(json ? ["--json"] : [])]);
      // Replaying the token after it landed is a stale plan (exit 4).
      const replay = await runner([...at, "--if-plan", planned!]);
      return [normalize(text, copy.dir, copy.path), normalize(preview, copy.dir, copy.path), normalize(out, copy.dir, copy.path),
        normalize(replay, copy.dir, copy.path), readFileSync(copy.path, "utf8"), archiveText(copy.path)];
    };
    for (const json of [false, true]) expect(await apply(run, json)).toEqual(await apply(base, json));
  });
}

test("close --if-plan wraps a 2/3 refusal as a retryable 4 with its lead line, and leaves a `done` result alone", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const lead = "issuemd x: --if-plan no longer matches a safe candidate\n";
  const policy = (given?: string) => ({ guard: { kind: "none" as const }, planToken: given != null ? { given } : {}, wrapIfPlanFailure: { lead, already: / --if-plan no longer matches/ } });
  const refusal = { code: 3, stdout: "", stderr: "issuemd x: no\n" };
  const wrapped = executeWrite(context, path, false, policy("v1:x"), () => refusal, {});
  expect(wrapped.code).toBe(4);
  expect(wrapped.stderr).toBe(lead + refusal.stderr);
  expect(wrapped.meta?.retry?.reason).toBe("plan-changed");
  // Without a given token nothing is wrapped; a `done` result never is.
  expect(executeWrite(context, path, false, policy(), () => refusal, {})).toBe(refusal);
  expect(executeWrite(context, path, false, policy("v1:x"), () => ({ done: refusal }), {})).toBe(refusal);
  // A planner-made token: compared with the given one before the commit (stale → 4), and put on a preview's meta.
  const stale = executeWrite(context, path, false, policy("v1:other"), () => ({ change: { edits: [] }, gate: {}, token: { value: "v1:mine", stale: "issuemd x: --if-plan no longer matches the plan\n" } }), {});
  expect(stale.code).toBe(4);
  expect(stale.stderr).toBe("issuemd x: --if-plan no longer matches the plan\n");
  const preview = executeWrite(context, path, true, policy(), () => ({ change: { edits: [] }, gate: { report: "plan: v1:mine\n" }, token: { value: "v1:mine", stale: "x\n" } }), {});
  expect(preview.code).toBe(0);
  expect(preview.meta?.plan).toBe("v1:mine");
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

// Task 10b review → 10c: the plan token's bytes are the base build's. A token
// one build previews applies with the other on the same copy.
for (const [label, argv, setup] of CLOSE_PLANS) {
  test.skipIf(noBase || !archiveWrites)(`close --if-plan: ${label} applies a base-build token`, async () => {
    const base = await loadBase();
    const copy = fresh("canonical-clean.md");
    if (setup) await setup(base, copy.path);
    const at = argv(copy.path);
    const planned = planOf((await base([...at, "--dry-run"])).stderr);
    expect(planned).toBeDefined();
    const out = await run([...at, "--if-plan", planned!]);
    expect({ code: out.code, stderr: out.code === 0 ? "" : out.stderr }).toEqual({ code: 0, stderr: "" });
  });
}

// Task 10c: close --criteria-manifest. Like body --from-manifest, the token
// binds the ledger's identity: previews run on one shared copy with both
// builds; each build then previews and applies on its own copy.
type CriteriaItem = { id: string; summary: string | null };
/** Move #1's criteria to the archive with --criteria-to-archive (base build). */
const criteriaMoved = (id: string): Setup => async (runner, path) => applied(runner, ["close", path, id, "--criteria-to-archive"]);
const CRITERIA_MANIFESTS: [string, unknown, Setup?][] = [
  ["two closed ids", [{ id: "1", summary: "1 条判据" }, { id: "5", summary: "产品裁决" }] satisfies CriteriaItem[]],
  ["the version envelope", { version: 1, items: [{ id: "5", summary: "1 条判据" }] }],
  ["an open id and a missing id (refusal)", [{ id: "2", summary: null }, { id: "99", summary: null }] satisfies CriteriaItem[]],
  ["an id already moved (no changes)", [{ id: "1", summary: null }] satisfies CriteriaItem[], criteriaMoved("1")],
  ["one to move, one already moved", [{ id: "1", summary: null }, { id: "5", summary: "1 条判据" }] satisfies CriteriaItem[], criteriaMoved("1")],
  ["a malformed manifest (refusal)", { items: [] }],
];
for (const name of FIXTURES) {
  for (const [label, manifest, setup] of CRITERIA_MANIFESTS) {
    test.skipIf(noBase || !archiveWrites)(`close --criteria-manifest: ${label} (${name}) matches the round-73 base build`, async () => {
      const base = await loadBase();
      const shared = fresh(name);
      if (setup) await setup(base, shared.path);
      const m = beside(shared.path, "m.json", JSON.stringify(manifest));
      const argv = ["close", shared.path, "--criteria-manifest", m];
      const previews = async (runner: Run) => [
        await runner([...argv, "--dry-run"]),
        await runner([...argv, "--dry-run", "--json"]),
        // Refusals before the open: no flag, both flags, a malformed token, --if-unchanged, --summary.
        await runner(argv),
        await runner([...argv, "--dry-run", "--if-plan", "v1:x"]),
        await runner([...argv, "--if-plan", "v1:x"]),
        await runner([...argv, "--dry-run", "--if-unchanged", "x"]),
        await runner([...argv, "--dry-run", "--summary", "x"]),
        // A well-formed token that is not this plan's.
        await runner([...argv, "--if-plan", `v1:${"0".repeat(64)}`]),
      ];
      const expected = await previews(base);
      expect((await previews(run)).map((result) => reviewedPresentation(result))).toEqual(expected.map((result) => reviewedPresentation(result)));
      // An unchanged plan prints no plan: line; its token is the --json preview's `plan`.
      const planFrom = (text: CliResult, json: CliResult) => planOf(text.stderr) ?? (JSON.parse(json.stdout) as { plan?: string }).plan;
      // The token one build previews applies with the other (its bytes are unchanged).
      const crossed = planFrom(expected[0]!, expected[1]!);
      if (!crossed) return;
      const apply = async (runner: Run, json: boolean) => {
        const copy = fresh(name);
        if (setup) await setup(base, copy.path);
        const mc = beside(copy.path, "m.json", JSON.stringify(manifest));
        const at = ["close", copy.path, "--criteria-manifest", mc];
        const planned = planFrom(await runner([...at, "--dry-run"]), await runner([...at, "--dry-run", "--json"]))!;
        expect(planned).toBeDefined();
        const out = await runner([...at, "--if-plan", planned, ...(json ? ["--json"] : [])]);
        // Replaying the token after it landed is a stale plan (exit 4), or the same no-op.
        const replay = await runner([...at, "--if-plan", planned]);
        return [normalize(out, copy.dir, copy.path), normalize(replay, copy.dir, copy.path), readFileSync(copy.path, "utf8"), archiveText(copy.path)];
      };
      for (const json of [false, true]) expect(await apply(run, json)).toEqual(await apply(base, json));
      const pinned = await run([...argv, "--if-plan", crossed]);
      expect({ code: pinned.code, stderr: pinned.code === 0 ? "" : pinned.stderr }).toEqual({ code: 0, stderr: "" });
    });
  }
}

// The manifest is captured again under the lock (snap.recapture()): an edit
// or a removal after the preview is refused as before.
const BASE_IO = new URL("../../.superpowers/sdd/round73-base/build/src/io.js", import.meta.url);
for (const [label, change] of [
  ["edited", (m: string) => writeFileSync(m, JSON.stringify([{ id: "1", summary: "改了" }]))],
  ["removed", (m: string) => rmSync(m)],
] as const) {
  test.skipIf(noBase || !archiveWrites)(`close --criteria-manifest: a manifest ${label} under the lock is refused like the base build`, async () => {
    const base = await loadBase();
    const baseHook = ((await import(BASE_IO.href)) as { __setTestHook: typeof __setTestHook }).__setTestHook;
    const session = async (runner: Run, setHook: typeof __setTestHook) => {
      const copy = fresh("canonical-clean.md");
      const m = beside(copy.path, "m.json", JSON.stringify([{ id: "1", summary: null }]));
      const at = ["close", copy.path, "--criteria-manifest", m];
      const planned = planOf((await runner([...at, "--dry-run"])).stderr);
      expect(planned).toBeDefined();
      setHook((stage) => { if (stage === "ledger-locked") change(m); });
      try {
        const out = await runner([...at, "--if-plan", planned!]);
        return [normalize(out, copy.dir, copy.path), readFileSync(copy.path, "utf8"), archiveText(copy.path)];
      } finally {
        setHook(undefined);
      }
    };
    const expected = await session(base, baseHook);
    expect((expected[0] as CliResult).code).toBe(4);
    expect(await session(run, __setTestHook)).toEqual(expected);
  });
}

test("an apply with a given token but nothing to compare it with is a misconfiguration", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const planner = () => ({ change: { edits: [] }, gate: {} });
  expect(() => executeWrite(context, path, false, { guard: { kind: "none" }, planToken: { given: "v1:x" } }, planner, {}))
    .toThrow("a given plan token needs a token to compare");
  // A preview with no token, and an apply with no given token, are fine.
  expect(executeWrite(context, path, true, { guard: { kind: "none" }, planToken: {} }, planner, {}).code).toBe(0);
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

test("every policy/plan misconfiguration stops before a write with an internal-error message", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const internal = "issuemd internal error: the write policy does not fit the plan: ";
  const plain = () => ({ change: { edits: [] }, gate: {} });
  const ungated = () => ({ change: { edits: [] }, gate: {}, ungatedPreview: { report: "", warnings: [] } });
  const cases: [string, boolean, ApplyPolicy, () => object][] = [
    ["a given plan token needs a token to compare", false, { guard: { kind: "none" }, planToken: { given: "v1:x" } }, plain],
    ["a plan token that gates the apply needs a token", true, { guard: { kind: "none" }, planToken: { gatesApply: true } }, plain],
    ["an ungated preview needs a plan token", true, { guard: { kind: "none" }, planToken: {} }, ungated],
    ["a plan token that gates the apply cannot come with an ungated preview", true,
      { guard: { kind: "none" }, planToken: { gatesApply: true, compute: () => "v1:t", stale: "x\n" } }, ungated],
    ["an ungated plan takes no plan token", false, { guard: { kind: "none" }, planToken: {} },
      () => ({ change: { edits: [] }, gate: { none: true, refuse: () => undefined, report: "", receipt: "" } })],
  ];
  for (const [what, dryRun, policy, planner] of cases) {
    expect(() => executeWrite(context, path, dryRun, policy, planner as never, {}), what).toThrow(internal + what);
  }
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

test("a computed plan token comes with its stale wording (checked statically)", () => {
  const compute = () => "t";
  // @ts-expect-error compute without stale
  const missing: ApplyPolicy["planToken"] = { compute };
  // @ts-expect-error stale without compute
  const orphan: ApplyPolicy["planToken"] = { stale: "x\n" };
  const paired: ApplyPolicy["planToken"] = { compute, stale: "x\n" };
  expect([missing, orphan, paired].length).toBe(3);
});

test.skipIf(skipOnWin32(WIN32.manifest))("snap.recapture() reads the manifest again, as the open captured it", () => {
  const { path } = fresh("canonical-clean.md");
  const m = beside(path, "m.json", JSON.stringify([{ id: "1", summary: null }]));
  const context: RunContext = { argv: [], reads: [], file: path };
  const snap = openWriteSnapshot(context, path, true, { manifest: { path: m, verb: "issuemd x", kind: "criteria" } });
  if ("code" in snap) throw new Error(snap.stderr);
  const opened = snap.input(m, { criteriaManifest: true });
  expect(opened.items).toEqual([{ id: "1", summary: null }]);
  expect(snap.recapture().manifest().bytes.equals(opened.manifest.bytes)).toBe(true);
  writeFileSync(m, "[]");
  expect(snap.recapture().manifest().bytes.toString()).toBe("[]");
  rmSync(m);
  expect(() => snap.recapture().manifest()).toThrow();
  expect(snap.recapture().identityKey()).toEqual(snap.identityKey());
});

// Task 10d: compact. Its token (a v3 intent, or a v2/v1 whole-ledger token)
// binds the ledger's identity: previews and the refusals before the open run
// on one shared copy with both builds; each build then previews and applies
// on its own copy (text and --json), then replays its token.
const twoNotes: Setup = async (runner, path) => { await noted("1", "复核一")(runner, path); await noted("1", "复核二")(runner, path); };
const manifestArg = (path: string, items: unknown) => ["--criteria-manifest", beside(path, "m.json", JSON.stringify(items))];
/** A canonical v3 intent dated 2000-01-01: it decodes, so the date window refuses it. */
const OLD_INTENT = `v3:2000-01-01:${Buffer.from(JSON.stringify({ snapshot: "0".repeat(16), items: [] })).toString("base64url")}:${"0".repeat(64)}`;
const COMPACT_CASES: [string, string, (path: string) => string[], Setup?][] = [
  ["--bodies keep-latest=1", "two-rounds.md", (path) => ["compact", path, "--bodies", "keep-latest=1"]],
  ["--section", "custom-h2.md", (path) => ["compact", path, "--section", "设计笔记"]],
  ["--criteria-manifest", "canonical-clean.md", (path) => ["compact", path, ...manifestArg(path, [{ id: "1", summary: "1 条判据" }, { id: "5", summary: "产品裁决" }])]],
  ["--close-notes keep-latest=1", "canonical-clean.md", (path) => ["compact", path, "--close-notes", "keep-latest=1"], twoNotes],
  ["every kind at once", "compact-all.md", (path) => ["compact", path, "--bodies", "keep-latest=1", "--section", "设计笔记", "--close-notes", "keep-latest=1",
    ...manifestArg(path, [{ id: "5", summary: "1 条判据" }])], twoNotes],
  ["nothing to move (no changes)", "canonical-clean.md", (path) => ["compact", path, "--bodies", "keep-latest=5"]],
  ["criteria already moved (no changes)", "canonical-clean.md", (path) => ["compact", path, ...manifestArg(path, [{ id: "1", summary: null }])], criteriaMoved("1")],
  ["a missing section (refusal)", "custom-h2.md", (path) => ["compact", path, "--section", "不存在的节"]],
  ["an open id in the manifest (refusal)", "canonical-clean.md", (path) => ["compact", path, ...manifestArg(path, [{ id: "2", summary: null }])]],
  ["a malformed manifest with bodies to move (refusal)", "two-rounds.md", (path) => ["compact", path, "--bodies", "keep-latest=1", ...manifestArg(path, { items: [] })]],
  ["a missing manifest (refusal)", "canonical-clean.md", (path) => ["compact", path, "--criteria-manifest", join(dirname(path), "absent.json")]],
];
for (const [label, name, argv, setup] of COMPACT_CASES) {
  test.skipIf(noBase || !archiveWrites)(`compact: ${label} (${name}) matches the round-73 base build`, async () => {
    const base = await loadBase();
    const shared = fresh(name);
    if (setup) await setup(base, shared.path);
    const at = argv(shared.path);
    const previews = async (runner: Run) => [
      await runner([...at, "--dry-run"]),
      await runner([...at, "--dry-run", "--json"]),
      // Refusals before the open, in their order: --if-unchanged, neither or both flags, a malformed token, an
      // intent outside its date window, bad --bodies/--keep/--close-notes.
      await runner([...at, "--dry-run", "--if-unchanged", "x"]),
      await runner(at),
      await runner([...at, "--dry-run", "--if-plan", "v1:x"]),
      await runner([...at, "--if-plan", "v1:x"]),
      await runner([...at, "--if-plan", OLD_INTENT]),
      // A second, different --bodies is refused since #403; the probes replace the value instead.
      await runner([...withOption(at, "--bodies", "keep-latest=x"), "--if-plan", OLD_INTENT]),
      await runner([...withOption(at, "--bodies", "keep-latest=0"), "--dry-run"]),
      await runner(["compact", shared.path, "--dry-run", "--keep", "x"]),
      await runner([...withOption(at, "--close-notes", "latest"), "--dry-run"]),
      // Well-formed tokens that are not this plan's: a v1/v2 whole-ledger token, and a v3 intent with a bad checksum.
      await runner([...at, "--if-plan", `v1:${"0".repeat(64)}`]),
      await runner([...at, "--if-plan", `v2:${planOf((await runner([...at, "--dry-run"])).stderr)?.split(":")[1] ?? "2026-01-01"}:${"0".repeat(64)}`]),
      await runner([...at, "--if-plan", (planOf((await runner([...at, "--dry-run"])).stderr) ?? OLD_INTENT).replace(/:[0-9a-f]{64}$/, `:${"1".repeat(64)}`)]),
    ];
    const expected = await previews(base);
    const bodySelection = at.includes("--bodies");
    const presentation = (result: CliResult) => {
      const reviewed = reviewedPresentation(result);
      // #385: compact's usage names the --closed-records mode on a second line.
      const text = JSON.stringify(reviewed).replaceAll("expects an e1, v3, v2 or v1 token", "expects a v3, v2 or v1 token")
        .replace(/(?:\\+n) {16}or: issuemd compact FILE --closed-records \[--ids LIST\] \(--dry-run \| --if-plan TOKEN\) \[--json\]/gu, "");
      if (!bodySelection) return JSON.parse(text);
      // Compare all original intent fields for every kind, plus the receipts.
      // The new evidence placement witness is pinned in plan-token-pin.test.ts.
      return JSON.parse(text.replace(
        /(?:v3|e1)(:\d{4}-\d{2}-\d{2}:)([A-Za-z0-9_-]+):[0-9a-f]{64}/g, (_, dated: string, payload: string) => {
          const intent = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
          delete intent.effect;
          for (const item of intent.items) if (item.kind === "evidence") delete item.layout;
          return "v3" + dated + Buffer.from(JSON.stringify(intent)).toString("base64url") + ":<CHECK>";
        }));
    };
    expect((await previews(run)).map(presentation)).toEqual(expected.map(presentation));
    const planFrom = (text: CliResult, json: CliResult) => planOf(text.stderr) ?? (JSON.parse(json.stdout) as { plan?: string }).plan;
    const crossed = expected[0]!.code === 0 ? planFrom(expected[0]!, expected[1]!) : undefined;
    if (!crossed) return;
    const apply = async (runner: Run, json: boolean) => {
      const copy = fresh(name);
      if (setup) await setup(base, copy.path);
      const own = argv(copy.path);
      const planned = planFrom(await runner([...own, "--dry-run"]), await runner([...own, "--dry-run", "--json"]))!;
      expect(planned).toBeDefined();
      const out = await runner([...own, "--if-plan", planned, ...(json ? ["--json"] : [])]);
      // Replaying the token after it landed: a v3 intent whose moves are gone (exit 4), or the same no-op.
      const replay = await runner([...own, "--if-plan", planned, "--json"]);
      return [normalize(out, copy.dir, copy.path), normalize(replay, copy.dir, copy.path), readFileSync(copy.path, "utf8"), archiveText(copy.path)];
    };
    for (const json of [false, true]) expect(await apply(run, json)).toEqual(await apply(base, json));
    // The old body selection is invalid even for a no-op. Other compact modes
    // retain cross-version compatibility.
    const before = [readFileSync(shared.path, "utf8"), archiveText(shared.path)];
    const pinned = await run([...at, "--if-plan", crossed]);
    if (bodySelection) {
      expect(pinned.code).toBe(4);
      expect(pinned.stderr).toContain("re-run --dry-run");
      expect([readFileSync(shared.path, "utf8"), archiveText(shared.path)]).toEqual(before);
    } else {
      expect({ code: pinned.code, stderr: pinned.code === 0 ? "" : pinned.stderr }).toEqual({ code: 0, stderr: "" });
    }
  });
}

// A v3 apply that meets a ledger race before publishing replans (the
// executor's `replan`, at most three lock attempts in all), exactly as the
// base build's runCompactAttempts did.
const unrelated = (path: string, attempt: number) => {
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace("## 附录", `<!-- unrelated ${attempt} -->\n\n## 附录`));
};
for (const [label, race] of [
  ["an unrelated edit once", (path: string, attempt: number) => { if (attempt === 1) unrelated(path, attempt); }],
  ["an unrelated edit on every attempt", unrelated],
  ["an edit to the reviewed round", (path: string, attempt: number) => {
    if (attempt === 1) writeFileSync(path, readFileSync(path, "utf8").replace("初测失败。", "初测失败，已改写。"));
  }],
] as const) {
  test.skipIf(noBase || !archiveWrites)(`compact: a pre-publish race (${label}) replans like the base build`, async () => {
    const base = await loadBase();
    const baseHook = ((await import(BASE_IO.href)) as { __setTestHook: typeof __setTestHook }).__setTestHook;
    const session = async (runner: Run, setHook: typeof __setTestHook, json: boolean) => {
      const copy = fresh("two-rounds.md");
      const at = ["compact", copy.path, "--bodies", "keep-latest=1"];
      const planned = planOf((await runner([...at, "--dry-run"])).stderr);
      expect(planned).toMatch(runner === run ? /^e1:/ : /^v3:/);
      let attempts = 0;
      setHook((stage) => { if (stage === "ledger-locked") race(copy.path, ++attempts); });
      try {
        const out = await runner([...at, "--if-plan", planned!, ...(json ? ["--json"] : [])]);
        return [attempts, normalize(out, copy.dir, copy.path), readFileSync(copy.path, "utf8"), archiveText(copy.path)];
      } finally {
        setHook(undefined);
      }
    };
    for (const json of [false, true]) {
      const expected = await session(base, baseHook, json);
      expect(await session(run, __setTestHook, json)).toEqual(expected);
    }
  });
}

test.skipIf(!archiveWrites)("a pre-publish race replans a plan that asks to, up to its attempts", () => {
  const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["", "**现象**：侧栏固定 240px，无法拖拽。"] };
  const sha16 = payloadSha(frame.payload).slice(0, 16);
  const attempt = (races: number, replan?: { attempts: number }) => {
    const { path } = fresh("canonical-clean.md");
    const context: RunContext = { argv: [], reads: [], file: path };
    let planned = 0, locked = 0;
    __setTestHook((stage) => { if (stage === "ledger-locked" && ++locked <= races) unrelated(path, locked); });
    try {
      const result = executeWrite(context, path, false, { guard: { kind: "none" }, sourceGate: false }, (snap) => {
        planned++;
        return {
          change: { candidate: setArchivedPointer(snap.source.loaded.lines, snap.source.ledger, "2", sha16) },
          frames: [frame],
          gate: { allowPrePublishReplan: true },
          ...(replan ? { replan } : {}),
        };
      }, {});
      return { code: result.code, reason: result.meta?.retry?.reason, planned, locked, landed: readFileSync(path, "utf8").includes(`sha256=${sha16}`) };
    } finally {
      __setTestHook(undefined);
    }
  };
  expect(attempt(1, { attempts: 3 })).toEqual({ code: 0, reason: undefined, planned: 2, locked: 2, landed: true });
  expect(attempt(5, { attempts: 3 })).toEqual({ code: 4, reason: "ledger-changed", planned: 3, locked: 3, landed: false });
  // Without `replan` the race is refused on the first attempt.
  expect(attempt(1)).toEqual({ code: 4, reason: "ledger-changed", planned: 1, locked: 1, landed: false });
});

test("a refusal that ranks after the plan token runs after the compare, before the commit", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const late = { code: 3, stdout: "", stderr: "issuemd x: cannot become an archive frame\n" };
  const planner = () => ({ change: { edits: [] }, gate: {}, token: { value: "v1:mine", stale: "issuemd x: stale\n" }, afterToken: () => late });
  const policy = (given?: string): ApplyPolicy => ({ guard: { kind: "none" }, planToken: given != null ? { given } : {} });
  expect(executeWrite(context, path, false, policy("v1:other"), planner, {}).stderr).toBe("issuemd x: stale\n");
  expect(executeWrite(context, path, false, policy("v1:mine"), planner, {})).toBe(late);
  expect(executeWrite(context, path, true, policy(), planner, {})).toBe(late);
});

test.skipIf(skipOnWin32(WIN32.manifest))("the compact open keeps a manifest problem for the planner and recaptures the manifest's bytes", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const bad = beside(path, "bad.json", "{");
  const kept = openWriteSnapshot(context, path, true, { manifest: { path: bad, verb: "issuemd compact", kind: "compact" } });
  if ("code" in kept) throw new Error(kept.stderr);
  const held = kept.input(bad, { compactManifest: true });
  expect(held.items).toEqual([]);
  expect(held.manifest).toBeUndefined();
  expect(held.refusal?.code).toBe(2);
  expect(held.refusal?.line).toStartWith("--criteria-manifest: ");
  const m = beside(path, "m.json", JSON.stringify([{ id: "1", summary: null }]));
  const snap = openWriteSnapshot(context, path, true, { manifest: { path: m, verb: "issuemd compact", kind: "compact" } });
  if ("code" in snap) throw new Error(snap.stderr);
  const opened = snap.input(m, { compactManifest: true });
  expect(opened.items).toEqual([{ id: "1", summary: null }]);
  expect(snap.recapture().manifestBytes().bytes.equals(opened.manifest!.bytes)).toBe(true);
  writeFileSync(m, "[]");
  expect(snap.recapture().manifestBytes().bytes.toString()).toBe("[]");
  rmSync(m);
  expect(() => snap.recapture().manifestBytes()).toThrow();
});

// Task 10d fix: a replan re-runs compact's argv checks, the v3 date window
// included, exactly as runCompactAttempts re-ran compactAttempt. The date
// moves two days at the first lock, so the replanned attempt refuses.
test.skipIf(noBase || !archiveWrites)("compact: a replan rechecks the v3 date window like the base build", async () => {
  const base = await loadBase();
  const baseHook = ((await import(BASE_IO.href)) as { __setTestHook: typeof __setTestHook }).__setTestHook;
  const session = async (runner: Run, setHook: typeof __setTestHook) => {
    const copy = fresh("two-rounds.md");
    const at = ["compact", copy.path, "--bodies", "keep-latest=1"];
    process.env.ISSUEMD_TEST_DATE = "2026-12-01";
    try {
      const planned = planOf((await runner([...at, "--dry-run"])).stderr);
      expect(planned).toMatch(runner === run ? /^e1:2026-12-01:/ : /^v3:2026-12-01:/);
      let attempts = 0;
      setHook((stage) => {
        if (stage !== "ledger-locked" || ++attempts !== 1) return;
        unrelated(copy.path, attempts);
        process.env.ISSUEMD_TEST_DATE = "2026-12-03";
      });
      const out = await runner([...at, "--if-plan", planned!]);
      return [attempts, normalize(out, copy.dir, copy.path), readFileSync(copy.path, "utf8"), archiveText(copy.path)];
    } finally {
      setHook(undefined);
      delete process.env.ISSUEMD_TEST_DATE;
    }
  };
  const expected = await session(base, baseHook);
  expect((expected[1] as CliResult).code).toBe(4);
  expect((expected[1] as CliResult).stderr).toContain("outside the accepted window");
  expect(await session(run, __setTestHook)).toEqual(expected);
});

test.skipIf(!archiveWrites)("a thunk input is built again for every replanned attempt", () => {
  const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["", "**现象**：侧栏固定 240px，无法拖拽。"] };
  const sha16 = payloadSha(frame.payload).slice(0, 16);
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const late = { code: 4, stdout: "", stderr: "issuemd x: the preview date is outside the accepted window\n" };
  let built = 0, locked = 0;
  __setTestHook((stage) => { if (stage === "ledger-locked") unrelated(path, ++locked); });
  try {
    const result = executeWrite(context, path, false, { guard: { kind: "none" }, sourceGate: false }, (snap) => ({
      change: { candidate: setArchivedPointer(snap.source.loaded.lines, snap.source.ledger, "2", sha16) },
      frames: [frame], gate: { allowPrePublishReplan: true }, replan: { attempts: 3 },
    }), { thunk: () => (++built === 1 ? {} : late) });
    expect({ result, built, locked }).toEqual({ result: late, built: 2, locked: 1 });
  } finally {
    __setTestHook(undefined);
  }
});

test("compact's identity binding comes from the opened path, as before", () => {
  const { dir, path } = fresh("canonical-clean.md");
  const link = join(dir, "link.md");
  symlinkSync(path, link);
  const context: RunContext = { argv: [], reads: [], file: link };
  const snap = openWriteSnapshot(context, link, true);
  if ("code" in snap) throw new Error(snap.stderr);
  expect(snap.source.loaded.path).toBe(realpathSync(path));
  // With the given path gone, ledgerIdentity resolves it through its real
  // directory (where `new --create` would put it, first-run spec §3); the
  // opened path still resolves to the target.
  rmSync(link);
  expect(snap.openedIdentityKey().real).toBe(realpathSync(path));
  expect(snap.identityKey().real).toBe(join(realpathSync(dir), "link.md"));
});

// Task 12: expunge publishes its --to target before the ledger (phase
// "before-ledger"); adopt has no commit gate and writes its --report after the
// ledger and on a preview. Each session also compares the target or report file.
const toOf = (path: string) => join(dirname(path), "gone.md");
const reportPathOf = (path: string, name = "report.txt") => join(dirname(path), name);
const fileText = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : null;
/** Ignore the explicitly migrated expunge witness, not the reviewed target or any file effect. */
const normalizeOp = (value: unknown, dir: string, path: string) => {
  let text = JSON.stringify(normalize(value, dir, path));
  if (text.includes("preview: expunge ")) {
    text = text.replace(/(-<ID>)[0-9a-f]{16}([0-9a-f]{16})(?![0-9a-f])/g, "$1e3b0c44298fc1c14$2")
      .replace(/,\\?"inputs\\?":\\?"[0-9a-f]{16}\\?"/g, "");
  }
  return JSON.parse(text.replace(/(-<ID>[0-9a-f]{16})[0-9a-f]{16}(?![0-9a-f])/g, "$1<OP>"));
};
/** Run `steps` on fresh copies with each build; the ledger, archive, `--to` target and report files are compared too. */
async function filesSession(runner: Run, setupRunner: Run, fixtureName: string, steps: (runner: Run, path: string) => Promise<CliResult[]>, setup?: Setup, copies = 1) {
  const out: unknown[] = [];
  for (let copy = 0; copy < copies; copy++) {
    const { dir, path } = fresh(fixtureName);
    if (setup) await setup(setupRunner, path);
    const results = await steps(runner, path);
    out.push(...results.map((result) => normalizeOp(result, dir, path)));
    out.push(normalizeOp([readFileSync(path, "utf8"), archiveText(path), fileText(toOf(path)), fileText(reportPathOf(path)), fileText(reportPathOf(path, "r2.txt"))], dir, path));
  }
  return out;
}
/** Compare publication effects across format versions. New proof bytes have their own end-to-end checks. */
function exportEffect(session: unknown[]) {
  const files = session.at(-1) as unknown[];
  const ledger = files[0] as string;
  const inventory = inventoryExpungeTo(parseLedger(ledger));
  const routes = [...inventory.records.flatMap(({ ids, path }) => ids.map((id) => `${id}:${path}`)),
    ...[...inventory.proofRoutes.values()].map(({ id, path }) => `${id}:${path}`)].sort();
  expect(inventory.proofErrors).toEqual([]);
  return {
    ledger: ledger.replace(/^<!-- issuemd:expunged-(?:to:|proof-required:v2 ).* -->\r?\n/gmu, ""),
    routes,
    files: files.slice(1),
    outcomes: session.slice(0, -1).map((value) => {
      const result = value as CliResult;
      if (result.code === 0) return { code: 0, preview: result.meta?.dryRun === true, canApply: result.meta?.nextCommand !== undefined };
      return { code: result.code, reason: result.meta?.retry?.reason, stderr: result.stderr.replace(/^(snapshot: )[^\s]+/gmu, "$1<S>").replace("[ID…] [--relocate] --to", "[ID…] --to") };
    }),
  };
}

/**
 * Round 11 §8 (D1): adopt's report is English for every ledger; the base
 * build's is Chinese. The golden corpus pins the report; here it is masked so
 * the ledger, archive, codes and tokens still compare byte for byte.
 */
const ADOPT_REPORT = /adopt: [^\n]*\n+(?:机械改动：|Mechanical changes:)[\s\S]*/u;
const maskAdoptReport = (value: unknown): unknown => {
  if (typeof value === "string") {
    if (value.startsWith("{")) {
      try { return JSON.stringify(maskAdoptReport(JSON.parse(value))); } catch { /* not JSON: plain text */ }
    }
    return value.replace(ADOPT_REPORT, "adopt: <REPORT>");
  }
  if (Array.isArray(value)) return value.map(maskAdoptReport);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, maskAdoptReport(field)]));
  return value;
};
const maskAdoptReports = (values: unknown[]): unknown => maskAdoptReport(values);
async function sameFilesAsBase(fixtureName: string, steps: (runner: Run, path: string) => Promise<CliResult[]>, setup?: Setup, copies = 1, compare = maskAdoptReports) {
  const base = await loadBase();
  const expected = await filesSession(base, base, fixtureName, steps, setup, copies);
  expect(compare(await filesSession(run, base, fixtureName, steps, setup, copies))).toEqual(compare(expected));
}
/** Preview (plain and --json), then apply with the preview's token (plain, then --json on a second preview's token). */
const previewThenApply = (argv: (path: string) => string[]) => async (runner: Run, path: string) => {
  const dry = await runner([...argv(path), "--dry-run"]);
  const json = await runner([...argv(path), "--dry-run", "--json"]);
  const token = tokenOf(dry.stderr);
  if (!token) return [dry, json];
  return [dry, json, await runner([...argv(path), "--if-unchanged", token])];
};
const expungeOf = (...ids: string[]) => (path: string) => ["expunge", path, ...ids, "--to", toOf(path)];
const expunged = (...ids: string[]): Setup => async (runner, path) => applied(runner, expungeOf(...ids)(path));
const EXPUNGE_CASES: [string, (path: string) => string[], Setup?][] = [
  ["expunge creating the --to file", expungeOf("1")],
  ["expunge of two ids", expungeOf("1", "5")],
  ["expunge appending to the --to file", expungeOf("5"), expunged("1")],
  ["expunge with its rows already in the --to file (a rerun after a crash)", expungeOf("1"), async (runner, path) => {
    const before = readFileSync(path);
    await expunged("1")(runner, path);
    writeFileSync(path, before);
  }],
  ["expunge of a closed id with a kept body (attachments)", expungeOf("2"), closed("2", "--keep-body")],
  ["expunge of an open id (refusal)", expungeOf("2")],
  ["expunge of a missing id (refusal)", expungeOf("99")],
  ["expunge of an expunged id (refusal)", expungeOf("1"), then(expunged("1"), async (_runner, path) => rmSync(toOf(path)))],
  ["expunge --to the ledger itself (refusal)", (path) => ["expunge", path, "1", "--to", path]],
  ["expunge --to a ledger (refusal)", (path) => ["expunge", path, "1", "--to", beside(path, "other.md", fixture("canonical-clean.md").toString("utf8"))]],
  ["expunge --to a file with another table (refusal)", (path) => ["expunge", path, "1", "--to", beside(path, "gone.md", "# x\n\n| a | b |\n|---|---|\n")]],
  ["expunge --to in a missing directory (refusal)", (path) => ["expunge", path, "1", "--to", join(dirname(path), "nope", "gone.md")]],
];
for (const [label, argv, setup] of EXPUNGE_CASES) {
  test.skipIf(noBase || setup != null && !archiveWrites)(`${label} matches the round-73 base build`, async () => {
    await sameFilesAsBase("canonical-clean.md", previewThenApply(argv), setup, 1, exportEffect);
  });
}
test.skipIf(noBase)("expunge's pre-open refusals and --json apply match the round-73 base build", async () => {
  await sameFilesAsBase("canonical-clean.md", async (runner, path) => {
    const token = tokenOf((await runner([...expungeOf("1")(path), "--dry-run"])).stderr)!;
    return [
      await runner(["expunge", path]), await runner(["expunge", path, "1"]), await runner(["expunge", path, "1", "--to", ""]),
      await runner(expungeOf("1")(path)), await runner([...expungeOf("1")(path), "--json"]),
      await runner([...expungeOf("1")(path), "--if-unchanged", token, "--json"]),
    ];
  }, undefined, 1, exportEffect);
  await sameFilesAsBase("crlf-bom.md", previewThenApply(expungeOf("5")), undefined, 1, exportEffect);
});
// A target write that lands before the ledger write may be durable, but the
// export is now checked again immediately before the source rename. The user
// must inspect it and re-preview rather than assume a rerun is harmless.
const BASE_IO_12 = new URL("../../.superpowers/sdd/round73-base/build/src/io.js", import.meta.url);
for (const [label, stage, act] of [
  ["throws", "ledger-write", () => { throw Object.assign(new Error("disk on fire"), { code: "EIO" }); }],
  ["meets a changed ledger", "ledger-write", (path: string) => writeFileSync(path, readFileSync(path, "utf8") + "\n")],
  ["meets a ledger changed before the target", "expunge-locked", (path: string) => writeFileSync(path, readFileSync(path, "utf8") + "\n")],
  // Round 74 (executor merge assessment R4): a lost lock before the target
  // writes nothing; after the target landed it names where the rows are.
  ["loses its lock before the target", "expunge-locked", (path: string) => rmSync(lockPath(path))],
  ["loses its lock after the target landed", "ledger-write", (path: string) => rmSync(lockPath(path))],
] as const) {
  test.skipIf(noBase)(`expunge whose ledger write ${label} matches the round-73 base build`, async () => {
    const baseHook = ((await import(BASE_IO_12.href)) as { __setTestHook: typeof __setTestHook }).__setTestHook;
    const hooked = (setHook: typeof __setTestHook): Run => async (argv) => {
      const path = argv[1]!;
      setHook((at) => { if (at === stage) act(path); });
      try {
        return await (setHook === __setTestHook ? run : (await loadBase()))(argv);
      } finally {
        setHook(undefined);
      }
    };
    const steps = (runner: Run) => async (_ignored: Run, path: string) => {
      const token = tokenOf((await runner([...expungeOf("1")(path), "--dry-run"])).stderr)!;
      const failed = await hooked(runner === run ? __setTestHook : baseHook)([...expungeOf("1")(path), "--if-unchanged", token]);
      // A rerun from a fresh preview finds the rows and does not append them again.
      const again = tokenOf((await runner([...expungeOf("1")(path), "--dry-run"])).stderr);
      return [failed, ...(again ? [await runner([...expungeOf("1")(path), "--if-unchanged", again])] : [])];
    };
    const base = await loadBase();
    const session = async (runner: Run) => {
      const { dir, path } = fresh("canonical-clean.md");
      const results = await steps(runner)(runner, path);
      return [...results.map((result) => normalizeOp(result, dir, path)), normalizeOp([readFileSync(path, "utf8"), fileText(toOf(path))], dir, path)];
    };
    const baseSession = await session(base);
    const currentSession = await session(run);
    if (label === "throws") expect((baseSession[0] as CliResult).stderr).toContain("(a rerun does not append them again); the ledger was not changed: EIO: disk on fire");
    if (label === "loses its lock before the target") expect((baseSession[0] as CliResult).stderr).toContain("lost its lock on '$DIR/x.md' (removed or replaced by another process); nothing written.");
    if (label === "meets a changed ledger" || label === "loses its lock after the target landed") {
      const first = baseSession[0] as CliResult;
      const legacyHint = "the rows are in '$DIR/gone.md' (harmless; a rerun finds them and does not append them again)";
      expect(first.stderr).toContain(legacyHint);
      baseSession[0] = { ...first, stderr: first.stderr.replace(legacyHint, "inspect the export '$DIR/gone.md' and re-run --dry-run") };
    }
    expect(exportEffect(currentSession)).toEqual(exportEffect(baseSession));
  });
}

const DUPLICATED = (text: string) => text.replace("| 22 | 输入框焦点丢失 |", "| 1 | 输入框焦点丢失 |");
const ADOPT_FIXTURES = ["orca-shaped.md", "cafe-shaped.md", "canonical-clean.md", "crlf-bom.md"];
for (const name of ADOPT_FIXTURES) {
  test.skipIf(noBase)(`adopt (${name}) matches the round-73 base build, its report files included`, async () => {
    await sameFilesAsBase(name, async (runner, path) => {
      const dry = await runner(["adopt", path, "--dry-run"]);
      const out = [dry, await runner(["adopt", path, "--dry-run", "--json"]),
        // The preview writes its report; a second preview may not overwrite it.
        await runner(["adopt", path, "--dry-run", "--report", reportPathOf(path)]),
        await runner(["adopt", path, "--dry-run", "--report", reportPathOf(path)]),
        await runner(["adopt", path, "--dry-run", "--report", path])];
      const token = tokenOf(dry.stderr);
      if (token) out.push(await runner(["adopt", path, "--if-unchanged", token]));
      // Applied (or already canonical): a rerun changes nothing and still writes its report.
      out.push(await runner(["adopt", path, "--report", reportPathOf(path, "r2.txt")]), await runner(["adopt", path, "--json"]));
      return out;
    });
    await sameFilesAsBase(name, async (runner, path) => [await runner(["adopt", path, "--json", "--report", reportPathOf(path, "r2.txt")]), await runner(["adopt", path])]);
  });
}
test.skipIf(noBase)("adopt refusing a converted ledger with errors (source lines mapped back) matches the round-73 base build", async () => {
  await sameFilesAsBase("orca-shaped.md", async (runner, path) => {
    writeFileSync(path, DUPLICATED(readFileSync(path, "utf8")));
    return [await runner(["adopt", path, "--dry-run", "--report", reportPathOf(path)]), await runner(["adopt", path]), await runner(["adopt", path, "--json"])];
  });
});
test.skipIf(noBase)("adopt's report written after a failed apply's receipt matches the round-73 base build", async () => {
  await sameFilesAsBase("orca-shaped.md", async (runner, path) => {
    // The report's directory does not exist: the ledger is written, then the report fails after the receipt.
    const report = join(dirname(path), "nope", "r.txt");
    return [await runner(["adopt", path, "--report", report]), await runner(["adopt", path, "--dry-run", "--report", report])];
  });
});

test("an ungated plan writes a preview-too target on a preview, and an after-ledger one after the apply", () => {
  const { dir, path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const report = join(dir, "r.txt");
  const planner = (snap: import("../../src/write/snapshot.js").WriteSnapshot) => ({
    change: { candidate: [...snap.source.loaded.lines.slice(0, -1)] },
    gate: { none: true as const, refuse: () => undefined, report: "R\n", receipt: "adopted ledger" },
    files: [{ phase: snap.dryRun ? "preview-too" as const : "after-ledger" as const, path: report, content: "R\n", failure: () => ({ code: 2, stdout: "", stderr: "no\n" }) }],
  });
  const preview = executeWrite(context, path, true, { guard: { kind: "none" }, loadOnly: true }, planner, {});
  expect({ code: preview.code, report: fileText(report), ledger: readFileSync(path, "utf8") === fixture("canonical-clean.md").toString("utf8") }).toEqual({ code: 0, report: "R\n", ledger: true });
  rmSync(report);
  const applied = executeWrite(context, path, false, { guard: { kind: "none" }, loadOnly: true }, planner, {});
  expect({ code: applied.code, stdout: applied.stdout, report: fileText(report) }).toEqual({ code: 0, stdout: "R\n", report: "R\n" });
  // A second write finds the report there: the receipt line leads the failure.
  const again = executeWrite(context, path, false, { guard: { kind: "none" }, loadOnly: true }, planner, {});
  expect({ code: again.code, stderr: again.stderr.replace(/snapshot \w+/, "snapshot S") }).toEqual({ code: 2, stderr: `wrote ${path} adopted ledger (snapshot S)\nno\n` });
});

test("snap.peek reads through the readers the command lent", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const seen: string[] = [];
  const snap = openWriteSnapshot(context, path, true, { peek: { reportTarget: (ledger, report) => (seen.push(`${ledger} ${report}`), "taken") } });
  if ("code" in snap) throw new Error(snap.stderr);
  expect(snap.peek("r.txt", { reportTarget: true })).toBe("taken");
  expect(seen).toEqual([`${path} r.txt`]);
  expect(() => snap.peek("gone.md", { expungeTarget: { header: [], rows: [], attachments: [] } })).toThrow("the command lent no expunge-target reader");
});

test("snap.peek hands a planner the prepared --to target only; the executor publishes it", () => {
  const { dir, path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  let published = 0;
  const prepared = { shown: "t.md", path: join(dir, "t.md"), recordedPath: "t.md" };
  const snap = openWriteSnapshot(context, path, true, {
    peek: { expungeTarget: { prepare: (() => prepared) as never, publish: (() => (published++, { refusal: "x", code: 2 })) as never } },
  });
  if ("code" in snap) throw new Error(snap.stderr);
  const peeked = snap.peek("t.md", { expungeTarget: { header: [], rows: [], attachments: [] } });
  expect(peeked).toEqual({ prepared, owner: "x.md", existing: [], legacy: new Set() } as never);
  expect(published).toBe(0);
});

// Round 74 Task 7a: per-branch behaviours the executor merge assessment found
// no test for (executor-merge-assessment.md R1-R4), pinned so a later fold of
// the commit branches cannot move them unnoticed. The round-74 final review
// turned them into literal expectations (BASE_PINS, in
// tests/oracles/executor-base-pins-r74.ts),
// so they run without the frozen build, in CI too. Generator: with the base
// build present, `ISSUEMD_RECORD_BASE_PINS=<file> TZ=UTC bun test
// src/write/executor.test.ts -t <name>` runs each session with the base build
// as well, checks HEAD against it, and appends `{"<test name>": <session>}`
// lines to <file>; the oracle's header says how they become BASE_PINS.
const recordPins = process.env.ISSUEMD_RECORD_BASE_PINS;
/** Why the pins below do not run on real Windows (they were base-build comparisons, never run there). */
const POSIX_PINS = "the pinned sessions were recorded on POSIX: they use symlinks, hard links, chmod 0o444 and POSIX lock-file paths, which Windows treats differently";
/** `filesSession` with HEAD, compared with the base build's session recorded as BASE_PINS[name]. */
async function sameFilesAsPinned(name: string, fixtureName: string, steps: (runner: Run, path: string) => Promise<CliResult[]>, setup?: Setup, adapt: (session: unknown[]) => unknown[] = (session) => session) {
  const same = name.startsWith("expunge --to on a read-only") || name.startsWith("before-ledger target (expunge --to)") ? exportEffect : (values: unknown[]) => values;
  const actual = same(await filesSession(run, run, fixtureName, steps, setup));
  if (recordPins) {
    const base = await loadBase();
    const recorded = await filesSession(base, base, fixtureName, steps, setup);
    expect(actual).toEqual(same(adapt(recorded)));
    appendFileSync(recordPins, `${JSON.stringify({ [name]: recorded })}\n`);
    return;
  }
  expect(BASE_PINS[name], `no BASE_PINS entry for "${name}"`).toBeDefined();
  expect(actual).toEqual(same(adapt(BASE_PINS[name]!.map((item) => item && typeof item === "object" && "stdout" in item ? reviewedPresentation(item as CliResult) : item))));
}
/** `runner` with `hook` installed in its own build (HEAD or base) for each call. */
const hookedRun = async (runner: Run, hook: TestHook): Promise<Run> => {
  const setHook = runner === run ? __setTestHook : ((await import(BASE_IO_12.href)) as { __setTestHook: typeof __setTestHook }).__setTestHook;
  return async (argv) => {
    setHook(hook);
    try {
      return await runner(argv);
    } finally {
      setHook(undefined);
    }
  };
};
const einval: TestHook = (stage) => {
  if (stage === "fsync-dir") throw Object.assign(new Error("injected"), { code: "EINVAL" });
};
const twinned: Setup = async (_runner, path) => linkSync(path, join(dirname(path), "twin.md"));
const readOnly: Setup = async (_runner, path) => chmodSync(path, 0o444);
/** HEAD's results, kept so a test can check its scenario is not vacuous (HEAD's session equals the pinned base session). */
const baseResults = (into: CliResult[], steps: (runner: Run, path: string) => Promise<CliResult[]>) => async (runner: Run, path: string) => {
  const results = await steps(runner, path);
  if (runner === run) into.push(...results);
  return results;
};

// R3: ledger-only and ungated print the hard-link warning before the
// durability note; the target branch prints it after. A frame-writing close
// refuses a hard-linked ledger, so its durability note is pinned without one.
/** Preview, then apply with the preview's token (or plainly when it has none) under `hook`. */
const applyHooked = (argv: (path: string) => string[], hook: TestHook) => async (runner: Run, path: string) => {
  const dry = await runner([...argv(path), "--dry-run"]);
  const token = tokenOf(dry.stderr);
  return [dry, await (await hookedRun(runner, hook))([...argv(path), ...(token ? ["--if-unchanged", token] : [])])];
};
for (const [label, fixtureName, argv, twin, frames] of [
  ["ledger-only (status)", "canonical-clean.md", (path: string) => ["status", path, "2", "观察"], true, false],
  ["before-ledger target (expunge --to)", "canonical-clean.md", expungeOf("1"), true, false],
  ["ungated (adopt)", "orca-shaped.md", (path: string) => ["adopt", path], true, false],
  ["frames (close publishing #2's body)", "canonical-clean.md", (path: string) => ["close", path, "2", "--criteria-from-body"], false, true],
] as const) {
  const name = `${label}: ${twin ? "a hard-linked ledger whose " : "a "}directory fsync fails; the notes come in the base build's order`;
  test.skipIf(skipOnWin32(POSIX_PINS) || frames && !archiveWrites)(name, async () => {
    const seen: CliResult[] = [];
    const expungeTarget = label === "before-ledger target (expunge --to)";
    if (expungeTarget) {
      const { path } = fresh(fixtureName);
      await twinned(run, path);
      const before = readFileSync(path);
      const preview = await run([...argv(path), "--dry-run"]);
      expect(preview.code).toBe(3);
      expect(preview.stderr).toContain("a hard-linked ledger cannot own an archive file");
      expect(readFileSync(path)).toEqual(before);
      expect(fileText(toOf(path))).toBeNull();
      // Preserve the durability test on a ledger that can prove its own archive identity.
      const clean = fresh(fixtureName);
      const [dry, applied] = await applyHooked(argv, einval)(run, clean.path);
      expect([dry?.code, applied?.code]).toEqual([0, 3]);
      expect(applied?.stderr).toContain("durability not confirmed (directory fsync: EINVAL)");
      expect(fileText(clean.path)).toBe(fixture(fixtureName).toString("utf8"));
      expect(fileText(toOf(clean.path))).toContain("| 1 |");
      return;
    }
    await sameFilesAsPinned(name, fixtureName, baseResults(seen, applyHooked(argv, einval)), twin ? twinned : undefined);
    expect(seen.map((result) => result.code)).toEqual([0, 0]);
    if (twin) expect(seen[1]!.stderr).toContain("other hard link(s)");
    expect(seen[1]!.stderr).toContain("durability not confirmed (directory fsync: EINVAL)");
  });
}
test.skipIf(skipOnWin32(POSIX_PINS) || !archiveWrites)("a frame-writing close refuses a hard-linked ledger like the base build", async () => {
  const seen: CliResult[] = [];
  await sameFilesAsPinned("a frame-writing close refuses a hard-linked ledger like the base build", "canonical-clean.md", baseResults(seen, applyHooked((path) => ["close", path, "2", "--criteria-from-body"], einval)), twinned);
  expect(seen[1]!.stderr).toContain("has 1 other hard link(s); one ledger lock would not cover every writer of its archive file");
});

// R2: where the input and read-only checks sit. expunge --to checks them on
// the apply only, after its gate; adopt skips both when nothing changes.
test.skipIf(process.getuid?.() === 0 /* root ignores the mode */ || skipOnWin32(POSIX_PINS))("expunge --to on a read-only ledger previews, then refuses the apply, like the base build", async () => {
  const seen: CliResult[] = [];
  await sameFilesAsPinned("expunge --to on a read-only ledger previews, then refuses the apply, like the base build", "canonical-clean.md", baseResults(seen, async (runner, path) => [...await previewThenApply(expungeOf("1"))(runner, path), await runner(expungeOf("1")(path))]), readOnly);
  expect(seen.map((result) => result.code)).toEqual([0, 0, 2, 2]);
});
test.skipIf(skipOnWin32(POSIX_PINS))("expunge --to applied with another operation's token is refused like the base build", async () => {
  const seen: CliResult[] = [];
  await sameFilesAsPinned("expunge --to applied with another operation's token is refused like the base build", "canonical-clean.md", baseResults(seen, async (runner, path) => {
    const token = tokenOf((await runner([...expungeOf("1")(path), "--dry-run"])).stderr);
    expect(token).toBeDefined();
    return [await runner([...expungeOf("5")(path), "--if-unchanged", token!]), await runner([...expungeOf("1", "5")(path), "--if-unchanged", token!, "--json"])];
  }));
  expect(seen).toHaveLength(2);
  for (const result of seen) expect({ code: result.code, refusal: result.stderr.includes("E132 operation or target changed since the preview") }).toEqual({ code: 4, refusal: true });
});
// Round 74 Task 9c (owner decision 2026-12-09), an INTENTIONAL difference
// from the base build: the preview token binds the --to target as the preview
// saw it. The base build re-created a target removed after the preview; HEAD
// refuses the apply as a stale preview (exit 4, E132) and writes nothing.
// Every other expunge session here is still compared with the base build;
// src/round74-expunge-target-binding.test.ts covers created, replaced and
// edited targets.
/** Expunge #1 with the given build, preview #5, remove the target, then apply #5 with the preview's token. */
const removedTargetSession = async (runner: Run) => {
  const { path } = fresh("canonical-clean.md");
  await expunged("1")(runner, path);
  const token = tokenOf((await runner([...expungeOf("5")(path), "--dry-run"])).stderr)!;
  rmSync(toOf(path));
  const before = readFileSync(path, "utf8");
  const result = await runner([...expungeOf("5")(path), "--if-unchanged", token]);
  return { result, before, after: readFileSync(path, "utf8"), target: fileText(toOf(path)) };
};
test.skipIf(!archiveWrites)("expunge --to whose target was removed after the preview: HEAD refuses the apply (intentional)", async () => {
  const head = await removedTargetSession(run);
  expect({ code: head.result.code, stdout: head.result.stdout }).toEqual({ code: 4, stdout: "" });
  expect(head.result.stderr).toMatch(/^issuemd: E132 operation or target changed since the preview; re-run --dry-run\nsnapshot: [a-f0-9]{16} \(current; re-run the preview\)\n$/u);
  expect(head.result.meta?.retry?.reason).toBe("plan-changed");
  expect({ ledger: head.after, target: head.target }).toEqual({ ledger: head.before, target: null });
});
test.skipIf(noBase || !archiveWrites)("expunge --to whose target was removed after the preview: the base build re-creates it", async () => {
  const base = await removedTargetSession(await loadBase());
  expect(base.result.code).toBe(0);
  expect(base.result.stderr).toContain("creates the file");
  expect(base.target).toContain("| 5 |");
});
for (const [label, fixtureName, codes] of [
  ["an unchanged adopt skips the read-only check", "canonical-clean.md", [0, 0]],
  ["a converting adopt refuses the read-only ledger on the apply only", "orca-shaped.md", [0, 2]],
] as const) {
  test.skipIf(process.getuid?.() === 0 /* root ignores the mode */ || skipOnWin32(POSIX_PINS))(`${label}, like the base build`, async () => {
    const seen: CliResult[] = [];
    await sameFilesAsPinned(`${label}, like the base build`, fixtureName, baseResults(seen, applyHooked((path) => ["adopt", path], () => {})), readOnly);
    expect(seen.map((result) => result.code)).toEqual([...codes]);
  });
}
/**
 * A token for this ledger as it stands that another operation made: the
 * snapshot and identity of adopt's own preview (or, when an unchanged adopt
 * previews no token, of a status preview on the same ledger), with the
 * operation segment of `priority 3 P1` previewed on a canonical copy (the
 * operation digest does not bind the file). Only the operation differs.
 */
const foreignToken = async (runner: Run, path: string) => {
  const own = tokenOf((await runner(["adopt", path, "--dry-run"])).stderr) ?? tokenOf((await runner(["status", path, "2", "观察", "--dry-run"])).stderr);
  const other = join(dirname(path), "other.md");
  writeFileSync(other, fixture("canonical-clean.md"));
  const operation = tokenOf((await runner(["priority", other, "3", "P1", "--dry-run"])).stderr);
  rmSync(other);
  expect(own).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  expect(operation).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  expect(own!.slice(-16)).not.toBe(operation!.slice(-16));
  return own!.slice(0, -16) + operation!.slice(-16);
};
// The operation check runs before adopt's own unchanged short-circuit: an
// unchanged adopt refuses another operation's token too.
for (const [label, fixtureName] of [
  ["an unchanged adopt", "canonical-clean.md"],
  ["a converting adopt", "orca-shaped.md"],
] as const) {
  test.skipIf(skipOnWin32(POSIX_PINS))(`${label} refuses another operation's token like the base build`, async () => {
    const seen: CliResult[] = [];
    await sameFilesAsPinned(`${label} refuses another operation's token like the base build`, fixtureName, baseResults(seen, async (runner, path) => [await runner(["adopt", path, "--if-unchanged", await foreignToken(runner, path)])]));
    expect(seen).toHaveLength(1);
    expect({ code: seen[0]!.code, refusal: seen[0]!.stderr.includes("E132 operation or target changed since the preview") }).toEqual({ code: 4, refusal: true });
  });
}

// R1: the ledger-only and ungated branches name the opened (real) path when
// their lock is lost, the target branch the path it was given; a symlinked
// ledger makes the two differ.
for (const [label, fixtureName, argv, named] of [
  ["ledger-only (status)", "canonical-clean.md", (path: string) => ["status", path, "2", "观察"], "x.md"],
  ["ungated (adopt)", "orca-shaped.md", (path: string) => ["adopt", path], "x.md"],
  ["before-ledger target (expunge --to)", "canonical-clean.md", expungeOf("1"), "link.md"],
] as const) {
  test.skipIf(skipOnWin32(POSIX_PINS))(`${label}: a lock lost through a symlinked ledger is reported like the base build`, async () => {
    const seen: CliResult[] = [];
    await sameFilesAsPinned(`${label}: a lock lost through a symlinked ledger is reported like the base build`, fixtureName, baseResults(seen, async (runner, path) => {
      const link = join(dirname(path), "link.md");
      symlinkSync(path, link);
      const lose: TestHook = (stage) => { if (stage === "commit-check") rmSync(lockPath(path), { force: true }); };
      return applyHooked(argv, lose)(runner, link);
    }));
    expect(seen[1]!.stderr).toMatch(new RegExp(`lost its lock on '[^']*/${named.replace(".", "\\.")}'`));
  });
}

test.skipIf(!archiveWrites)("body archive receipts preserve JSON order and durability on an apply that reuses every frame", async () => {
  const { path } = fresh("two-rounds.md");
  const argv = ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"];
  const preview = await run([...argv, "--dry-run"]);
  const previewJson = JSON.parse((await run([...argv, "--dry-run", "--json"])).stdout);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toEndWith(`${preview.meta!.batchLine}next: ${preview.meta!.nextCommand}\n`);
  expect(Object.keys(previewJson).slice(-4)).toEqual(["items", "batch", "archive", "warnings"]);
  expect(Object.keys(previewJson.archive)).toEqual(["file", "created", "frames"]);
  expect(previewJson.archive.created).toBe(true);

  const created = await run([...argv, "--if-unchanged", tokenOf(preview.stderr)!]);
  expect(created.code).toBe(0);
  expect(created.stderr).toEndWith("note: created x.archive.md — commit it together with the ledger\n" + created.meta!.batchLine!);
  const archived = archiveText(path);
  expect(archived).not.toBeNull();
  await applied(run, ["body", path, "2", "--from-archive"]);
  const reusePreview = await run([...argv, "--dry-run"]);
  const reused = await (await hookedRun(run, einval))([...argv, "--if-unchanged", tokenOf(reusePreview.stderr)!, "--json"]);
  expect(reused.code).toBe(0);
  expect(reused.stderr).toBe("");
  const json = JSON.parse(reused.stdout);
  expect(Object.keys(json).slice(-4)).toEqual(["items", "batch", "archive", "warnings"]);
  expect(Object.keys(json.archive)).toEqual(["file", "created", "durable", "frames"]);
  expect(json.archive).toEqual({ file: "x.archive.md", created: false, durable: false,
    frames: previewJson.archive.frames.map((frame: object) => ({ ...frame, appended: false })),
  });
  expect(json.report).toContain("note: written; durability not confirmed (directory fsync: EINVAL)\n");
  expect(json.report).toContain("note: x.archive.md holds only frames this command wrote; if it is not committed yet, commit it together with the ledger\n");
  expect(archiveText(path)).toBe(archived);
});

test.skipIf(!archiveWrites)("an unchanged frame plan that skips publication retains only its command extras", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["**现象**：侧栏固定 240px，无法拖拽。"] };
  const apply = () => executeWrite(context, path, false, { guard: { kind: "none" } }, () => ({
    change: { edits: [] }, frames: [frame], gate: {}, archiveReceipt: { extra: { items: ["2"] } },
  }), {});
  const written = apply();
  expect(written.code).toBe(0);
  expect(written.meta?.extra?.archive).toMatchObject({ created: true });
  const archived = archiveText(path);
  const unchanged = apply();
  expect(unchanged).toMatchObject({ code: 0, stdout: "(no changes)\n", stderr: "" });
  expect(unchanged.meta?.extra).toEqual({ items: ["2"] });
  expect(archiveText(path)).toBe(archived);
});

test("a plan's commit branch admits only its own parts (checked statically)", () => {
  const gate = {};
  const none = { none: true as const, refuse: () => undefined, report: "", receipt: "" };
  const frames: FrameInput[] = [];
  const target = {} as ExpungeToTarget;
  const files: FileTarget[] = [];
  const change = { candidate: [] };
  const archiveReceipt = { extra: { items: [] } };
  const receiptFacts = { verb: "status" as const, next: "观察", changes: [], skipped: [] };
  const fits: WritePlan[] = [
    { change, gate }, { change, gate, frames, archiveReceipt, replan: { attempts: 3 } },
    { change, gate, target }, { change, gate: none, files }, { change, gate, receiptFacts },
  ];
  // @ts-expect-error a before-ledger target never comes with frames
  const targetAndFrames: WritePlan = { change, gate, target, frames };
  // @ts-expect-error only the frame branch replans
  const targetReplans: WritePlan = { change, gate, target, replan: { attempts: 3 } };
  // @ts-expect-error file targets belong to the ungated branch
  const gatedFiles: WritePlan = { change, gate, files };
  // @ts-expect-error the ungated branch has no frames
  const ungatedFrames: WritePlan = { change, gate: none, frames };
  // @ts-expect-error nor a before-ledger target
  const ungatedTarget: WritePlan = { change, gate: none, target };
  // @ts-expect-error nor an unchanged plan
  const ungatedUnchanged: WritePlan = { change: { unchanged: { preview: false, diff: false, snapshotNote: false } }, gate: none };
  // @ts-expect-error nor a planner token
  const ungatedToken: WritePlan = { change, gate: none, token: { value: "t", stale: "x\n" } };
  // @ts-expect-error nor a late refusal
  const ungatedLate: WritePlan = { change, gate: none, afterToken: () => undefined };
  // @ts-expect-error nor an ungated preview
  const ungatedPreview: WritePlan = { change, gate: none, ungatedPreview: { report: "", warnings: [] } };
  // @ts-expect-error only the frame branch accepts archive receipt facts
  const receiptWithoutFrames: WritePlan = { change, gate, archiveReceipt };
  // @ts-expect-error an explicit no-op skips cell receipt rendering
  const unchangedCell: WritePlan = { change: { unchanged: { preview: false, diff: false, snapshotNote: false } }, gate, receiptFacts };
  // @ts-expect-error an ungated preview skips cell receipt rendering
  const ungatedCell: WritePlan = { change, gate, receiptFacts, ungatedPreview: { report: "", warnings: [] } };
  expect([
    ...fits, targetAndFrames, targetReplans, gatedFiles, ungatedFrames, ungatedTarget, ungatedUnchanged, ungatedToken,
    ungatedLate, ungatedPreview, receiptWithoutFrames, unchangedCell, ungatedCell,
  ]).toHaveLength(17);
});

test("cell changes stay structured in the plan and the executor renders the batch", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const snap = openWriteSnapshot(context, path, true);
  if ("code" in snap) throw new Error(snap.stderr);
  const input = { verb: "priority" as const, ids: ["2", "3"], next: "", to: undefined };
  const plan = planCell(snap, input);
  expect(plan).toMatchObject({ receiptFacts: { verb: "priority", next: "", changes: [{ id: "2", from: "P1" }, { id: "3", from: "P2" }], skipped: [] } });
  const result = executeWrite(context, path, true, { guard: { kind: "none" } }, planCell, input);
  expect(result.code).toBe(0);
  expect(result.meta?.receipt).toBe("preview: #2 priority P1 → (none), #3 priority P2 → (none)");
  expect(result.meta?.ids).toEqual(["2", "3"]);
});

