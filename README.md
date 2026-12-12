# issuemd

A command-line tool for tracking issues in a Markdown file. A table records each issue’s status, open issues have their own body blocks, and closed issues record their acceptance criteria in a separate table. People can read the ledger on GitHub, and scripts and agents can use the same file through the CLI’s JSON output.

`issuemd check` reports structural problems with line numbers. Write commands update the affected parts together, validate the result before replacing the ledger, and preserve its line endings, BOM and file mode.

## Install

Install the published CLI with Node.js 20 or later. `issuemd --version` prints the installed version and build directory. Use the README from the matching [release tag](https://github.com/blrbiran/issuemd/tags) for that version’s commands and library API.

```bash
npm install -g @blrbiran/issuemd
issuemd --version
```

The rest of this README follows `main`. To try its commands before they reach npm, run these commands from a clone of this repository with Node.js 20 or later.

```bash
npm ci
npm run build
npm link
issuemd check fixtures/canonical-clean.md
```

## Quick start

Copy [TEMPLATE.md](TEMPLATE.md) to a new `issues.md` in your project. `new` prints the assigned ID. In this example, the empty template gives the first issue ID `1`.

```bash
issuemd new issues.md --title "Handle empty input"
issuemd criteria issues.md 1 --criteria "Reject empty input."
issuemd list issues.md
issuemd check issues.md
```

Use the ID to read the issue with `show` or append a review note with `body --append`. To provide the body and its `**验收判据**` (acceptance criteria) when creating the issue, pass `new --body-file PATH`. `check` exits `0` when there are no errors. `check --strict` also fails on blocking warnings, and `check --json` exposes the strict result in `strict.ok` and `strict.failures`. See the [diagnostic reference](skills/issuemd/references/check-codes.md).

Before applying a reviewed change, run the write command with `--dry-run`, inspect the diff, then use the printed `next:` command. In JSON output, use `nextCommand` when present. Exit `4` calls for a fresh read or preview. See the [write and concurrency reference](skills/issuemd/references/concurrency.md).

By default, `close` saves prose in a companion `<stem>.archive.md` so `reopen` can restore it. Commit the archive alongside the ledger. Use `--keep-body` to keep the backup in the ledger, including on Windows where archive writes are unavailable. See [closing issues](skills/issuemd/references/new-and-close.md) and [archive and compaction workflows](skills/issuemd/references/compaction.md).

Use `issuemd <command> --help` for its options or browse the [command index](skills/issuemd/references/navigation.md). Use `find --include-expunged` to search verified exports of closed issues. See the [reading reference](skills/issuemd/references/reading.md) for search coverage and JSON output. To bring an older ledger into the supported format, start with `issuemd adopt FILE --dry-run`. See [format and migration](skills/issuemd/references/format-and-adopt.md).

## Library API (0.2.0)

The package exports `query`, `run` and `VERSION`. `query` returns a typed JSON view for `list`, `show`, `counts`, `check` or `find`. `run` takes the same arguments as the CLI and returns `{ code, stdout, stderr }`.

```ts
import { query, run } from "@blrbiran/issuemd";

const listed = await query("list", "issues.md", { closed: true });
if (listed.ok) {
  for (const issue of listed.data.issues) console.log(issue.id, issue.summary);
} else {
  console.error(listed.stderr);
}

const preview = await run(["close", "issues.md", "1", "--criteria-from-body", "--dry-run"]);
console.log(preview.stdout);
console.error(preview.stderr);
```

`query` can return a document with a nonzero exit code. For example, `check` can return a complete validation report and exit `3`. File paths resolve against the caller’s working directory. The library rejects stdin inputs, and a write can block the event loop while waiting for the ledger lock. See the [public declarations](api/issuemd.d.ts.snap) and [concurrency reference](skills/issuemd/references/concurrency.md).

The 0.2.0 API replaces the parser, checker and other low-level exports from 0.1.0. Use `query` for the CLI’s structured read views and `run` for writes or flags outside `query`’s typed options.

## Design and development

Status lives in the table, counts are computed on demand, and the current acceptance criteria live in the open body or the closed table. For the original ledger examples and design decisions, see the [specification](docs/spec.md), [decision records](docs/adr/) and [glossary](GLOSSARY.md).

The development package includes the template and the [agent skill](skills/issuemd/SKILL.md) with its command references. Install the `skills/issuemd/` directory in your agent’s skills directory to give it the ledger workflow.

With Bun available, run `npm test` for the test suite and `npm run golden` for the recorded CLI contracts. Tests build into `.dist-test/`. Run `npm run build` to refresh the `dist/` used by a linked CLI.

## License

issuemd is distributed under the [MIT License](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for attribution and terms for code derived from `lilmd`.