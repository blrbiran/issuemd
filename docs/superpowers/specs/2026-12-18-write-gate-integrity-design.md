# Write gate: refuse what a write breaks, show what it leaves (2026-12-18)

> **Revised after independent review (same day); the implementation follows this section where it differs from the text below.**
> 1. Diagnostic identity is line-free (`diagnosticKey` replaces `L\d+` in messages), so a write that only shifts lines above an existing problem does not report it as new (JSON receipts included).
> 2. The refusal counts per `(code, id)`, not per message: a message that quotes a moving number (W265's highest id) is the same problem.
> 3. The gate never reads the archive, so it refuses only what it computes: W205, W210, W262, W266 (duplicate; a lone hidden one is a fenced example, refused at the input instead), W269, W270, W273 and the archive-free forms of W278 (plus W251–W253, W265, W267, W277 if ever introduced). **W284 is `content`**: a legitimate write can make existing stray text detectable without creating it.
> 4. Marker provenance is checked in the executor, which has the plan's frames and the archive: a new evidence/section marker identity must name a frame this write appends (no parse needed) or one the archive holds (reopen, `body --from-archive`, section restores, the W279 "put the pointer back" repair). No per-verb restored set.
> 5. Text mode prints introduced content warnings as `warning: CODE Lnn: message` (at most five), in `run()`; not W289 (reported by the next check) nor W212 (only under `--allow-duplicate-title`). The two W206-only printers are gone.
> 6. Body input that ends inside an HTML comment or raw HTML block exits 2 on every single-body path and on `body --append --from-manifest` items (input errors are exit 2, as an unclosed fence is).

Dogfood #400, #402, #409 (and the class behind them). Owner decision Q2′ (2026-12-18): classify every diagnostic once; a write is refused when it introduces an error or a structural-integrity warning; content warnings are written but always shown.

## Problem

A reviewed write can succeed (exit 0) and leave a ledger that the next `check --strict` fails, for reasons the write itself introduced:

- #400: `new`/`body --body-file` with an unclosed `<pre>`/`<!--` swallows `## 附录` (W266, W262). The manifest paths refuse the same input; the single-body paths do not.
- #402: body input can inject a live `<!-- issuemd:archived kind=evidence … -->` marker (W278), which the marker guard then protects as if a verb had created it.
- #409: `status … 并入`, `close --status 并入`, and `criteria`/`close --criteria` on a 并入 row write a merge row with no target (W210).

Root causes, both in one place:

1. `gateCandidate` (src/cli-commit.ts) refuses only *new errors*. Non-advisory warnings the candidate introduces go to the `--json` receipt and nowhere else; text mode prints only W206 (`introducedDuplicateNote`).
2. Which warnings fail `--strict` is one hard-coded set (`STRICT_EXEMPT_WARNINGS`); nothing records *why* a warning is non-advisory, so nothing can tell "the write broke the ledger's structure" from "the issue is not finished yet".

Measured (golden corpus replay, instrumented gate, 6,912 write cases): writes introduce non-advisory warnings in 976 cases. 900+ are content warnings that are normal workflow and must stay writable: W261 ×740 (a new issue without criteria yet), W268 ×82, W212 ×58 (explicit `--allow-duplicate-title`), W281 ×52, W206 ×34, W290 ×10. The structural ones are W266 ×8, W262 ×8, W284 ×10, W210 ×1, W278 ×1. Every W284 case was a placement bug (fixed separately: a created 附录 put its auto marker below the frames); every other structural case is a test that writes deliberately broken input, i.e. what this design refuses.

## Design

### One registry of diagnostic classes

`src/diagnostic-classes.ts` (new) maps every code to exactly one class, with a type that requires an entry for every code the code base emits (a test enumerates the codes in `src/` and compares):

| class | meaning | `--strict` | write gate | text-mode write output |
|---|---|---|---|---|
| `error` | the ledger cannot be read as a ledger | fails (exit 3 always) | refuses new ones (unchanged) | — |
| `integrity` | managed structure is broken or content is hidden: a later write or read misreads or refuses | fails | **refuses new ones** | — |
| `content` | the issue text is not finished or not well formed (criteria missing, duplicated, mis-split…) | fails | allowed | **printed** (`warning: CODE …`) |
| `advisory` | informational | does not fail | allowed | not printed (JSON only, as now) |
| `write-only` | reported by a write about its own change, never by `check` (W276, W280) | n/a | unchanged | unchanged |

`isAdvisoryWarning` and `STRICT_EXEMPT_WARNINGS` become projections of the registry (same membership as today: no `--strict` outcome changes).

Initial classification (from §6 of the spec):

- **integrity**: W205 (row has more cells than the header), W210 (merge target missing), W251, W252, W253 (archive copies disagree with the table), W262 (unclosed HTML comment), W265, W267 (malformed preamble markers), W266 (duplicate or hidden 附录), W269 (kept-body envelope invalid), W270 (unclosed fence), W273 (close-note history ambiguous), W277 (archive file damaged), W278 (pointer leads nowhere / unlabelled marker), W284 (stray 附录 text).
- **content**: W206, W212, W220, W221, W225, W240, W260, W261, W263, W268, W281, W289, W290, W291.
- **advisory**: exactly today's `STRICT_EXEMPT_WARNINGS`: W201 W202 W203 W250 W264 W271 W272 W274 W275 W279 W282 W283 W285 W286 W287 W288.
- **write-only**: W276, W280.

Every code keeps its current `--strict` effect.

### The gate rule

In `gateCandidate`, after computing `introducedWarnings` (already counted like errors against the re-checked source, so a pre-existing copy buys exactly one identical candidate copy), refuse when any introduced warning is `integrity`:

```
issuemd: refusing to write; the change would introduce 1 structural problem(s):
  L83 W266: ## 附录 at L83 is hidden inside a fence/comment/HTML block …
```

exit 3, nothing written, same shape and `tolerate` hook as the error refusal (a verb that legitimately changes a structural diagnostic passes `tolerate`, as it does for errors today). The refusal lists the diagnostics with the candidate's line numbers, like the error refusal.

Why exit 3: it is the same family as "the change would introduce N error(s)" (ledger validation), not a usage error.

### Text mode shows the content warnings a write leaves

Text-mode preview and apply print, after the diff/receipt, one line per introduced `content` warning: `warning: CODE Lnn: message` (at most 5, then `… N more (see --json)`). `introducedDuplicateNote` (W206 only) is replaced by this. JSON is unchanged (it already carries every introduced warning).

### Managed markers have a provenance (#402)

The integrity rule refuses a forged marker that leads nowhere (W278), but not one copied from a real pointer elsewhere. The marker guard therefore becomes symmetric: today `lostArchiveMarkers(before, after)` refuses markers a write drops; it also refuses live `archived` markers (kinds the guard tracks: evidence, section) that **appear** in the candidate unless

- the write appends the frame the marker names (`plan.frames` contains `(kind, key, sha16)`), or
- the marker moves: the same `(kind, key, sha16)` was live in the source (a reorder, a body replace that keeps it), or
- it is restored from an archived payload by `reopen`/`body --from-archive` (the verb passes the restored set, as it passes `intoFrames` today).

A marker inside a fence, comment or raw HTML block is text, not a marker, and is unaffected. `docs/spec.md:469` ("正文文件可包含 archive marker 的字面文本") gains: only inside a fence, comment or raw HTML block; a bare one in an open body is a live pointer and body input cannot add one.

### #409 merge rows

No per-verb guard: W210 is `integrity`, so `status X 并入` without a live `#N`, `close --status 并入` without a target, and `criteria`/`close --criteria` replacing a 并入 cell with text that has no live target are refused by the gate. Two message improvements so the refusal says what to do:

- when the refused diagnostic is W210 on a row the write made 并入, the refusal adds: `a 并入 row's criteria cell names its target: pass --criteria "并入 #N"` (close) / `set the target first: issuemd close FILE ID --criteria "并入 #N"` (status on a closed row).
- `criteria`/`close --criteria` that keep a live `#N` on a 并入 row are a valid retarget and pass.

### Input-boundary checks stay where they give better messages

The single-body input normaliser (`normaliseBodyText`) gains the seam check the manifest paths already have: input that ends inside an open comment, raw HTML block, CDATA or processing instruction is refused with exit 2 (`--body-file ends inside an unclosed <pre> opened at input L3`), like an unclosed fence today. The gate is the backstop; the input check names the input line. (With the visibility unification in the companion spec, this check uses the shared line classifier.)

## What does not change

- Errors: same refusal, same exit code.
- `--strict` membership for every code.
- Advisory and write-only warnings: same reporting.
- JSON receipts: `warnings` keeps every introduced non-advisory warning as today.

## Tests

- Registry completeness: every `[EW]\d{3}` literal in `src/` has a class; advisory projection equals the old set byte for byte.
- #400: unclosed `<!--`, `<pre>`, `<script>`, `<style>`, `<textarea>`, `<![CDATA[`, `<?` via `new --body-file`, `body --body-file`, `body --append --body-file`, `body --from-manifest` (replace) → exit 2/3, zero bytes written; closed forms still write; `check --strict` 0.
- #402: a forged evidence marker (sha that leads nowhere, and a copy of another issue's live marker) via the same four paths → refused, zero write; `show --body-only | body --body-file` round trip (existing marker) → `(no changes)`; `body --to-archive`, `--move-evidence`, `body --from-archive`, `reopen` still create/restore markers.
- #409: the three fixtures from the issue → exit 3, zero write, message names the fix; `close --status 并入 --criteria "并入 #3"` writes; `criteria 6 --criteria "并入 #4"` retargets.
- Text mode: a `new` without criteria prints `warning: W261 …` and succeeds.
- Golden: every changed case audited (old vs new build), expected classes: the deliberate-broken-input cases above turn into refusals; text-mode stderr gains `warning:` lines for content warnings.

## Cost

One new module (~100 lines with the table), a ~20-line gate branch, a symmetric marker check (~40 lines), the input seam check (reusing the manifest's), and one printing helper replacing `introducedDuplicateNote`. Perf: the gate already computes `introducedWarnings`; the marker check reuses `inPlaceMarkers` on both parses it already has.
