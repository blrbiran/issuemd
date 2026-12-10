# Test Layout Finish Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for the layout cutover; keep compaction behavior in a separate change. Steps use checkbox syntax for tracking.

**Goal:** Move all active test suites into domain directories under `tests/` without changing behavior or weakening coverage.

**Architecture:** One exact repository-relative map drives test identity, date-witness continuity and provenance checks. Recalculate relative locations from original syntax nodes, not from the draft produced by regular expressions.

**Tech Stack:** TypeScript AST, Bun/JUnit, Node.js, gzip JSON.

**Spec:** [Previously reviewed test organization design](../specs/2026-12-11-test-organization-design.md), with the user-approved domain-directory amendment in [the session draft](../specs/2026-12-11-session-test-layout-and-compaction-design.md).

## Global Constraints

- No runtime or CLI behavior change, no deleted live test, no re-recorded expectations, and no modifications to real ledgers.
- Development checks are targeted. Reuse a completed full run's JUnit after local integration; no second full suite just to capture inventory.
- Keep golden, simulated Windows and real Windows CI duties. No changes to published declarations.

## Review Focus

- Frozen paths must still actually run (`ISSUEMD_REQUIRE_BASE=1`), not just compile or silently skip.
- Preserve directory URL semantics, template expressions, executable paths and AST-equivalent original fixtures.
- Preserve the witness when new paths sort differently, and don't attribute frozen historical provenance to a different live test.
- An existing live replacement can itself move without rewriting the retired test's historical identity.
- Validate the result before a final integration or push; no retirement to paper over migration failures.

## Tasks

- [x] Record the full old/new map; reject duplicates and ambiguous paths. Use the existing failing focused suite for RED. Rebuild only path changes from the original tree; cover static/dynamic imports, import types, directory URLs, relative URL templates and `import.meta.dir` joins. Run typecheck and the required frozen suites.
- [x] Add inventory file moves and report extraction; verify counts/skips/assertions against the best available comparable baseline. Update live replacement paths and preserve historical identities. Keep the prior date sort key while recording the current witness key.
- [x] Relocate live corpus sources and call sites, plus `retiredLive` / `skippedSources`, in a deterministic transform. Verify identical case IDs, observations, expected values and frozen inputs. Compare the candidates and date witnesses before and after; do not apply retirements.
- [x] Switch package, simulated CI and tooling defaults to `tests/`. Activate a recursive gate that prevents active suites outside the layout or round-number names under it. Test tools, Windows-specific path cases and the affected contract suites.
- [x] Review full staged diff, commit layout independently, integrate locally after passing targeted gates, and use one post-integration full run with JUnit. Keep changes and results in the handoff if verification or later work is blocked.

Verification: 244 file/fixture moves audited; 12 candidate identities unchanged; 7 date witnesses unchanged. The single post-merge UTC run with required frozen baselines recorded 2,775 pass, one skip; historical inventory comparison had zero losses after normalizing four fixture names. Remote CI was not triggered.
