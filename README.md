# issuemd

A CLI for **single-file issue ledgers** — the kind of Markdown where a table holds status, one `### Issue N:` block per open issue holds the root cause, and a closed section holds only the acceptance criteria.

`issuemd check` validates a canonical ledger and reports errors and warnings with line numbers. The other commands read and maintain the same file.

```bash
issuemd check   FILE [--json] [--strict] [--verify-commits]
issuemd list    FILE [--status S] [--priority P] [--closed] [--expand] [--json [--with-body]]
issuemd show    FILE ID [--body-only | [--json] [--label 验收判据]]
issuemd find    FILE PATTERN [--json] [--positions]
issuemd counts  FILE [--json | --markdown]
issuemd read    FILE <H2 heading>

issuemd new     FILE --title T [--id N] [--status S] [--priority P] [--body-file PATH|-] [--allow-duplicate-title]
issuemd close   FILE ID [--status S] [--criteria TEXT | --criteria-from-body | --no-criteria] [--keep-body | --drop-body]
issuemd reopen  FILE ID [--status S] [--allow-duplicate-title]
issuemd status  FILE ID NEW_STATUS
issuemd rename  FILE ID "NEW TITLE" [--allow-duplicate-title]
issuemd body    FILE ID (--body-file PATH|- [--append [--before LABEL]] | --move-evidence LABEL)
issuemd criteria FILE ID --criteria TEXT
issuemd narrow  FILE ID --criteria TEXT [--status S] [--note TEXT | --note-file PATH]
issuemd priority FILE ID P0|P1|P2|P3|""
issuemd split   FILE ID
issuemd prune   FILE ID (--dry-run | --confirm --if-unchanged SNAPSHOT)
issuemd sync    FILE [--guide | --fix-tables | --criteria-labels [--force] | --fix-hashes [--require-complete]]
                      [--titles [--prefer body|table] [--move-progress | --drop-progress]]
issuemd adopt   FILE [--dry-run] [--report PATH]
```

Use `criteria FILE ID --criteria TEXT` to replace an open issue’s acceptance criteria with one Markdown line. To close an open issue with supplied criteria, pass `close FILE ID --status S --criteria TEXT`. For an already closed issue, `close FILE ID --criteria TEXT` corrects the criteria cell.

Every write verb is atomic, keeps the file's BOM, line endings, trailing newline and mode bits, and validates the result before replacing the file: a change that would introduce a new `check` error is refused with exit `3` and nothing is written. `--dry-run` prints a unified diff instead (one hunk per changed region) and a `snapshot` on stderr; `--if-unchanged SNAPSHOT` then applies the write only if nobody changed the file since. `new` prints the id it filed; a write that would leave the bytes identical prints `(no changes)` and exits `0`. A file that is not valid UTF-8, or that mixes LF and CRLF, is refused with exit `2` rather than being silently re-encoded. `close` never drops criteria silently: it promotes the body's `**验收判据**` when the boundary is unambiguous and refuses when there is nothing to record or when multiple criteria blocks, later criteria aliases, or W268 could make it lose criteria. Review and pass complete `--status S --criteria TEXT`, choose `--no-criteria` intentionally, or retain the body with `--keep-body`. `close` also refuses if it would make any existing check error disappear (except the selected issue's own missing-body E102). `sync --titles` requires an explicit preference; choosing the body title also requires `--move-progress` or `--drop-progress` so table wording is preserved or deliberately discarded. `sync --fix-hashes` offers a previewed, atomic way to wrap safe W202 prose occurrences; it skips tables, markup-sensitive spans (including link titles and email autolinks), raw HTML, inline code, and archives. `close --keep-body`/`adopt` write a counted v3 archive so blank lines and literal marker text can be restored exactly; v2 and legacy archives remain readable, and malformed boundaries fail closed with W269.

Use `issuemd body FILE ID --append --body-file PATH|-` to add a note without reading and rewriting the existing body; add `--before LABEL` to insert it before a unique visible label (for example `--before 验收判据`, keeping the criteria unchanged). `issuemd narrow FILE ID --criteria TEXT` replaces the criteria and can move the issue to another open status and insert a dated `**复核记录**` note in one atomic write. `issuemd show FILE ID --body-only` extracts that issue’s own body for editing and passing back to `--body-file`. Successful `rename` runs and previews report each replaced title on stderr. If a new body’s reference table reserves the ID selected by `new`, the command reports the conflicting row and exits `2` before writing.

Each command accepts only its own options (`issuemd <command> --help`); anything else is exit `2`. The exit code is `0` on success, `1` for an unknown issue or empty result, `2` for usage or I/O errors, `3` for validation failures, and `4` when the file changed between read and write (`E130`; re-read and retry). Add `--strict` to fail on warnings; `W201`, `W202`, `W250` and `W264` are advisory and never fail strict (their fixes are mechanical or guarded separately). `--verify-commits` looks up referenced commits in the ledger's Git repository (outside a Git worktree, it warns W263 and skips verification). `issuemd --version` prints the package version and the running build directory.

## Why

Long-lived ledgers drift in three predictable ways. All three were measured on two real ledgers (2.7k and 2.1k lines):

| Drift | Measured |
|---|---|
| Body title vs the table summary | **15 of 15** open issues disagree |
| The same summary stored a third time (closed table) | **60 of 61** disagree |
| A heading that encodes a count (`### 已修（212）`) | actually **211** |

None of these are typos. They are what happens when the same fact is stored more than once and nothing checks it.

The sharper lesson came from reading each ledger's own "how to use" table: one says *"change only the status row; never touch the body"* — and has since accumulated **13 closed issues whose bodies are still there**, growing the file by 40 lines. The other says *"closed? delete the block"* — and has **0 of 16** title mismatches. The two ledgers contradict each other on what closing means, and one of them has already rotted. `issuemd` takes the second direction and makes it an invariant.

It also fixes a rendering bug that no checker noticed: **11 pipe blocks** in a real ledger have no `|---|` separator, so under GFM they are not tables at all — the entire "open issues" section renders as one paragraph of literal `|` characters.

## Install

Node.js 20 or later:

```bash
npm install -g @blrbiran/issuemd
issuemd --help
```

To work on issuemd itself, build and link from this checkout instead:

```bash
npm ci
npm run build
npm link
issuemd list fixtures/canonical-clean.md
issuemd check fixtures/canonical-clean.md
```

With Bun available, run `npm test` to compile into `.dist-test/` and run the tests; it never touches `dist/`, so a linked `issuemd` keeps running the last real build while you test work in progress. `npm run build` (also run by `prepack`) is what updates `dist/`: it compiles into a staging directory and swaps it in, so the linked CLI keeps working during a rebuild, and a type error leaves the previous `dist/` in place. The npm package is [`@blrbiran/issuemd`](https://www.npmjs.com/package/@blrbiran/issuemd).

### As a library

The package exports a small API over the CLI's own contract, with TypeScript declarations:

```ts
import { query, run, VERSION } from "@blrbiran/issuemd";

const listed = await query("list", "docs/issues.md", { closed: true });
if (listed.ok) for (const issue of listed.data.issues) console.log(issue.id, issue.summary);
else console.error(listed.stderr);

const result = await run(["status", "docs/issues.md", "7", "已修", "--dry-run"]);
// { code, stdout, stderr }: the same bytes and exit code as the binary
```

- `run(argv)` runs one CLI command in process: the same previews, apply tokens, exit codes and messages as `issuemd`; stdout ends with a newline whenever the binary prints one.
- `query(command, file, options)` runs `list`, `show`, `counts`, `check` or `find` with `--json` and returns the parsed document (types `ListJson`, `ShowJson`, `CountsJson`, `CheckJson`, `FindJson`) with the exit code and stderr, which keeps the hints that are not in the document (e.g. `list`'s "add --closed"). `ok` says whether a document came back, not whether the ledger is clean: `check` exits 3 with a complete report and an empty `list` exits 1. A failure carries `stderr` and, when the CLI printed one, its `{ ok: false, command, error }` envelope as `error`. The options are the ones that keep the document's shape (`list`: `closed`, `all`, `status`, `priority`; `show`: `id`; `check`: `strict`; `find`: `pattern`); other flags (`--ids-only`, `--with-body`, `--label`, …) go through `run`.
- Relative paths resolve against the host process's working directory; there is no `cwd` option.
- `run` and `query` return promises but can block the host's event loop: a write whose ledger lock another process holds waits for it synchronously, for up to about 2 s, before it gives up with exit 4 (on Windows a replace can retry for up to about 2 s more). Call them off a latency-sensitive thread (a worker or a child process) if that matters.
- The API never reads the host's stdin: a `-` ledger or `--body-file -`/`--criteria-file -`/`--note-file -` is refused with exit 2 and its own message, before the CLI runs. So are the paths that name stdin in those places: `/dev/stdin`, `/dev/fd/0` and `/proc/self/fd/0` (on Windows `CON` and `CONIN$`); a link of your own to one of them is not detected. This is the one place where `run` differs from the binary: the refusal also applies where the CLI would not have read stdin (for example a write verb, which refuses `-` with a different message, or `list - --help`).
- The `ISSUEMD_TEST_*` variables are hooks for issuemd's own tests; keep them out of the host's environment.

0.2.0 replaced the 0.1.0 exports (`parseLedger`, `checkLedger`, `scan`, `viewIssue`, `writeAtomically`, the id helpers, …) with this API: use `query("list" | "show" | "check", …)` for what they read, and `run` for writes.

## Design

- [`/docs/spec.md`](docs/spec.md) — the full specification: measured problems, canonical format, invariants, command surface, implementation plan, acceptance criteria on synthetic fixtures.
- [`/docs/adr/`](docs/adr/) — the decisions that would look arbitrary without context (why no compatibility layer, why closing deletes the body, why the summary equals the body title).
- [`/GLOSSARY.md`](GLOSSARY.md) — the vocabulary: ledger, index, closed table, body block, pipe block, criteria, progress text, drift.
- [`/TEMPLATE.md`](TEMPLATE.md) — an empty ledger that already passes `check`; copy it and run `issuemd new` to start.
- [`/skills/issuemd/SKILL.md`](skills/issuemd/SKILL.md) — the agent-facing skill: a small core loaded whole, plus task references in `skills/issuemd/references/` opened on demand. The whole directory ships inside the npm package (`files` includes `skills/issuemd`) and is droppable into `~/.agents/skills/issuemd/`.

Three principles run through all of them:

1. **Status is stored once.** A body never repeats its status; the table is the only place it exists.
2. **Counts are computed, never stored.** `issuemd counts` prints them; nothing in a heading encodes them.
3. **Criteria is stored once.** In the body while open, in the closed table once closed.

## One format, no compatibility layer

Earlier editions of the ledgers need conversion before running `check`. `issuemd adopt FILE --dry-run --report decisions.md` previews the mechanical changes — merging a duplicated closed table, stripping `（N）` from headings, adding missing table separators, demoting body `####` to bold labels, moving the bodies of closed issues into the appendix — and writes a report: what it changed, what it kept verbatim, and the semantic defaults it applied (conflicting titles, progress text, statuses inferred from group headings, rows holding several ids) for you to review. It creates the report at a new path and never overwrites an existing file. It keeps every line it does not convert — header prose, notes beside tables, narrative sections, unmapped tables — and refuses to write if any input line would be lost. A ledger that already passes `check` is left untouched. Both shapes it was built for (`fixtures/cafe-shaped.md`, `fixtures/orca-shaped.md`) convert to a ledger whose `check` is clean.

There is exactly one command surface: `issuemd` is a ledger tool, not a general Markdown editor. Reading a section of an ordinary Markdown file is `issuemd read FILE <H2 heading>`, and nothing else.

## Status

P0–P5 are implemented: the Markdown baseline, byte-faithful atomic writes, the canonical parser and `check`, the read views, the ledger write verbs, `adopt`, and the agent skill (now packaged). `new`, `close`, `reopen`, `status`, `rename`, `body`, `priority`, `split` and `sync` all share one gate that re-runs `check` in memory and refuses any change that introduces a new error.

The two hand-written cross-check scripts (`check-issues.mjs`, `verify-facts.mjs`) that predated `check` have been removed. `skills/issuemd/` (SKILL.md and its `references/`), `TEMPLATE.md` and `THIRD_PARTY_NOTICES.md` ship in the npm package; `files` is `dist` plus those three entries, and `build` produces a fresh `dist` (staged, then swapped in) so a deleted source can't linger in the tarball.

## License

issuemd uses MIT for its own code — see `LICENSE`. The Markdown CLI baseline was copied from [`lilmd`](https://github.com/molefrog/lilmd) at `b557b02`; that project ships no license file, so `THIRD_PARTY_NOTICES.md` records the attribution and the MIT terms applied to the derived files (`src/scan.ts`, `src/write.ts`).