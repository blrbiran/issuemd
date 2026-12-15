# CLI Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Repair #366 option/field diagnostics without changing accepted syntax, write safety, or envelopes.

**Architecture:** The strict parse error is classified against normalized parser tokens, then matched against the verb's allowed option names. Existing special recoveries retain precedence. List exposes one body-field vocabulary and handles projection errors at its field-validation boundary.

**Tech Stack:** TypeScript, Node 20+ `parseArgs`, Bun.

**Spec:** `docs/superpowers/specs/2026-12-16-catalog-evaluation-and-cli-recovery-design.md` (#366 section).

## Global Constraints

- Advice only; no new accepted flags or automatic correction. Preserve failures, envelopes, success bytes and no file effects.
- Preserve raw fallback JSON behavior and POSIX/Windows copyability for existing dash-pattern usage.

## Review Focus

- `find` with a pre-existing operand must not suggest replacing the pattern.
- `list --status --open` and `new --title=--body` are values rather than flags.
- The closest globally known option may be unavailable for this verb.
- A tie or multiple unknown tokens cannot be presented as an exact corrected command.
- Keep body-detail siblings when explaining a base field.

### Task 1: Option and field advice

**Files:** `tests/cli/recovery-advice.test.ts`; `src/cli.ts`, `src/cli-preview.ts`, `src/cli-shared.ts`, `src/cli-help.ts`, `src/commands/read.ts`.

**Interfaces:** `nearestMatch(wanted: string, choices: readonly string[]): string | undefined` (bounded exact edit distance, only unique); internal parse-error option recovery consumes actual `parseArgs` token provenance, not source-file paths or shell fragments. `LIST_BODY_FIELDS` is the existing vocabulary, shared for help and validation.

- [ ] Write and run RED with cases: `list --with-bdoy`, `--with-bdoy=value`, `--open`, `--open --status 已修`, `--status --open`, known wrong `--strict`, unrecognized/tied/short or several unknown options, and `--`/attached option-shaped values. `find FILE needle --positons` names `--positions` without replacing `needle`; `find --json - --file` offers a working stdin literal-pattern command; known wrong local option only qualifies when acting as an unambiguous missing pattern. `--body` retains the file/stdin example. With and without body details, base `--fields id,title` and mixed `--fields=title,labelBlocks` explain the existing names and keep useful details; typo `labelBlokcs` names `labelBlocks`; `nope` stays the existing unambiguous vocabulary refusal. Cover text and JSON rc=2 and normal valid argv.
- [ ] Implement three refusal-only seams: true option token identification via normalized permissive tokens and stderr rendering (retain raw envelope); unique verb-aware nearest name and conditional dash-pattern guidance; shared field vocabulary and base-field explanation. Preserve existing unrelated diagnostic strings.
- [ ] Run focused Bun tests and the bundled CLI under Node; `npm run typecheck`; if Node 20 is unavailable report actual runtime. Replay POSIX and simulated Windows golden against untouched default. If reviewed case differences are needed, preserve backup; change only authorized per-case `error` text. Do not replace default without authorization for that candidate.
- [ ] Request independent implementation review. Run final frozen full suite, default golden and growth gate. If the pre-existing replayable-input test recurs, verify the exact error in evidence and do not mask it. Commit path-scoped changes. Integrate after all scoped stages are verified.
