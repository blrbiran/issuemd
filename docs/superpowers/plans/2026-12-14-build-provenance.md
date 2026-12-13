# Build provenance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Identify the checkout that actually built the active CLI without inspecting the caller's repository at runtime.

**Architecture:** `scripts/build.mjs` writes a deterministic witness to the output root after comparing two repo-state samples. `src/cli.ts` reads it only to render the version line.

**Tech Stack:** Node 20+, TypeScript, Bun, Git, esbuild.

**Spec:** `docs/superpowers/specs/2026-12-14-english-statuses-and-build-provenance.md`, build provenance.

## Global Constraints

Do not publish or tag; preserve the exported package `VERSION`, unrelated golden cases and frozen oracle inputs. `--from` and no-Git builds report `unknown`. Preserve the existing build-path field.

## Review Focus

- Git metadata from a parent or environment override must not claim ownership of the source copy.
- Copied prebuilt artifacts must not carry a prior witness into the current output.
- Raw source `run` has no staged witness. Golden normalization only applies to a complete version line and preserves the new field shape.

## Task 1: Build and report provenance

- [x] Add a built-bin test in `tests/tools/runtime-dependencies.test.ts`: assert that the reported provenance matches the packaged witness without runtime Git. Check capture separately in controlled clean, dirty, copied and precompiled builds, and pin the normalizer’s field boundaries.
- [x] Use the frozen comparison build to see the missing source clause fail.
- [x] Implement the staged witness and `--version` suffix. Git sampling uses an exact real root, verified HEAD, full porcelain state and no inherited Git overrides. Do not reuse copied metadata.
- [x] Run `node scripts/build.mjs --out .dist-test`, the focused tests, and compare the five `--version` cases in both policies against the frozen comparison build. Only intended version output differences should be accepted into the corpus. Verify the shipped package layout and update the README in the starter cycle.
- [x] Show the diff and commit after verification.
