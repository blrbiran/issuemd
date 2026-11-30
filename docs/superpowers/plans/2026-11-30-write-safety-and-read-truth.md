# Write Safety and Read Truth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the tool from flagging its own metadata, report deferred body deletion, let closed issues take a review note, and fill the remaining read-view and write-hint gaps from the dogfood ledger (#27/#183/#184/#185/#187/#188/#180/#181/#171/#176/#164).

**Architecture:** Every change is local to one existing module plus its tests. Diagnostics stay in `ledger-check.ts` / `ledger-edit.ts`, write verbs stay in `cli.ts`, read views in `ledger-read.ts`, search in `ledger-search.ts`. The `--json` write receipt is produced at the single dispatch exit in `run()` from an optional `meta` field on `CliResult`; verbs are not rewritten to emit JSON.

**Tech Stack:** TypeScript, Bun test runner, Node CLI (`node scripts/build.mjs --out .dist-test && bun test src tests`).

**Spec:** `docs/superpowers/specs/2026-11-30-write-safety-and-read-truth-design.md` (labels boundary spec: `docs/superpowers/specs/2026-11-30-label-boundary-design.md`, not implemented this round)

## Global Constraints

- Text-mode output of every command stays byte-identical unless the task says otherwise; new stderr lines are additive.
- Every write verb keeps atomic write, `--dry-run`, and `--if-unchanged`; no new exit codes except documented ones.
- JSON fields are additive only; existing field names and meanings do not change.
- External ledgers (`/Users/biran/code/skills/orca/issuemd_dogfooding/issue-20261124.md`) are read-only in tests and verification.
- `npm run typecheck && npm test` must pass before each commit; after merging to `main`, run `npm run build`.
- Commit style follows the repo: `fix: …` / `feat: …` / `docs: …` with a one-line body.

## Placement notes for the implementer

- Diagnosis imports/helpers already exist: `bodyBlocks` is exported from `src/ledger.ts` (use `import { bodyBlocks } from "./ledger.js"` inside `close-notes.ts`); diagnostics helpers in `ledger-read.ts` already import `fencedLines`.
- For Task 2's fixture count: `fixtures/canonical-clean.md` #3 body is `现象/根因/期望/验收判据` = 4 payload lines after the heading. Verify with `show --body-only | wc -l` before pinning the number.
- Task 5 snippet helper: define `const snippet = (line: string) => line.trim().slice(0, 40);` locally where the message is built.
- Task 6 tests need a helper that creates an open issue whose body opens with free prose; the plan's `issueWithBody(text)` means: copy `fixtures/canonical-clean.md`, then `new --body-file` with that text and return `[path, id]` (id is `21`).

## Review Focus

- A close-note frame inside a **body fence** is an example (writable); inside a comment, raw HTML, or the appendix it stays W273.
- A `<--` metadata line carrying extra visible text is **not** exempt from W202.
- A closed-issue `close --note` that carries a *different* `--status` is refused, not appended.
- `new` skip notes appear on both `--dry-run` and real writes, and never explode a large cited span into one line per id.
- `--json` on a failing write still prints one JSON object on stdout and keeps exit 1/2/3/4.
- `show --json.preamble` starts after the `### Issue N:` heading and keeps interior blank lines.

---

### Task 1: Exempt issuemd metadata lines from W202

**Files:**
- Modify: `src/ledger-check.ts` (inside `checkHashes`, around line 509-529)
- Test: `src/hash-identifier.test.ts` (append) or new `src/w202-metadata.test.ts`

**Interfaces:**
- Consumes: `ledger.visible`, `ledger.lines`.
- Produces: no new exports; a module-private predicate `isIssuemdMetadataLine(line: string): boolean` in `ledger-check.ts`.

- [ ] **Step 1: Write the failing test**

```ts
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-w202-meta-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text: string) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

test("a criteria-items record fingerprint is not a pinned commit hash", async () => {
  const path = fixture(canonical);
  // Give #3 two items so close writes a record frame.
  writeFileSync(join(dir, "b.md"), "**验收判据**：\n\n1. 甲。\n2. 乙。\n");
  expect((await run(["body", path, "3", "--body-file", join(dir, "b.md"), "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "3", "--status", "已修"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1");
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.filter((w: { code: string }) => w.code === "W202")).toEqual([]);
});

test("a metadata line with visible text beside it still reports W202", async () => {
  const path = fixture(canonical.replace("## 正文", "<!-- issuemd:limits: x --> abcdef1234567\n\n## 正文"));
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.some((w: { code: string; message: string }) => w.code === "W202" && w.message.includes("abcdef1234567"))).toBe(true);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `bun test src/w202-metadata.test.ts`
Expected: first test fails with a W202 on `criteria-items:v1 … cell=…`.

- [ ] **Step 3: Implement the exemption**

Add near `checkHashes`:

```ts
/** `<!-- issuemd:kind:v1 … -->` metadata the tool writes itself: not author text. */
const ISSUEMD_METADATA = /^ {0,3}<!-- issuemd:[a-z][a-z0-9-]*(?::[a-z0-9-]+)*[ \t][^>]*-->[ \t]*$/;
function isIssuemdMetadataLine(line: string): boolean {
  return ISSUEMD_METADATA.test(line);
}
```

In the `ledger.lines.forEach` loop, after the `visible` check, add:

```ts
if (isIssuemdMetadataLine(line)) return;
```

(Keep the fence/archive-payload logic untouched: metadata lines are skipped regardless of location.)

- [ ] **Step 4: Run the new test and the hash suites**

Run: `bun test src/w202-metadata.test.ts src/hash-identifier.test.ts src/round18.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ledger-check.ts src/w202-metadata.test.ts
git commit -m "fix: stop W202 flagging issuemd metadata lines (dogfood #27)"
```

---

### Task 2: Close receipt reports the body it deletes

**Files:**
- Modify: `src/cli.ts` (`cmdClose`, the `report` passed to `commit` around line 2259-2274)
- Test: `src/close-idempotent.test.ts` (append) or new `src/close-body-receipt.test.ts`

**Interfaces:**
- Produces: no new exports. `report` gains one line; `--json` will later carry it verbatim (Task 11).

- [ ] **Step 1: Write the failing test**

```ts
test("close reports the body lines it removes unless --keep-body", async () => {
  const path = await canonicalCopy();
  const removed = await run(["close", path, "3", "--status", "已修", "--dry-run"]);
  expect(removed.stderr).toContain("removed 4 body line");
  expect(removed.stderr).toContain("use --keep-body");
  const kept = await run(["close", path, "3", "--status", "已修", "--keep-body", "--dry-run"]);
  expect(kept.stderr).toContain("kept 4 body line");
  expect(kept.stderr).not.toContain("removed 4 body line");
});
```

(Use the fixture's #3; confirm its body payload line count is 4 after the heading — adjust the number to the fixture if different.)

- [ ] **Step 2: Run it; expect no matching text (fail).**

- [ ] **Step 3: Implement**

In `cmdClose`, after `bodyText` is known and before `commit`, compute:

```ts
const keptPayload = bodyText.slice(1);                       // matches --keep-body archiving
const removedLines = keptPayload.length;
const removedBytes = Buffer.byteLength(keptPayload.join("\n"), "utf8");
const bodyNotice = block == null ? "" : keepBody
  ? `kept ${removedLines} body line(s), ${removedBytes} bytes in 附录\n`
  : `removed ${removedLines} body line(s), ${removedBytes} bytes from #${idText} (criteria promoted into the table); use --keep-body to keep the body in 附录\n`;
```

Prefix `report` with `bodyNotice` (keep the existing override/note lines after it). Do not add the line when `block == null` or when `--no-criteria` was not used and criteria came from the body — the notice is about the body, so it always applies when a body block is removed; keep it for every close that deletes a block, including `--no-criteria`.

- [ ] **Step 4: Run `bun test src/close-idempotent.test.ts src/cli-write.test.ts` and fix any exact-stderr assertions that now need the extra line.**

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts src/close-body-receipt.test.ts
git commit -m "fix: report body removal in close receipts (dogfood #183)"
```

---

### Task 3: `close --note` on an already closed issue appends a note

**Files:**
- Modify: `src/cli.ts` (`cmdClose`, the `found.table === "closed"` branch, line ~1956-1995)
- Test: new `src/closed-note.test.ts`

**Interfaces:**
- Consumes: `inventoryCloseNotes`, `serializeCloseNote`, `discoverArchives` (already imported in `cli.ts`).
- Produces: closed branch accepts `--note`/`--note-file` alone (or with the current `--status`).

- [ ] **Step 1: Write the failing tests**

```ts
test("a closed issue accepts an appendix note without touching row or criteria", async () => {
  const path = await canonicalCopy();
  const before = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  const result = await run(["close", path, "1", "--note", "rechecked 2026-11-30"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: 1.1");
  const after = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(after.criteria).toBe(before.criteria);
  expect(after.closeNotes.map((n: { key: string; text: string }) => [n.key, n.text]))
    .toEqual([["1.1", "rechecked 2026-11-30"]]);
  expect((await run(["check", path])).code).toBe(0);
});

test("a second note gets the next key and a different status is refused", async () => {
  const path = await canonicalCopy();
  expect((await run(["close", path, "1", "--note", "first"])).code).toBe(0);
  expect((await run(["close", path, "1", "--note", "second"])).stderr).toContain("note: 1.2");
  const refused = await run(["close", path, "1", "--note", "third", "--status", "延后"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("already closed");
});

test("a closed note append does not accept --if-plan or criteria flags", async () => {
  const path = await canonicalCopy();
  for (const args of [["--criteria", "x"], ["--no-criteria"], ["--keep-body"], ["--criteria-from-body"]]) {
    const result = await run(["close", path, "1", "--note", "n", ...args]);
    expect(result.code).toBe(2);
  }
});
```

- [ ] **Step 2: Run; expect the first test to fail with "already closed; --note cannot be appended".**

- [ ] **Step 3: Implement**

In the closed branch, replace the early refusal:

```ts
if (note) return appendClosedNote();
```

with a local closure that:

1. Refuses when any of `cellCriteria != null`, `v["criteria-from-body"]`, `v["no-criteria"]`, `v["keep-body"]`, `v["if-plan"] != null` is set → exit 2 naming `--note` only.
2. Refuses when `v.status != null && v.status !== found.row.status` → existing "already closed" exit 2.
3. Runs the same appendix validation used by the open path: no `## 附录` ambiguity/hidden appendix, no unclosed fence at appendix end, `inventoryCloseNotes(ledger).problems` empty for this id.
4. Computes `sequence` from `sourceNotes.notes.filter(n => n.id === idText)`; builds `serializeCloseNote(idText, localDate(), sequence, note.lines)`.
5. Inserts `["", ...frame, ""]` after the appendix heading (or creates `## 附录` + `APPENDIX_AUTO` exactly like the open path, reusing that block of code — factor it into `insertAppendixFrames(lines, frames, loaded)` used by both).
6. Calls `commit` with `appendedNote: { key, lines: frame }`, `report: note: ${key}\nnote-sha256: ${note.digest}\n`, `receipt: \`#${idText} note ${key}\``.

Also set `meta` plan-free: no `--if-plan` on this path.

- [ ] **Step 4: Run the new tests plus `bun test src/close-note-cli.test.ts src/close-note-protection.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts src/closed-note.test.ts
git commit -m "feat: append a review note to an already closed issue (dogfood #183)"
```

---

### Task 4: Body-fenced close-note examples are not history damage

**Files:**
- Modify: `src/close-notes.ts` (`inventoryCloseNotes`, line ~100-130)
- Modify: `src/cli.ts` (the two `close note history would change` refusals, ~1104/1107) — message only
- Test: `src/close-note-protection.test.ts` (append)

**Interfaces:**
- Consumes: `bodyBlocks(ledger)` from `./ledger.js`, `masks.fenced`.
- Produces: same `inventoryCloseNotes` signature.

- [ ] **Step 1: Write the failing tests**

```ts
test("a close-note frame inside a body fence is an example, not history", async () => {
  const path = fixture(canonical); // body of #2
  const body = "**现象**：x\n\n```text\n" + frame("2") + "```\n\n**验收判据**：y\n";
  writeFileSync(join(dir, "ex.md"), body);
  const added = await run(["body", path, "2", "--body-file", join(dir, "ex.md")]);
  expect(added.code).toBe(0);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.filter((w: { code: string }) => w.code === "W273")).toEqual([]);
});

test("a frame inside an HTML comment or in the appendix is still W273", async () => {
  const path = fixture(canonical.replace("## 正文", "<!--\n" + frame("2") + "-->\n\n## 正文"));
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.some((w: { code: string }) => w.code === "W273")).toBe(true);
});
```

- [ ] **Step 2: Run; expect the first to exit 3 today.**

- [ ] **Step 3: Implement**

In `inventoryCloseNotes`, compute once:

```ts
const bodyRanges = bodyBlocks(ledger).map(({ line, end }) => ({ start: line, end }));
const inBody = (line: number) => bodyRanges.some(({ start, end }) => line > start && line <= end);
const fencedExample = (line: number) => inBody(line) && masks.fenced[line - 1];
```

At the top of the per-line loop, after `disputed` handling and before pushing problems:

```ts
if (fencedExample(line) && !appendices.some((a) => line > a.line_start && line <= a.line_end)) continue;
```

Keep comments/rawHtml unexempted.

In `cli.ts`, change both refusal strings to list the candidate's problems:

```ts
const candidateNotes = inventoryCloseNotes(parseLedger(joinDocument(candidateLines, loaded.doc)));
const detail = candidateNotes.problems.map(({ line, id, message }) => `  L${line}${id ? ` #${id}` : ""} ${message}`).join("\n");
return err(`issuemd: refusing to write; close note history would change or its boundaries are ambiguous${detail ? `:\n${detail}` : ""}\n`, 3);
```

- [ ] **Step 4: Run `bun test src/close-note-protection.test.ts src/close-note-cli.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/close-notes.ts src/cli.ts src/close-note-protection.test.ts
git commit -m "fix: treat body-fenced close-note frames as examples (dogfood #187)"
```

---

### Task 5: Note validation and bare-label hints (#184, #185, #188)

**Files:**
- Modify: `src/ledger-edit.ts` (add `bareLabelHint` near `criteriaLabelHint`, line ~312)
- Modify: `src/cli.ts` (`cmdNarrow` inner check ~2929-2934; `criteriaAliasWriteHint` ~1638; `cmdClose` missing-criteria messages ~2061/2081; open-item message ~1997; `cmdBody` post-write hints ~2843)
- Test: `src/note-rules.test.ts`, new `src/bare-label.test.ts`, `src/open-criteria.test.ts` (append)

**Interfaces:**
- Produces: `export function bareLabelHint(lines: string[], offset = 0): { line: number; label: string } | undefined`.

- [ ] **Step 1: Write failing tests**

```ts
test("narrow names the offending note line", async () => {
  const result = await run(["narrow", path, "2", "--criteria", "x", "--note-file", innerLabelFile]);
  expect(result.code).toBe(2);
  expect(result.stderr).toMatch(/at input L2/);
  expect(result.stderr).toContain("根因");
});

test("a plain un-bolded 验收判据 line is named on new and close", async () => {
  writeFileSync(join(dir, "bare.md"), "现象\n\n正文。\n\n验收判据\n\n1. 甲。\n2. 乙。\n");
  const created = await run(["new", path, "--title", "bare", "--body-file", join(dir, "bare.md")]);
  expect(created.code).toBe(0);
  expect(created.stderr).toMatch(/L\d+: '验收判据' is plain text/);
  const closed = await run(["close", path, "21", "--criteria-from-body"]);
  expect(closed.code).toBe(2);
  expect(closed.stderr).toMatch(/L\d+: make '验收判据' bold/);
});

test("open-item close refusal leads with the executable command", async () => {
  const result = await run(["close", path, "2", "--criteria", "1. x"]);
  expect(result.code).toBe(2);
  expect(result.stderr.split("\n")[0]).toContain("--status");
});
```

- [ ] **Step 2: Run; expect all three to fail.**

- [ ] **Step 3: Implement**

`bareLabelHint`:

```ts
const BARE_LABELS = new Set(["验收判据", "判据", "现象", "根因", "期望"]);
export function bareLabelHint(lines: string[], offset = 0): { line: number; label: string } | undefined {
  const fenced = fencedLines(lines, true);
  const visibility = bodyVisibility(lines, fenced);
  const LIST = /^[ \t]*(?:\d{1,9}[.)]|[-*+])[ \t]+\S/u;
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i] || visibility.hidden[i]) continue;
    const text = visibility.text[i]!.trim();
    if (!BARE_LABELS.has(text)) continue;
    let next = i + 1;
    while (next < lines.length && (visibility.hidden[next] || visibility.text[next]!.trim() === "")) next++;
    if (next < lines.length && !fenced[next] && LIST.test(visibility.text[next]!)) {
      return { line: i + 1 + offset, label: text };
    }
  }
  return undefined;
}
```

`cmdNarrow`: replace the boolean `inner` scan with a find that returns `{line, kind}`; message: `` `issuemd narrow: --note has a ${kind} at input L${line}: '${snippet}'; only its first line may be a **label**\n` ``.

`criteriaAliasWriteHint`: when `criteriaLabelHint` returns undefined (no alias at all), call `bareLabelHint(bodyLines, block.line - 1)` and emit `W261: … L…: '验收判据' is plain text; write **验收判据** so `close` can promote it`.

`cmdBody`: after a successful append/replacement, when `bareLabelHint(candidateBody)` matches the id, append the same note line to `stderr`.

`cmdClose` missing criteria messages: if `bareLabelHint(bodyText, block.line - 1)` matches, replace the generic hint with `` `${bare.line}: make '${bare.label}' bold (**验收判据**) so close can promote it; ` ``.

`cmdClose` open-item refusal: first sentence becomes `` `issuemd close: #${idText} is open; to close it with supplied criteria pass --status S explicitly. ` `` then `` `To only edit its criteria without closing, use 'issuemd criteria FILE ID --criteria TEXT'.\n` ``.

- [ ] **Step 4: Run `bun test src/note-rules.test.ts src/bare-label.test.ts src/open-criteria.test.ts src/narrow.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/ledger-edit.ts src/cli.ts src/bare-label.test.ts src/note-rules.test.ts src/open-criteria.test.ts
git commit -m "fix: name offending note lines and bare criteria labels (dogfood #184/#185/#188)"
```

---

### Task 6: `preamble` in body read views (#180)

**Files:**
- Modify: `src/ledger-read.ts` (`IssueView` type ~line 660; `withBody` ~441; `viewIssue` ~732)
- Test: new `src/preamble.test.ts`

**Interfaces:**
- Produces: `IssueView.preamble?: string` and `IssueView.preambleLines?: string[]`; `ListedIssue` gains the same optional two fields.

- [ ] **Step 1: Write failing tests**

```ts
test("show --json exposes text before the first label, without the heading", async () => {
  const path = await issueWithBody("preface one\n\nsecond paragraph\n\n**现象**：x\n\n**验收判据**：y\n");
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preambleLines).toEqual(["preface one", "", "second paragraph"]);
  expect(view.preamble).toBe("preface one\n\nsecond paragraph");
});

test("no preamble field when the body opens with a label, and list --with-body agrees", async () => {
  const path = await issueWithBody("**现象**：x\n\n**验收判据**：y\n");
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preamble).toBeUndefined();
  const listed = JSON.parse((await run(["list", path, "--json", "--with-body"])).stdout);
  const row = listed.issues.find((i: { ids: string[] }) => i.ids.includes("21"));
  expect(row.preamble).toBeUndefined();
});
```

- [ ] **Step 2: Run; expect `undefined` failures.**

- [ ] **Step 3: Implement**

Helper in `ledger-read.ts`:

```ts
function preambleOf(bodyLines: string[], sourceBlocks: { line: number }[]): { preamble: string; preambleLines: string[] } | undefined {
  const first = sourceBlocks[0]?.line ?? bodyLines.length + 1;
  const raw = bodyLines.slice(1, Math.max(1, first - 1));
  let start = 0; while (start < raw.length && raw[start]!.trim() === "") start++;
  let end = raw.length; while (end > start && raw[end - 1]!.trim() === "") end--;
  const lines = raw.slice(start, end);
  if (lines.length === 0) return undefined;
  return { preamble: lines.join("\n"), preambleLines: lines };
}
```

Call it in both `withBody` and `viewIssue` where `sourceBlocks` already exists, and spread into the output object. Both call sites operate on `bodyLines` that start at the heading, which is why slice starts at 1.

- [ ] **Step 4: Run `bun test src/preamble.test.ts src/read-contract.test.ts src/ledger-search.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/ledger-read.ts src/preamble.test.ts
git commit -m "feat: expose body preamble in JSON views (dogfood #180)"
```

---

### Task 7: `find` reports its scan scope (#181)

**Files:**
- Modify: `src/ledger-search.ts` (add `findScope`; reuse `sourceRanges`)
- Modify: `src/cli.ts` (`cmdFind` ~551-569)
- Test: `src/ledger-search.test.ts` (append)

**Interfaces:**
- Produces: `export type FindScope = { summaries: number; criteria: number; bodies: number; archives: number; archivesSkipped: number; complete: boolean }` and `export function findScope(ledger: Ledger): FindScope`.

- [ ] **Step 1: Write failing tests**

```ts
test("find --json reports what it scanned and whether anything was skipped", async () => {
  const path = fixture(canonical);
  const listed = JSON.parse((await run(["list", path, "--json"])).stdout);
  const result = JSON.parse((await run(["find", path, "zzz-not-there", "--json"])).stdout);
  expect(result.matches).toEqual([]);
  expect(result.scope.summaries).toBe(listed.rowCount);
  expect(result.scope.criteria).toBeGreaterThan(0);
  expect(result.scope.bodies).toBeGreaterThan(0);
  expect(result.scope.complete).toBe(true);
});

test("text zero-match output names the scan scope and keeps exit 0", async () => {
  const result = await run(["find", fixture(canonical), "zzz-not-there"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toMatch(/^\(no matches; scanned \d+ rows, \d+ bodies, \d+ archives/);
});
```

(Use the fixture's real counts; read them from `list --json` in the test if simpler.)

- [ ] **Step 2: Run; expect `scope` undefined.**

- [ ] **Step 3: Implement**

`findScope` mirrors `sourceRanges`: count ranges with `where === "body" && id` → bodies; `where === "archive" && id` → archives; `archiveInventory(ledger).archives.length - archives` → archivesSkipped; `rows.open.length` → summaries; `rows.closed.length` → criteria; `complete = unreadable.length === 0 && archivesSkipped === 0 && tableRange(ledger, "open") != null && tableRange(ledger, "closed") != null`.

`cmdFind`: add `scope: findScope(ledger)` to the JSON object; text zero-match becomes `` `(no matches; scanned ${scope.summaries + scope.criteria} rows, ${scope.bodies} bodies, ${scope.archives} archives, skipped ${scope.archivesSkipped})\n` ``.

- [ ] **Step 4: Run `bun test src/ledger-search.test.ts src/search-diagnostics.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/ledger-search.ts src/cli.ts src/ledger-search.test.ts
git commit -m "feat: report find scan scope on zero matches (dogfood #181)"
```

---

### Task 8: `new` explains a skipped id (#171)

**Files:**
- Modify: `src/cli.ts` (`cmdNew` allocation loop ~1717-1725; explicit refusal ~1805)
- Test: `src/new-self-reference.test.ts` (append)

**Interfaces:**
- Consumes: `proseReservations` map already built in `cmdNew`.

- [ ] **Step 1: Write failing tests**

```ts
test("default allocation names the prose id it stepped over", async () => {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", body("**现象**：见本台账 #21 的做法。\n\n**验收判据**：1. works\n")])).code).toBe(0);
  const created = await run(["new", path, "--title", "next", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("22");
  expect(created.stderr).toContain("skipped #21");
  expect(created.stderr).toContain("L");
});

test("the explicit refusal names the reference line", async () => {
  const path = fixture(canonical);
  await run(["body", path, "2", "--body-file", body("**现象**：见本台账 #21 的做法。\n\n**验收判据**：1. works\n")]);
  const refused = await run(["new", path, "--id", "21", "--title", "reserved", "--body-file", body("**现象**：x\n\n**验收判据**：1. works\n")]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("reserved by a prose reference at L");
});
```

- [ ] **Step 2: Run; expect missing text.**

- [ ] **Step 3: Implement**

During allocation, collect `const skipped: { id: string; line?: number }[] = []`; on each prose hit push `proseReservations.get(String(next))`; on a cited span push `{ id: \`${next}–${span.end}\` }` once and jump. After the loop, build one note:

```ts
const skipNote = skipped.length === 0 ? "" :
  skipped.length === 1
    ? `note: skipped #${skipped[0]!.id}${skipped[0]!.line ? ` (reserved by a prose reference at L${skipped[0]!.line})` : " (reserved by a cited table)"}; filed #${idText}\n`
    : `note: skipped ${skipped.map((s) => `#${s.id}`).join(", ")}; filed #${idText}\n`;
```

Append to the success `stderr` (both dry-run and real write). Explicit refusal message gains the line number and quotes the reference text: `` `issuemd new: id ${idText} is reserved by a prose reference at L${reference.line} ('${ledger.lines[reference.line - 1]!.trim()}'); nothing written. Register it by removing that reference, or file under a different id\n` ``.

- [ ] **Step 4: Run `bun test src/new-self-reference.test.ts src/reference-ceiling.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts src/new-self-reference.test.ts
git commit -m "fix: explain ids skipped by prose references (dogfood #171)"
```

---

### Task 9: Merge a list into an empty canonical block (#176)

**Files:**
- Modify: `src/ledger-edit.ts` (`mergeNearbyCriteria` ~1117-1145; `criteriaLabelHint` ~312)
- Test: `src/merge-nearby.test.ts` (append)

**Interfaces:**
- Produces: `mergeNearbyCriteria` accepts zero non-empty canonicals when exactly one empty `验收判据` block exists; return type unchanged.

- [ ] **Step 1: Write failing tests**

```ts
test("a supplement list folds into an empty canonical block", async () => {
  const path = await issueWithBody("**现象**：x\n\n**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n2. 乙。\n");
  const preview = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("+1. 甲。");
  const snapshot = /snapshot: (\w+)/.exec(preview.stderr)![1]!;
  expect((await run(["sync", path, "--merge-nearby", "--if-unchanged", snapshot])).code).toBe(0);
  const closed = await run(["close", path, "21", "--status", "已修"]);
  expect(closed.code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
});

test("an empty canonical with a prose supplement is still refused by name", async () => {
  const path = await issueWithBody("**验收判据**：\n\n**补充判据**：这只是一句话。\n");
  const result = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toMatch(/补充判据.*L\d+/);
});
```

- [ ] **Step 2: Run; expect the first to fail with "has no non-empty **验收判据** block".**

- [ ] **Step 3: Implement**

Replace the canonical selection:

```ts
const canonicalAll = blocks.filter(({ label }) => label === "验收判据");
const canonicalBlocks = canonicalAll.filter(({ text }) => text !== "");
const emptyCanonical = canonicalAll.find(({ text }) => text === "");
if (canonicalBlocks.length > 1) return { error: "has more than one **验收判据** block" };
if (canonicalBlocks.length === 0 && !emptyCanonical) return { error: "has no non-empty **验收判据** block" };
const canonical = canonicalBlocks[0] ?? emptyCanonical!;
```

Everything downstream already works from `canonical`; the only extra case is that `criteriaItemsFromBlock(canonical.lines)` is `[]`, so additions are the supplement's items.

`criteriaLabelHint`: before the alias scan, when an empty `验收判据` exists and a later non-empty supplement list exists, return `{ line: supplement.line, message: \`L${line}: merge **${supplement.label}** into the empty **验收判据** with 'issuemd sync FILE --merge-nearby'\` }`.

- [ ] **Step 4: Run `bun test src/merge-nearby.test.ts src/criteria-pointers.test.ts src/criteria-boundaries.test.ts`.**

- [ ] **Step 5: Commit**

```bash
git add src/ledger-edit.ts src/merge-nearby.test.ts
git commit -m "feat: merge supplements into an empty canonical block (dogfood #176)"
```

---

### Task 10: Write-command `--json` envelope (#164)

**Files:**
- Modify: `src/cli.ts` (`CliResult` type ~258; `commit` ~1037-1197; `run()` dispatch ~357-430; `COMMANDS` for write verbs ~123-135; `cmdClose` plan attach; `cmdAdopt` meta)
- Test: new `src/write-json.test.ts`; update `src/dogfood.test.ts` (#13/#14 block)

**Interfaces:**
- Produces: `CliResult.meta?: WriteMeta`; `export type WriteMeta`; wrapper `jsonWriteResult(command, result): CliResult`.

- [ ] **Step 1: Write failing tests**

```ts
test("a write command returns one JSON object with a chainable snapshot", async () => {
  const path = await canonicalCopy();
  const first = await run(["body", path, "2", "--append", "--json", "--body-file", body("note one\n")]);
  expect(first.code).toBe(0);
  expect(first.stderr).toBe("");
  const json = JSON.parse(first.stdout);
  expect(json).toMatchObject({ ok: true, code: 0, command: "body", id: "2", dryRun: false });
  expect(typeof json.snapshot).toBe("string");
  const second = await run(["body", path, "2", "--append", "--if-unchanged", json.snapshot, "--json", "--body-file", body("note two\n")]);
  expect(second.code).toBe(0);
});

test("a failing write still emits JSON and keeps its exit code", async () => {
  const path = await canonicalCopy();
  const missing = await run(["close", path, "999", "--json"]);
  expect(missing.code).toBe(1);
  expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, code: 1, command: "close" });
  const usage = await run(["close", path, "2", "--criteria", "x", "--json"]);
  expect(usage.code).toBe(2);
  expect(JSON.parse(usage.stdout).ok).toBe(false);
});

test("a close-note dry run exposes the plan token", async () => {
  const path = await canonicalCopy();
  const preview = await run(["close", path, "2", "--note", "r", "--dry-run", "--json"]);
  const json = JSON.parse(preview.stdout);
  expect(json.plan).toMatch(/^v1:[0-9a-f]{64}$/);
  const applied = await run(["close", path, "2", "--note", "r", "--if-plan", json.plan, "--json"]);
  expect(applied.code).toBe(0);
});

test("new --json still prints the assigned id in the envelope", async () => {
  const path = await canonicalCopy();
  const json = JSON.parse((await run(["new", path, "--title", "json probe", "--json"])).stdout);
  expect(json.id).toBe("21");
  expect(json.ok).toBe(true);
});
```

Update `dogfood.test.ts` #13/#14: remove `["new", …, "--json"]` and `["close", …, "--json"]` from the stray-option loop; assert instead that `show`/`list` mismatched options still exit 2, and that `close --help` **does** contain `--json`.

- [ ] **Step 2: Run; expect exit 2 "not supported by".**

- [ ] **Step 3: Implement**

Add to `CliResult`:

```ts
export type WriteMeta = {
  id?: string; dryRun: boolean; snapshot: string;
  diff?: string; receipt?: string; report?: string; plan?: string;
  warnings: Diagnostic[];
};
export type CliResult = { code: number; stdout: string; stderr: string; rawStdout?: true; meta?: WriteMeta };
```

`commit` fills `meta` on dry-run (`snapshot: loaded.snapshot`, `diff`, `report`, `receipt`, `warnings: introduced`, `dryRun: true`), on success (`snapshot: snapshotOf(content)`, `receipt`, `report`, `warnings: introduced`, `dryRun:false`), on no-op (`snapshot: loaded.snapshot`, `warnings: []`). Failure paths leave `meta` absent.

Add `"json"` to `COMMANDS` options for: new, close, reopen, status, rename, body, criteria, narrow, priority, split, prune, sync, adopt, limits. Add the `json` parse option (already exists for read commands; it is a shared boolean).

In `run()`, replace the direct `return cmdX(...)` dispatch with:

```ts
const WRITE_COMMANDS = new Set(["new","close","reopen","status","rename","body","criteria","narrow","priority","split","prune","sync","adopt","limits"]);
const result = dispatch(head, positionals.slice(1), values);
return WRITE_COMMANDS.has(head) && values.json ? jsonWriteResult(head as string, values.id, result) : result;
```

`jsonWriteResult`:

```ts
function jsonWriteResult(command: string, id: string | undefined, result: CliResult): CliResult {
  const base = { ok: result.code === 0, code: result.code, command, message: result.stderr };
  const body = result.meta
    ? { ...base, ...(result.meta.id ?? id ? { id: result.meta.id ?? id } : {}), dryRun: result.meta.dryRun, snapshot: result.meta.snapshot,
        ...(result.meta.receipt ? { receipt: result.meta.receipt } : {}), ...(result.meta.report ? { report: result.meta.report } : {}),
        ...(result.meta.plan ? { plan: result.meta.plan } : {}), ...(result.meta.diff ? { diff: result.meta.diff } : {}),
        warnings: result.meta.warnings }
    : { ...base, ...(result.stdout && result.code === 0 ? { stdout: result.stdout } : {}) };
  return { code: result.code, stdout: JSON.stringify(body) + "\n", stderr: result.code === 0 ? "" : result.stderr };
}
```

`cmdClose`: after the successful open-close `commit`, attach `plan` when `v["dry-run"]` and `note` (move the existing `plan` variable into `meta`; text mode keeps printing it in `report`). `cmdNew`: attach `id` to meta (`{...result.meta, id: idText}`). `cmdAdopt`: build a `meta` with `snapshot: snapshotOf(target)` and `dryRun: !!v["dry-run"]`.

- [ ] **Step 4: Run `bun test src/write-json.test.ts src/dogfood.test.ts src/cli-write.test.ts`; then `npm run typecheck`.**

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts src/write-json.test.ts src/dogfood.test.ts
git commit -m "feat: machine-readable JSON receipts for write commands (dogfood #164)"
```

---

### Task 11: Docs, spec sync, and ledger verification

**Files:**
- Modify: `skills/issuemd/SKILL.md` (find exit codes, write `--json`, closed `close --note`, close body notice, bare-label hint, preamble fields, merge-nearby empty canonical, new skip note)
- Modify: `docs/spec.md` (same contracts)
- Modify: `docs/superpowers/specs/2026-11-30-write-safety-and-read-truth-design.md` (record the parseArgs-throw exception and the `message` field)
- Test: `src/dogfood.test.ts` doc assertions if any

- [ ] **Step 1: Update SKILL/spec**

Add: `find` zero-match exit 0 and `scope`; write verbs `--json` (`ok/code/command/id/dryRun/snapshot/receipt/report/plan/diff/warnings/message`, exit 1 included, parseArgs errors stay text); closed `close --note`; close body notice; `preamble`/`preambleLines`; `sync --merge-nearby` empty canonical; `new` skip note.

- [ ] **Step 2: Run `npm run typecheck && npm test`** — expect all green.

- [ ] **Step 3: Read-only verification on the two real ledgers**

```bash
for f in /Users/biran/code/skills/orca/issuemd_dogfooding/issue-20261124.md /Users/biran/code/skills/orca/cafe_dogfooding/issue-20261119.md; do
  [ -f "$f" ] || continue
  before=$(shasum -a 256 "$f" | cut -d' ' -f1)
  node dist/bin/issuemd.js check "$f" --json | jq '{errors: (.errors|length), w202: ([.warnings[]|select(.code=="W202")]|length)}'
  after=$(shasum -a 256 "$f" | cut -d' ' -f1)
  [ "$before" = "$after" ] && echo "unchanged $f"
done
```

Expected: dogfood W202 drops from 10 to 0; both files unchanged.

- [ ] **Step 4: Commit**

```bash
git add skills/issuemd/SKILL.md docs/spec.md docs/superpowers/specs/2026-11-30-write-safety-and-read-truth-design.md
git commit -m "docs: record write receipts and read-view contracts"
```

---

### Task 12: Handoff and integration

- [ ] **Step 1: Update `docs/handoff/handoff.md`** with a new 第三十三轮 section (what shipped, behaviour changes, verification numbers, what remains: #158/#159/#161/#155 implementation), without pinning a commit hash.
- [ ] **Step 2: `npm run typecheck && npm test && npm run build`.**
- [ ] **Step 3: Fast-forward merge to `main`, delete the feature branch, push to `origin main` (this session's temporary authorization).**
- [ ] **Step 4: Post-merge verification:** `git status --short`, `git rev-list --left-right --count origin/main...main`.