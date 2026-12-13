# issuemd

Track issues in `issues.md` alongside your code. Read the tracker on GitHub, review issue updates in Git diffs, and query the same file from scripts or coding agents with `--json`.

issuemd keeps the Markdown tables and issue bodies in sync. Open issues have a status row and a body. Closing an issue moves its row and acceptance criteria to the closed table. Run `issuemd check` to catch problems such as a title that differs from its table summary. [Example issue ledger](fixtures/canonical-clean.md)

## For coding agents

Run `issuemd --version` to identify the active build. Use the skill and references from the matching release tag for an npm installation, or from the checkout that built the CLI. Load the [issuemd skill](skills/issuemd/SKILL.md) before working with a ledger. It routes reads, reviewed writes, and recovery to the relevant command reference.

## Install the published CLI

The npm package requires Node.js 20 or later. Use the [release tag matching `issuemd --version`](https://github.com/blrbiran/issuemd/tags) for that version’s commands, template, and library API.

```bash
npm install -g @blrbiran/issuemd
issuemd --version
```

## Quickstart from source

From the root of a clone, run these commands in Bash with Node.js 20 or later. The shell function uses the checkout’s build for this session.

```bash
npm ci
npm run build
issuemd() { node "$PWD/dist/bin/issuemd.js" "$@"; }
issuemd --version
```

Stay in the clone and copy the template into a fresh temporary directory. In this empty ledger, `new` prints `1`, the ID you’ll use in the remaining commands. The template uses Chinese headings and status labels. `未决` means open and `已修` means fixed. Issue titles and criteria can be in English. [View the template.](TEMPLATE.md)

```bash
demo=$(mktemp -d)
ledger="$demo/issues.md"
cp TEMPLATE.md "$ledger"
issuemd new "$ledger" --title "Handle empty input"
issuemd criteria "$ledger" 1 --criteria "Reject empty input."
issuemd list "$ledger"
issuemd close "$ledger" 1 --keep-body --dry-run
```

`list` shows issue `1` as open. The close preview shows the proposed move to the closed table and keeps the original body in the ledger’s appendix. Review the diff, then copy and run the command printed after `next:` to apply it. The command includes a token that lets issuemd check the preview is still current.

```bash
issuemd list "$ledger" --closed
issuemd check "$ledger"
```

The closed list now shows issue `1` as fixed with `Reject empty input.` as its acceptance criterion. `check` exits `0` and may print an advisory about the body kept in the appendix.

## Working with a shared ledger

- Preview changes with `--dry-run` and apply them with the printed `next:` command. JSON previews provide `nextCommand` when there is a change to apply. If a preview is stale, the CLI exits `4`. Read the current ledger and review a fresh preview. [Reviewed writes and concurrency](skills/issuemd/references/concurrency.md)
- Write commands validate the proposed ledger before replacing it and preserve its UTF-8 byte order mark (BOM), line endings and file mode. Use `check --strict` to fail on blocking warnings as well as errors. [Diagnostics and exit codes](skills/issuemd/references/check-codes.md)
- By default, `close` backs up an issue’s prose in a neighboring `<stem>.archive.md` so `reopen` can restore it. Track that file alongside the ledger in Git. On Windows, companion archives are read-only. Use `close --keep-body` to retain the body in the ledger’s appendix. [Closing issues](skills/issuemd/references/new-and-close.md) · [Archive and compaction workflows](skills/issuemd/references/compaction.md#the-archive-file)

## Documentation

- Browse the commands and their options. [Command index](skills/issuemd/references/navigation.md) · [Reading, search, and JSON output](skills/issuemd/references/reading.md)
- Learn the ledger layout or bring an existing Markdown ledger into the supported format. [Format and migration](skills/issuemd/references/format-and-adopt.md) · [Glossary](GLOSSARY.md)
- Call issuemd from TypeScript with `query` and `run`. [Library API for this checkout](docs/library.md)
- Install `skills/issuemd/` in your coding agent’s skills directory to give it the ledger workflow and command references. [Agent skill](skills/issuemd/SKILL.md)

## Development

With Bun available, run `npm test` for the test suite and `npm run golden` to verify the recorded CLI contracts. `npm test` builds into `.dist-test/`. Use `npm run build` to refresh `dist/`. [Specification](docs/spec.md) · [Architecture decision records](docs/adr/)

## License

issuemd is distributed under the [MIT License](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for attribution and terms for code derived from `lilmd`.
