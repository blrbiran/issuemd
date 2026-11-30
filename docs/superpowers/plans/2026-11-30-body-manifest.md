# Atomic Body Manifest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** Preview and commit multiple body replacements from one ledger snapshot in a single atomic write.

**Architecture:** A standalone input module securely captures and validates manifest and body bytes, and produces a deterministic content-bound plan token. The CLI builds a single candidate from non-overlapping source ranges, checks ownership, visibility and preservation, and uses the existing shared commit gate. Close-note protections must already be integrated before manifest writes ship.

**Tech Stack:** TypeScript, Node 20 filesystem/crypto, Bun tests.

**Spec:** `docs/superpowers/specs/2026-11-30-body-manifest-design.md`

## Global Constraints

- External ledgers are read-only. An invalid item or stale plan leaves the whole ledger unchanged.
- Do not follow input symlinks or block on special files; fail safely on unsupported platforms.
- Unselected user content, criteria ownership, archive/note framing, references and visibility must not silently change.

## Review Focus

- An already-unclosed body fence must not swallow an unselected issue.
- A newly introduced raw HTML block cannot hide an untouched section or archive.
- Cross-body reference definitions cannot change unrelated ID reservations.
- A replaced input path or symlink cannot alter the bytes used after preview.
- A failed apply must identify whether the original preview is stale and never partially commit.

### Task 1: Capture and validate immutable manifest inputs

**Files:** Create `src/body-manifest.ts`, `src/body-manifest.test.ts`.

**Interfaces:** Export `captureManifest(path:string, ledgerPath:string): {ledger:{path:string; parentIdentity:string; bytes:Buffer; stat:Stats}; manifestPath:string; manifestParentIdentity:string; manifestBytes:Buffer; items:{id:string; path:string; parentIdentity:string; bytes:Buffer}[]}` or throw a typed input/conflict error; `manifestPlanToken(value:unknown): string` returns `v1:<sha256>` for canonical JSON plan data and rejects non-JSON/ambiguous values. `captureManifest` rejects nonregular inputs, final symlinks, duplicate/invalid JSON keys and IDs, mixed encodings, and aliases; it binds resolved parent paths and stable fd/path identities while reading. All later ledger parsing and snapshot checks derive from the returned ledger capture, not a second read.

- [ ] Add tests for valid ordered items, relative paths, duplicate keys and IDs, invalid UTF-8, BOM, blank/extra fields, paths pointing to the ledger or each other, symlinks and FIFO without hanging. Add a content-bound token determinism test.
- [ ] Run `bun test src/body-manifest.test.ts` and observe missing module failure.
- [ ] Implement strict JSON duplicate-key detection and stable no-follow/nonblocking regular-file capture; ensure any read-race fails safely with conflict information. Keep this task independent of the CLI and candidate write logic.
- [ ] Run focused tests and `npm run typecheck`; obtain independent review before integration.

### Task 2: Build and protect a single candidate

**Files:** Modify `src/body-manifest.ts`, `src/cli.ts`; create `src/body-manifest-candidate.test.ts`.

**Interfaces:** `body FILE --from-manifest MANIFEST --dry-run` emits a diff, per-item effects and `plan: v1:<sha256>`; real apply requires `--if-plan`. The final token binds raw ledger snapshot, manifest/body hashes and paths, ordered IDs, options and post-termination candidate bytes.

- [ ] Write tests for valid two-item replacement, second-item error with no write, duplicate/ambiguous owners, pre-existing unclosed fence masking an issue, added unclosed HTML, cross-body reference definitions, visible/hidden/damaged archives and frozen close notes, EOF/BOM/CRLF and untouched raw bytes.
- [ ] Run focused tests to demonstrate the command is absent and/or candidate validation fails before implementation.
- [ ] Build all replacements from captured bytes against one ledger snapshot, preserve byte ranges outside selected bodies, reparse and validate each target and all untouched regions, references, ID reservations and archive/note inventories; report before/after criteria and warnings.
- [ ] Apply through one existing locked commit; rederive token from captured bytes and final candidate, use exit 4 for stale or no-longer-reconstructable plans, and never mix the standard single-snapshot suggestion with the mandatory manifest plan.
- [ ] Run focused tests, `npm run typecheck`, `npm test`, independent review and three real-ledger read-only hash checks. Document the new command and limitations.
