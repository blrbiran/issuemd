# issuemd

Track issues in `issues.md` alongside your code. Read the tracker on GitHub, review issue updates in Git diffs, and query the same file from scripts or coding agents with `--json`.

**[See an example issues.md](#example-issuesmd)** · [Install the CLI](#install-the-published-cli)

issuemd keeps the Markdown tables and issue bodies in sync. Open issues have a status row and a body. Closing an issue moves its row to the closed table; long acceptance criteria and the body go to a companion file, `<name>.archive.md`, and `issuemd show` reads them. Run `issuemd check` to catch problems such as a title that differs from its table summary. [Example issue ledger](fixtures/example-issues.md)

## For coding agents

Use the skill and references from the checkout that built the CLI, or the matching release tag for an npm installation. Run `issuemd --version` for a current source build and `npm ls -g @blrbiran/issuemd` for the published CLI below. Load the [issuemd skill](skills/issuemd/SKILL.md) before working with a ledger. It routes reads, reviewed writes, and recovery to the relevant command reference.

## Install the published CLI

The published npm package is `0.1.0` and requires Node.js 20 or later with npm. Use the README and skill at tag `v0.1.0` for its commands, template, and library API. [v0.1.0 source and docs](https://github.com/blrbiran/issuemd/tree/v0.1.0) · [All release tags](https://github.com/blrbiran/issuemd/tags)

```bash
npm install -g @blrbiran/issuemd@0.1.0
npm ls -g @blrbiran/issuemd
issuemd --help
```

The version check prints `@blrbiran/issuemd@0.1.0`, and the CLI prints its usage.

Changes on `main` since 0.1.0, including the breaking ones, are collected in the [0.2.0 draft release notes](CHANGELOG.md).

## Quickstart from source

### Example issues.md

From the root of a clone, run these commands in Bash with Node.js 22 or later and npm. The shell function uses this checkout’s build for the session. In the `--version` output, `source` identifies the commit and working-tree state recorded at build time. `dirty` means the build includes or was made alongside local changes; the commit alone does not reproduce it. `unknown` means the build could not establish a Git source.

```bash
npm ci
npm run build
issuemd() { node "$PWD/dist/bin/issuemd.js" "$@"; }
issuemd --version
```

Copy the repository’s demo ledger to a temporary directory. The preview shows issue `3` moving from `Partially Resolved` to `Fixed` with its criterion in the closed table and its body in the appendix.

```bash
demo=$(mktemp -d)
ledger="$demo/issues.md"
cp fixtures/example-issues.md "$ledger"
issuemd list "$ledger" --json
issuemd close "$ledger" 3 --criteria-from-body --keep-body --dry-run
```

The JSON lists open issues `2`, `3`, and `4`. The dry run prints the Markdown diff and a `next:` command with a token for that copy. Run your own printed command to apply it, then run `issuemd list "$ledger" --closed` to see issue `3` and its criterion. `issuemd check "$ledger"` exits `0` with advisories only. [View the ledger](fixtures/example-issues.md)

### Create a ledger from the template

Stay in the clone and start a ledger in a fresh temporary directory: `new --create` lays out the English starter ledger and files the first issue (an existing empty file needs no `--create`). `new` prints `1`, the ID you’ll use in the remaining commands. The starter is English throughout — `## Index`, `## Closed`, `## Details`, `## Appendix`, English status values (`new` and `reopen` default to `Open`, `close` to `Fixed`), English body labels, and English text for everything issuemd writes (archive pointers, close reviews, criteria records). A Chinese title or criteria starts a Chinese ledger instead. Keep the template’s structural Markdown headings. Existing ledgers keep their language: the `<!-- issuemd:statuses:begin english -->` marker declares an English ledger. A ledger started between 2026-12-14 and this release has English statuses but Chinese headings; `check` notes it (W293) and `issuemd adopt FILE --dry-run` previews the English headings. [View the template.](TEMPLATE.md)

```bash
demo=$(mktemp -d)
ledger="$demo/issues.md"
issuemd new "$ledger" --title "Handle empty input" --criteria "Reject empty input." --create
issuemd list "$ledger"
issuemd close "$ledger" 1 --keep-body --dry-run
```

`list` shows issue `1` as open. The close preview shows the proposed move to the closed table and keeps the original body in the ledger’s appendix. Review the diff, then copy and run the command printed after `next:` to apply it. The command includes a token that lets issuemd check the preview is still current.

```bash
issuemd list "$ledger" --closed
issuemd check "$ledger"
```

The closed list now shows issue `1` with status `Fixed` and acceptance criterion `Reject empty input.`. `check` exits `0` and may print an advisory about the body kept in the appendix.

## Working with a shared ledger

- Preview changes with `--dry-run` and apply the printed `next:` command (`nextCommand` in JSON). For one-shot inputs such as process substitution, follow the preview’s instructions to supply the same bytes again. If a preview is stale, the CLI exits `4`. Re-read the ledger and review a fresh preview. [Reviewed writes and concurrency](skills/issuemd/references/concurrency.md)
- Write commands validate the proposed ledger before replacing it and preserve its UTF-8 byte order mark (BOM), line endings and file mode. Use `check --strict` to fail on blocking warnings as well as errors. [Diagnostics and exit codes](skills/issuemd/references/check-codes.md)
- Where archive writes are supported, `close` can store the closed record and its attachments in `<stem>.archive.md`. Track the companion file alongside the ledger when created. `close --keep-body` retains the original body in the appendix and can still write the companion file. A ledger copied without its companion still works: new closes stay in the ledger until the companion is back. On Windows, companion archives are read-only. [Closing issues](skills/issuemd/references/new-and-close.md) · [Closed records](skills/issuemd/references/compaction.md#closed-records)

## Compatibility

A stable 0.2 release reads two ledger formats: the one 0.1.0 wrote, and the 0.2 format of closed records with `<stem>.archive.md`. Formats that only development builds and release candidates wrote (export files, separate archive pointers in the appendix) are readable today without a long-term promise. Move an older ledger once with `issuemd compact FILE --closed-records --dry-run`, then run the printed `next:` command.

## Documentation

- Browse the commands and their options. [Command index](skills/issuemd/references/navigation.md) · [Reading, search, and JSON output](skills/issuemd/references/reading.md)
- Learn the ledger layout or bring an existing Markdown ledger into the supported format. [Format and migration](skills/issuemd/references/format-and-adopt.md) · [Glossary](GLOSSARY.md)
- Call issuemd from TypeScript with `query` and `run`. [Library API for this checkout](docs/library.md)
- Install `skills/issuemd/` in your coding agent’s skills directory to give it the ledger workflow and command references. [Agent skill](skills/issuemd/SKILL.md)

## Development

Install [Bun](https://bun.sh/docs/installation) to run the tests. The tests use `bun:test`, not Vitest. Run `npm test` for the full suite, or build with `node scripts/build.mjs --out .dist-test` and run `bun test tests/close` for a focused suite. Run `npm run golden` after a test build to verify the recorded CLI contracts in `golden/corpus/`. To update intentional differences, use `node scripts/golden.mjs record .dist-test --only ID[,ID…] --out NEW_DIRECTORY`, verify the entire candidate with `node scripts/golden.mjs verify .dist-test --corpus NEW_DIRECTORY`, then review and apply its text diff (including the stream digests in `meta.json`). The recorder does not overwrite the default or re-record retired oracles. Use `npm run build` to refresh the CLI in `dist/`. [Specification](docs/spec.md) · [Architecture decision records](docs/adr/)

## Contributing

Use the contribution guide to set up the development environment, run checks, and prepare a minimal ledger for a bug report. [Contribution guide](CONTRIBUTING.md) · [GitHub issues](https://github.com/blrbiran/issuemd/issues) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security reports](SECURITY.md)

## Team acceptance in Orca Studio

Register the checkout and issue ledger in Studio and import an issue. Its Markdown `验收判据` (acceptance criteria) become candidates for the team to review. Studio tracks verification evidence and the team’s acceptance decision.

## License

issuemd is distributed under the [MIT License](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for attribution and terms for code derived from `lilmd`.
