# Read-Path Single-Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `check` read the archive once (W288 from frame metadata) and hash payloads by byte span, and make `find` produce archive hits from the single verification scan.

**Architecture:** W288's `equalsOpenBody` uses frame metadata plus a ledger-slice hash, but only for the streaming source; the materialized public-API path keeps exact payload comparison. The fd cursor gains a payload digest over raw line bytes bounded to the payload window. `find` stages hits in the scan observer and assembles them in `consume` from `manifest.frames` through a Map index.

**Tech Stack:** TypeScript, Node 20+, Bun, the repo's `work-count` and `refactor-probe` harnesses.

**Spec:** [Read-path single-pass design](../specs/2026-12-06-issuemd-286-read-path-single-pass-design.md)

## Global Constraints

- Preserve every diagnostic code, message, order, exit code, `--json` field and written byte of `check` and `find`.
- Package-root declaration closure is byte-frozen (29 emitted `.d.ts` modules). New cross-module helpers must be `@internal`; never add fields to `PayloadObserver`, `FrameMeta`, `ArchiveCursor`, `CheckFrameSource`, `ArchiveManifest`.
- No new stage names that change existing counts; `archive-frame-payload`, `archive-selected-byte-compare`, `archive-buffered-scan` semantics unchanged. New stage names are allowed.
- TypeScript only; zero runtime dependencies; no archive/ledger format change; no `.idx`.
- Test command: `bun test <files>` after `node scripts/build.mjs --out .dist-test`; typecheck `npm run typecheck`; full suite `TZ=UTC npm test`.

## Review Focus

- Materialized `checkLedger(src, file, { archive })` callers passing a hand-mutated payload must keep today's result (S1 must not hash-compare there).
- A body line containing a lone surrogate (`"\ud800"`) must not make W288 claim a frame equals the body (S1 scope).
- The closing fence and end marker must never enter the payload digest (S2 window).
- A frame damaged mid-payload then recovered via rewind must not leak bytes into the next frame's digest (S2 reset).
- `find` must still return ledger-only results with `scope.archiveFileSkipped` when the archive changes after the scan (E130 from the post-consume stat check).

---

### Task 1: Payload digest over raw cursor bytes (S2)

**Files:**
- Modify: `src/archive-file-lines.ts` (`ArchiveFileLines`)
- Modify: `src/archive-file.ts` (`readFrame`, `ArchiveCursor` usage)
- Test: `src/archive-file-lines.test.ts` (create if absent), `src/archive-publish.test.ts`

**Interfaces:**
- Produces: `ArchiveFileLines.beginPayloadDigest(): void`, `ArchiveFileLines.endPayloadDigest(): string` (public methods on the class, not on `ArchiveCursor`; they do not appear in `archive-file-lines.d.ts` because the module emits no declarations beyond `archive-file.ts`'s imports — verify with `scripts/refactor-probe.mjs declarations`).

- [ ] **Step 1: Write the failing test**

In a new `src/archive-file-lines.test.ts` (or extend `src/archive-file.test.ts` if that is where `ArchiveFileLines` is exercised):

```ts
test("payload digest hashes only payload lines, matching payloadSha", () => {
  const payload = ["line with 中文", "", "tail"];
  const raw = Buffer.from(payload.join("\n"));
  writeFileSync(path, raw);
  const fd = openSync(path, "r");
  try {
    const cursor = new ArchiveFileLines(fd, raw.length);
    cursor.beginPayloadDigest();
    for (let i = 0; i < payload.length; i++) cursor.next();
    expect(cursor.endPayloadDigest()).toBe(createHash("sha256").update(payload.join("\n"), "utf8").digest("hex"));
  } finally { closeSync(fd); }
});

test("payload digest restarts cleanly after an aborted window", () => {
  const raw = Buffer.from("garbage\nsecond\n");
  const fd = openSync(path, "r");
  try {
    const cursor = new ArchiveFileLines(fd, raw.length);
    cursor.beginPayloadDigest();
    cursor.next();                    // consumes "garbage" into a digest that is then abandoned
    cursor.beginPayloadDigest();      // must fully reset
    cursor.next();                    // "second"
    expect(cursor.endPayloadDigest()).toBe(createHash("sha256").update("second", "utf8").digest("hex"));
  } finally { closeSync(fd); }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node scripts/build.mjs --out .dist-test && bun test src/archive-file-lines.test.ts`
Expected: FAIL — `beginPayloadDigest is not a function`.

- [ ] **Step 3: Implement the digest on `ArchiveFileLines`**

Add private `digest: ReturnType<typeof createHash> | undefined` and `digestFirst = true`. `beginPayloadDigest()` sets a fresh hash and `digestFirst = true`. `endPayloadDigest()` returns `digest.digest("hex")` and clears it. In `next()`, when a digest is active and a line is returned, `if (!digestFirst) digest.update(NEWLINE)` then `digest.update(isUtf8(bytes) ? bytes : Buffer.from(text, "utf8"))` using the already-computed full line `bytes`; set `digestFirst = false`. Import `isUtf8` from `node:buffer` and `createHash` from `node:crypto`.

- [ ] **Step 4: Wire `readFrame` to the digest, bounded to the payload window**

In `src/archive-file.ts`, narrow with `cursor instanceof ArchiveFileLines`. Start the digest immediately before the payload loop; call `endPayloadDigest()` and use that value in place of the per-line `hash.digest("hex")` **before** reading the closing fence. Keep the existing `collect`/`payloadSha` branch untouched. Guard with `collect === false`.

- [ ] **Step 5: Run the focused suites**

Run: `bun test src/archive-file-lines.test.ts src/archive-publish.test.ts src/archive-file.test.ts src/archive-reader.test.ts`
Expected: PASS, including `archive-frame-payload` counts (3 / 1 / 2) and the 20-bad-frame assertion.

- [ ] **Step 6: Verify declarations unchanged**

Run: `node scripts/refactor-probe.mjs .superpowers/sdd/round58-baseline/build .dist-test declarations`
Expected: exit 0, no diff (the class members must not appear in any emitted `.d.ts`; if `archive-file-lines.d.ts` grows, mark the methods `@internal` or keep them off the exported type).

- [ ] **Step 7: Commit**

```bash
git add src/archive-file-lines.ts src/archive-file.ts src/archive-file-lines.test.ts
git commit -m "perf(issuemd): hash archive payloads by byte span"
```

---

### Task 2: W288 from frame metadata for the streaming source (S1)

**Files:**
- Modify: `src/archive-check-facts.ts` (streaming-source marker + `@internal` predicate)
- Modify: `src/ledger-check.ts` (`frameDiagnostics.equalsOpenBody`)
- Test: `src/round43-unclaimed.test.ts`, `src/ledger-check.test.ts`

**Interfaces:**
- Produces: `@internal isStreamingSource(source: CheckFrameSource): boolean` in `archive-check-facts.ts`.
- Consumes: `payloadSha` from `archive-file.js` (already imported by ledger-check? add if missing).

- [ ] **Step 1: Write the failing test**

In `src/ledger-check.test.ts`, add the materialized-API legs (these must pass both before and after — they pin the scope):

```ts
test("materialized check keeps exact payload comparison for an edited archive", () => {
  const parsed = parseArchive(Buffer.from(makeArchiveText()));
  parsed.frames[0]!.payload = [...parsed.frames[0]!.payload, "hand edited"];
  const report = checkLedger(canonicalWithOpenBody(), "x.md", { archive: { name: "x.archive.md", parsed } });
  // today's result: the frame does NOT equal the body, so no W288 for it
  expect(report.warnings.filter((w) => w.code === "W288")).toHaveLength(0);
});
```

In `src/round43-unclaimed.test.ts`, add a stage-count assertion for the streamed path:

```ts
test("a matching open body is proven without a second payload read", async () => {
  const f = fixture();
  expect((await run(["close", f.path, "2", "--drop-body"])).code).toBe(0);
  // reopen leaves the frame unclaimed; the body now differs -> W288
  expect((await run(["reopen", f.path, "2"])).code).toBe(0);
  let payloads = 0;
  __setTestHook((stage) => { if (stage === "archive-frame-payload") payloads++; });
  const result = await run(["check", f.path, "--json"]);
  // one frame validated during the scan; no equalsOpenBody reload
  expect(payloads).toBe(1);
});
```

- [ ] **Step 2: Run to verify the stage-count test fails**

Run: `node scripts/build.mjs --out .dist-test && bun test src/round43-unclaimed.test.ts`
Expected: FAIL on `payloads` (currently 2: scan + equalsOpenBody load).

- [ ] **Step 3: Add the streaming marker**

In `archive-check-facts.ts`, `const streamingSources = new WeakSet<object>();` add each constructed `source` before returning it from `withArchiveFacts`; export `/** @internal */ export function isStreamingSource(source: CheckFrameSource): boolean { return streamingSources.has(source); }`.

- [ ] **Step 4: Implement `equalsOpenBody`**

```ts
const equalsOpenBody = (frame: FrameHeader) => {
  if (!bodies) { /* build the map as today */ }
  const body = bodies.get(frame.key);
  if (!body || !openId(ledger, frame.key)) return false;
  const length = frame.end - frame.line - 4;
  if (body.end - body.line !== length) return false;
  if (!streaming || !isStreamingSource(streaming)) {
    const payload = source.load(frame, "transient");
    return !!payload && payload.every((line, at) => ledger.lines[body.line + at] === line);
  }
  const sha = bodyHashes.get(frame.key) ?? (() => {
    const value = payloadSha(ledger.lines.slice(body.line, body.end));
    bodyHashes.set(frame.key, value);
    return value;
  })();
  return sha === frame.sha256;
};
```

Cache `bodyHashes` per `frameDiagnostics` call. `streaming` is the `source` argument.

- [ ] **Step 5: Run focused suites**

Run: `bun test src/round43-unclaimed.test.ts src/round43-frame-reuse.test.ts src/archive-check-facts.test.ts src/ledger-check.test.ts src/archive-publish.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/archive-check-facts.ts src/ledger-check.ts src/round43-unclaimed.test.ts src/ledger-check.test.ts
git commit -m "perf(issuemd): prove W288 from frame metadata on the streaming source"
```

---

### Task 3: `find` archive hits from the single scan (S3)

**Files:**
- Modify: `src/ledger-search.ts` (`appendArchiveHits` → `@internal stagedArchiveHits`; export `@internal findColumns`)
- Modify: `src/cli.ts` (`cmdFind`)
- Test: `src/find-output.test.ts`, `src/find-scope.test.ts`, `src/archive-reader.test.ts` (new E130 leg)

**Interfaces:**
- Produces: `@internal stagedArchiveHits(hits: SearchMatch[], ledger: Ledger, pattern: string, allPositions: boolean, frames: readonly { kind: string; key: string; line: number; heading?: string }[], pending: readonly { kind: string; key: string; sha256: string; line: number; index: number; text: string; columns: number[] }[]): void`, `@internal findColumns(...)`.
- Consumes: `withArchiveManifest`'s `observe`.

- [ ] **Step 1: Write the failing test**

In `src/find-scope.test.ts`:

```ts
test("find reads archive payloads only once during the verification scan", async () => {
  // generated archive with one matching frame
  const work = workCount(...);  // use scripts/work-count.mjs against .dist-test
  // assert ledger.archive.md readBytes <= archive size + slack (one pass)
});
```

Simplify to a stage assertion instead of bytes: hook `archive-manifest-read` (1) and assert `archive-frame-payload` equals the frame count, and add the E130 leg in `src/archive-reader.test.ts` modelled on the existing `read --archived` mutation test but running `find`.

- [ ] **Step 2: Run to verify it fails**

Run: `bun test src/find-scope.test.ts`
Expected: FAIL (readBytes ≈ 2× archive size today).

- [ ] **Step 3: Extract the staging function**

Refactor `appendArchiveHits` into `stagedArchiveHits` that consumes `pending` rows and a frame index, keeping owner classification exactly. Export both it and `findColumns` as `@internal`.

- [ ] **Step 4: Rewrite `cmdFind`'s archive branch**

Pass an `observe` that dedups by identity (first valid frame) and pushes hits; `consume` builds a `Map` from `${kind}\0${key}\0${sha256}` to `FrameMeta` and calls `stagedArchiveHits`. Remove `loadPayload`.

- [ ] **Step 5: Run focused suites**

Run: `bun test src/find-output.test.ts src/find-scope.test.ts src/archive-reader.test.ts`
Expected: PASS; the `Array.prototype.find` hook in `find-output.test.ts` still sees zero linear lookups.

- [ ] **Step 6: Verify declarations unchanged**

Run: `node scripts/refactor-probe.mjs .superpowers/sdd/round58-baseline/build .dist-test declarations`

- [ ] **Step 7: Commit**

```bash
git add src/ledger-search.ts src/cli.ts src/find-scope.test.ts src/archive-reader.test.ts
git commit -m "perf(issuemd): assemble find archive hits from the verification scan"
```

---

### Task 4: Full verification and measurement

**Files:** none modified.

- [ ] **Step 1: Typecheck and full suite**

Run: `npm run typecheck && TZ=UTC npm test`

- [ ] **Step 2: Differential against the frozen pre-slice build**

Run: `node scripts/refactor-probe.mjs .superpowers/sdd/round58-baseline/build .dist-test parity`

- [ ] **Step 3: Measure the two fixtures**

Run `scripts/work-count.mjs` and a 5-pair wall-clock loop on `/tmp/probefix` and `/tmp/wcbig/w2` for `check --json` and `find ... --json`; record read bytes, wall clock, CPU, RSS.

- [ ] **Step 4: Real-ledger read-only check**

Run `check --json` on the three real ledgers, diff against `/tmp/recheck/base*.json`, confirm SHA unchanged.

- [ ] **Step 5: Commit the handoff updates**

```bash
git add docs/handoff/handoff.md
git commit -m "docs(issuemd): record round 58 read-path results"
```