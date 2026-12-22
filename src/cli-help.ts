/**
 * The command table, its help text and the exit-code footer.
 *
 * `COMMANDS` is the single source of truth for which options each verb
 * accepts; `run` refuses anything else (dogfood #13/#14), and `--help` reads
 * the same table so help cannot drift from the parser (dogfood #207/#232).
 *
 * This is leaf code: it imports the status vocabulary and the strict warning
 * list only, so per-verb adapters can read it without pulling in the write
 * gate.
 */
import { STATUS_CLASSES } from "./statuses.js";
import { STRICT_EXEMPT_WARNINGS } from "./ledger-check.js";

type CommandMode = "read" | "write" | "standalone";
type CommandSpec = { usage: string; options: readonly string[] } & (
  | { mode: "write"; tagId?: true }
  | { mode: Exclude<CommandMode, "write"> | "by-id"; tagId?: never }
);

const LEDGER_PREVIEW = "[--dry-run | --if-unchanged S-I]";
const CLOSE_PREVIEW = "[--dry-run [--archive-patch] | --if-unchanged S-I | --if-plan TOKEN]";

export const COMMANDS = {
  check: { mode: "read", usage: "issuemd check   FILE [--json] [--strict] [--verify-commits]", options: ["json", "strict", "verify-commits"] },
  list: { mode: "read", usage: "issuemd list    FILE [--status S] [--priority P] [--open | --closed | --all] [--expand] [--json [--ids-only | [--relations] [--with-body [--fields LIST|all]]]]", options: ["status", "priority", "open", "closed", "all", "expand", "json", "ids-only", "relations", "with-body", "fields"] },
  show: { mode: "read", usage: "issuemd show    FILE ID [--body-only | --archived | [--json] [--label NAME [--occurrence N] [--archived]]]", options: ["json", "label", "occurrence", "archived", "body-only"] },
  counts: { mode: "read", usage: "issuemd counts  FILE [--json | --markdown]", options: ["json", "markdown"] },
  find: { mode: "read", usage: "issuemd find    FILE PATTERN [--json] [--positions] [--include-expunged]  (a pattern with a leading dash goes after '--': issuemd find FILE -- '-x')", options: ["json", "positions", "include-expunged"] },
  limits: {
    mode: "by-id",
    usage: `issuemd limits  FILE [--body-bytes N] [--body-lines N] [--clear] ${LEDGER_PREVIEW} [--json]\n` +
      "                or: issuemd limits FILE --id ID [--json]",
    options: ["id", "body-bytes", "body-lines", "clear", "dry-run", "if-unchanged", "json"],
  },
  read: { mode: "read", usage: "issuemd read    FILE <H2 heading> | FILE \"TITLE\"|\"### TITLE\" --archived [--occurrence N] | FILE --orphan-section KEY SHA256 [--json]\n" +
    "                or: issuemd read FILE --retired-section KEY SHA256 [--json]", options: ["archived", "occurrence", "orphan-section", "retired-section", "json"] },
  new: { mode: "write", usage: `issuemd new     FILE --title T [--id N] [--status S] [--priority P] [--criteria TEXT | --criteria-file PATH|- | --body-file PATH|- [--allow-empty-body]] [--allow-duplicate-title] [--create] ${LEDGER_PREVIEW} [--json]\n` +
    "                or: issuemd new FILE --from-manifest PATH [--create] (--dry-run | --if-plan TOKEN) [--json]",
  options: ["title", "id", "status", "priority", "criteria", "criteria-file", "body-file", "allow-empty-body", "allow-duplicate-title", "create", "from-manifest", "dry-run", "if-unchanged", "if-plan", "json"] },
  close: { mode: "write", tagId: true, usage: `issuemd close   FILE ID [--status S] [--criteria TEXT | --criteria-file PATH|- [--replace-archived-criteria] | --criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|-] [--supersedes KEY] ${CLOSE_PREVIEW} [--json]\n` +
    "                or: issuemd close FILE ID ID… [--status S] [--criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|- | --notes-manifest PATH | --notes-dir DIR] (--dry-run | --if-unchanged S[-I]) [--json]\n" +
    "                or: issuemd close FILE ID --criteria-to-archive [--summary TEXT | --summary auto | --summary none] (--dry-run | --if-unchanged S-I) [--json]\n" +
    "                or: issuemd close FILE --criteria-manifest PATH (--dry-run | --if-plan TOKEN) [--json]\n" +
    "                or: issuemd close FILE ID --notes-to-archive --keep-latest N (--dry-run | --if-unchanged S-I) [--json]",
  options: ["status", "criteria", "criteria-file", "replace-archived-criteria", "criteria-from-body", "no-criteria", "keep-body", "drop-body", "note", "note-file", "notes-manifest", "notes-dir", "supersedes", "criteria-to-archive", "summary", "criteria-manifest", "notes-to-archive", "keep-latest", "if-plan", "dry-run", "archive-patch", "if-unchanged", "json"] },
  reopen: { mode: "write", tagId: true, usage: `issuemd reopen  FILE ID [--status S] [--allow-duplicate-title] [--skeleton] ${LEDGER_PREVIEW} [--json]`, options: ["status", "allow-duplicate-title", "skeleton", "dry-run", "if-unchanged", "json"] },
  status: { mode: "write", tagId: true, usage: `issuemd status  FILE ID [ID…] NEW_STATUS ${LEDGER_PREVIEW} [--json]`, options: ["dry-run", "if-unchanged", "json"] },
  rename: { mode: "write", tagId: true, usage: `issuemd rename  FILE ID "NEW TITLE" [--allow-duplicate-title] ${LEDGER_PREVIEW} [--json]`, options: ["allow-duplicate-title", "dry-run", "if-unchanged", "json"] },
  body: { mode: "write", tagId: true, usage: "issuemd body    FILE ID (--body-file PATH|- [--append [--before LABEL [--occurrence N]]] | --move-evidence LABEL [--occurrence N]) [--drop-criteria] [--allow-archived-drop] [--dry-run | --if-unchanged TOKEN] [--json]\n" +
    "                or: issuemd body FILE ID --drop-block LABEL [--occurrence N] (--dry-run | --if-unchanged S-I) [--json]\n" +
    "                or: issuemd body FILE ID --relabel \"OLD\" --to \"NEW\" [--occurrence K] (--dry-run | --if-unchanged S) [--json]\n" +
    "                or: issuemd body FILE [--append] --from-manifest PATH (--dry-run | --if-plan TOKEN) [--json]\n" +
    "                or: issuemd body FILE ID --to-archive (--keep-latest N [--keep LABEL …] | --block LABEL … [--occurrence N]) (--dry-run | --if-plan TOKEN | --if-unchanged S-I) [--json]\n" +
    "                or: issuemd body FILE --all-open --to-archive --keep-latest N [--keep LABEL …] (--dry-run | --if-plan TOKEN | --if-unchanged S-I) [--json]\n" +
    "                or: issuemd body FILE ID --from-archive (--dry-run | --if-unchanged S) [--json]",
  options: ["body-file", "from-manifest", "append", "before", "move-evidence", "drop-block", "relabel", "to", "occurrence", "drop-criteria", "allow-archived-drop", "to-archive", "from-archive", "all-open", "keep-latest", "keep", "block", "dry-run", "if-unchanged", "if-plan", "json"] },
  criteria: { mode: "write", tagId: true, usage: "issuemd criteria FILE ID (--criteria TEXT | --criteria-file PATH|-) [--replace-archived-criteria] [--dry-run | --if-unchanged S-I] [--json]\n" +
    "                or: issuemd criteria FILE ID (--add-item TEXT … | --set-item N --item-text TEXT | --remove-item N) (--dry-run | --if-unchanged S-I) [--json]",
    options: ["criteria", "criteria-file", "replace-archived-criteria", "add-item", "set-item", "item-text", "remove-item", "dry-run", "if-unchanged", "json"] },
  narrow: { mode: "write", tagId: true, usage: "issuemd narrow  FILE ID (--criteria TEXT | --criteria-file PATH|-) [--status S] [--note TEXT | --note-file PATH|-] [--dry-run | --if-unchanged S-I] [--json]\n" +
    "                or: issuemd narrow FILE ID (--note TEXT | --note-file PATH|-) [--add-item TEXT …] [--status S] [--dry-run | --if-unchanged S-I] [--json]\n" +
    "                or: issuemd narrow FILE ID (--note TEXT | --note-file PATH|-) --status OPEN (--dry-run | --if-unchanged S-I) [--json]",
    options: ["criteria", "criteria-file", "status", "note", "note-file", "add-item", "dry-run", "if-unchanged", "json"] },
  priority: { mode: "write", tagId: true, usage: `issuemd priority FILE ID [ID…] P0|P1|P2|P3|"" ${LEDGER_PREVIEW} [--json]`, options: ["dry-run", "if-unchanged", "json"] },
  split: { mode: "write", tagId: true, usage: `issuemd split   FILE ID ${LEDGER_PREVIEW} [--json]`, options: ["dry-run", "if-unchanged", "json"] },
  prune: { mode: "write", tagId: true, usage: "issuemd prune   FILE ID [--to-archive] (--dry-run | --confirm --if-unchanged S-I) [--json]", options: ["to-archive", "confirm", "dry-run", "if-unchanged", "json"] },
  expunge: { mode: "write", usage: "issuemd expunge FILE ID [ID…] [--relocate] --to PATH (--dry-run | --if-unchanged S-I) [--json] (records PATH relative to the resolved ledger)", options: ["to", "relocate", "dry-run", "if-unchanged", "json"] },
  sync: { mode: "write", usage: "issuemd sync    FILE [--guide | --fix-tables | --titles [--prefer body|table] [--move-progress | --drop-progress] | --criteria-labels [--force] [--ids ID…] | --merge-nearby [--ids LIST (--dry-run | --if-unchanged S-I)] | --criteria-items [--drop-record ID | --accept-flat ID] [--confirm] | --fix-hashes [--require-complete] | --blank-lines (--dry-run | --if-unchanged S) | --archive-lost (--dry-run | --if-unchanged S) | --expunged [--ids ID[-ID][,ID…]] (--dry-run | --if-unchanged S-I) | --repair-export ID (--dry-run | --if-unchanged S-I)] [--json]" +
    "\n                or: issuemd sync FILE --statuses --add NAME --class open|closed (--dry-run | --if-unchanged S-I) [--json]" +
    "\n                or: issuemd sync FILE --skipped --ids LIST (--dry-run | --if-unchanged S-I) [--json]" +
    "\n                or: issuemd sync FILE --appendix-strays (--dry-run | --if-unchanged S-I) [--json]", options: ["skipped", "statuses", "add", "class", "guide", "fix-tables", "expunged", "ids", "archive-lost", "repair-export", "blank-lines", "appendix-strays", "titles", "criteria-labels", "force", "merge-nearby", "criteria-items", "drop-record", "accept-flat", "confirm", "fix-hashes", "require-complete", "prefer", "move-progress", "drop-progress", "dry-run", "if-unchanged", "json"] },
  section: { mode: "write", usage: "issuemd section FILE \"TITLE\"|\"### TITLE\" (--drop | --to-archive | --from-archive) [--occurrence N] (--dry-run | --if-unchanged SNAPSHOT) [--json]\n" +
    "                or: issuemd section FILE \"### TITLE\" --retire [--occurrence N] (--dry-run | --if-plan TOKEN) [--json]\n" +
    "                or: issuemd section FILE KEY SHA256 --restore-retired (--dry-run | --if-plan TOKEN) [--json]",
    options: ["drop", "to-archive", "from-archive", "occurrence", "retire", "restore-retired", "dry-run", "if-plan", "if-unchanged", "json"] },
  compact: {
    mode: "write",
    usage: "issuemd compact FILE [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …] [--criteria-manifest PATH] [--close-notes keep-latest=N] (--dry-run | --if-plan TOKEN) [--json]\n" +
      "                or: issuemd compact FILE --closed-records [--ids LIST] (--dry-run | --if-plan TOKEN) [--json]",
    options: ["bodies", "keep", "section", "criteria-manifest", "close-notes", "closed-records", "ids", "dry-run", "if-plan", "json"],
  },
  archive: { mode: "write", usage: "issuemd archive FILE --adopt SOURCE (--dry-run | --if-plan TOKEN) [--json]", options: ["adopt", "dry-run", "if-plan", "json"] },
  adopt: { mode: "write", usage: "issuemd adopt   FILE [--status-class NAME=open|closed …] [--dry-run [--report PATH] | --if-unchanged S-I | --report PATH] [--json]", options: ["status-class", "dry-run", "report", "if-unchanged", "json"] },
  relate: { mode: "write", tagId: true, usage: `issuemd relate  FILE ID --depends-on ID [--remove] ${LEDGER_PREVIEW} [--json]`,
    options: ["depends-on", "remove", "dry-run", "if-unchanged", "json"] },
  unlock: { mode: "standalone", usage: "issuemd unlock  FILE (--dry-run | --confirm) [--legacy] [--json]", options: ["dry-run", "confirm", "legacy", "json"] },
} as const satisfies Record<string, CommandSpec>;

type Command = keyof typeof COMMANDS;

const EXIT_CODES =
  "Exit codes: 0 ok, 1 no such issue / empty result, 2 usage or I/O error, 3 ledger validation error,\n" +
  "            4 ledger content changed (E130), or the preview token, file or inputs no longer match (E132)\n" +
  "              — re-read or re-run the dry-run, and retry.";

function commandSpec(command: string): CommandSpec | undefined {
  return Object.hasOwn(COMMANDS, command) ? COMMANDS[command as Command] : undefined;
}

export function acceptsJson(command: string): boolean {
  return commandSpec(command)?.options.includes("json") ?? false;
}

export function commandMode(command: string, hasId = false): CommandMode | undefined {
  const mode = commandSpec(command)?.mode;
  return mode === "by-id" ? (hasId ? "read" : "write") : mode;
}

/** Positional ID used only after the write has dispatched. */
export function envelopeId(command: string, id: string | undefined): string | undefined {
  return commandSpec(command)?.tagId ? id : undefined;
}

const statusesOf = (kind: "open" | "closed") => Object.entries(STATUS_CLASSES).filter(([, k]) => k === kind).map(([status]) => status);

export const LIST_BODY_FIELDS = ["labels", "labelBlocks", "criteriaBlocks", "preamble", "bodyText", "all"] as const;

const OPTION_HELP: Record<string, string> = {
  json: "--json                    machine-readable JSON: read views, and a one-line receipt envelope for write commands",
  positions: "--positions               find: include source column numbers in text output",
  "include-expunged": "--include-expunged        find: also search recorded exports whose owner and exported rows can be verified",
  version: "--version                 print the installed package version and the running build directory",
  // Built from the one advisory set so help cannot drift from check (dogfood #207).
  strict: `--strict                  check: fail on warnings except the advisory set (${[...STRICT_EXEMPT_WARNINGS].sort().join(", ")})`,
  "verify-commits": "--verify-commits          check: verify commit references in the ledger directory (W240)",
  // Built from the one status table so the open set cannot drift (#232).
  status:
    "--status <S>              list: filter by status (closed statuses alone read the closed table; mixed open+closed needs --all); new/reopen/narrow: any open status; close: a closed status\n" +
    `                            legacy open: ${statusesOf("open").join(" / ")} (new/reopen default 未决, narrow keeps the current one)\n` +
    `                            legacy closed: ${statusesOf("closed").join(" / ")} (default 已修)\n` +
    "                            The English starter defaults to Open and Fixed. Use status names from the ledger’s ## Statuses (## 状态口径).",
  priority:
    "--priority <P>            list: filter; new/priority: P0–P3 or \"\" (default P2). issuemd stores the value\n" +
    "                            and defines no tiers; a P1 that no longer matches the issue is yours to change",
  "body-bytes": "--body-bytes <N>          limits: W201 byte limit for one issue body (UTF-8; default 20480)",
  "body-lines": "--body-lines <N>          limits: W201 line limit for one issue body (default 300)",
  clear: "--clear                   limits: remove the marker and use the defaults",
  open: "--open                    list: explicitly select the open table; a closed status needs --closed or --all",
  closed: "--closed                  list: show the closed table instead of the index",
  all: "--all                     list: both tables from one parse (open first, then closed; --json table:\"all\", each issue has table); a closed-category --status alone reads the closed table",
  markdown: "--markdown                counts: print one Markdown bullet with the same counts",
  expand: "--expand                  list: one entry per id (a `20, 24` or `7–20` row becomes several)",
  "ids-only": "--ids-only                list --json: return file, snapshot and row ids (excludes --with-body, --fields and --expand)",
  "with-body":
    "--with-body               list --json: add each issue's body.content and criteriaItems from one parse\n" +
    "                            (instead of one `show --json` call per issue)",
  fields:
    `--fields <list>           list --json --with-body: also include ${LIST_BODY_FIELDS.slice(0, 3).join(", ")},\n` +
    `                            ${LIST_BODY_FIELDS[3]} and/or ${LIST_BODY_FIELDS[4]} (comma-separated), or '${LIST_BODY_FIELDS[5]}' for every show --json view`,
  label: "--label <NAME>            show: print only the **NAME** block",
  archived:
    "--archived                show --label: read the archived body of a closed issue instead\n" +
    "                            of its table criteria (the table cell is authoritative by default);\n" +
    "                            show FILE ID --archived: the body with moved evidence expanded in place;\n" +
    "                            read FILE \"TITLE\" --archived: the moved content of a section, frame by frame in marker order",
  "orphan-section": "--orphan-section KEY SHA256  read: retrieve one unclaimed section frame by exact key and full SHA-256",
  retire: "--retire                  section: replace a pointer-only appendix H3 with one reversible managed line",
  "restore-retired": "--restore-retired         section: restore the original H3 layout by exact proof key and full SHA-256",
  "retired-section": "--retired-section KEY SHA256  read: retrieve the verified content of an active retired section",
  "body-only": "--body-only               show: print only this issue’s body, ready for --body-file",
  before: "--before <LABEL>          body --append: insert before the unique **LABEL** block",
  note: "--note <TEXT>             close/narrow: one-line review note; close on an open issue needs --status",
  "note-file": "--note-file <path|->      close/narrow: read a nonblank review note; only one input may use '-'\n" +
    "                            narrow: only the first line may be a bold label; one old seq stamp can be regenerated",
  "notes-manifest": "--notes-manifest <PATH>   batch close: optional per-ID notes from {\"version\":1,\"items\":[{\"id\":\"ID\",\"file\":\"PATH\"}]}\n" +
    "                            file paths are relative to the manifest directory; apply the preview’s S-I token",
  "notes-dir": "--notes-dir <DIR>         batch close: optional per-ID notes from <id>.md files; apply the preview’s S-I token",
  supersedes: "--supersedes <KEY>        close: the note corrects this earlier note of the same id (ID.N); the old\n" +
    "                            frame stays, show marks it superseded. One id, one key, needs --note/--note-file",
  "criteria-to-archive": "--criteria-to-archive     close: move a closed row's criteria cell (and its criteria items record) into\n" +
    "                            <stem>.archive.md; the cell becomes a short summary ending in （全文已外移） and a\n" +
    "                            kind=criteria pointer joins 附录. criteriaItems, show --archived and reopen keep\n" +
    "                            reading the original. Closed single-id rows only; needs --dry-run or --if-unchanged",
  "replace-archived-criteria": "--replace-archived-criteria\n" +
    "                            close --criteria/--criteria-file on a closed id whose criteria moved to <stem>.archive.md:\n" +
    "                            write the new cell and drop the criteria pointer (the frame stays; check reports it as\n" +
    "                            W279 until the text is restored or moved again). Without it such a rewrite exits 2;\n" +
    "                            show FILE ID --archived reads the archived text, reopen puts it back into the body",
  summary: "--summary <TEXT|auto|none> close --criteria-to-archive: the short cell text (one line; '|' is escaped);\n" +
    "                            auto writes 「N 条判据」; none writes only （全文已外移）; longer cells warn",
  "criteria-manifest": "--criteria-manifest <path> close: move several closed criteria cells in one commit; the manifest is\n" +
    "                            [{\"id\": \"191\", \"summary\": \"TEXT\" | null}] (null = auto), or {\"version\": 1, \"items\": [...]};\n" +
    "                            any bad item writes nothing; preview with --dry-run, apply with --if-plan;\n" +
    "                            compact: the criteria part of a compaction",
  "if-plan": "--if-plan <TOKEN>         close: apply the reviewed note plan or --criteria-manifest preview; body/new --from-manifest,\n" +
    "                            compact: apply the reviewed intent (v3; unaffected by unrelated edits).\n" +
    "                            Requires the same inputs and ledger file. Compact v3 accepts today or yesterday;\n" +
    "                            changed selections exit 4. Intents over 16 KiB fall back to a v2 whole-file token.\n" +
    "                            Other plans and legacy compact v2:DATE:HASH bind the whole snapshot and write\n" +
    "                            frames with the preview date; v1:HASH still works on the same day",
  title: "--title <T>               new: summary/body title (starts with '-'? write --title=\"-…\")",
  id: "--id <ID>                 limits: read one open body's budget; new: set the issue id explicitly\n" +
    "                            new records jumped ids in the skipped marker (still fileable with --id).\n" +
    "                            new --json: skipped: [{id, cited: [{line}]}] lists the\n" +
    "                            ids this write records as skipped (cited: [] for a jumped id)",
  "allow-duplicate-title":
    "--allow-duplicate-title   write it even though another open issue has the same summary",
  "allow-empty-body": "--allow-empty-body         new: accept an intentionally empty --body-file; omit --body-file for a skeleton",
  create: "--create                  new: permit creating FILE when it does not exist (never a directory); an empty FILE needs no flag.\n" +
    "                            A preview of a missing FILE shows the new ledger, and its next command carries --create.\n" +
    "                            Either way the new ledger is the English starter (TEMPLATE.md), or the Chinese one for a Chinese title, --criteria or --status",
  "body-file": "--body-file <path|->      new/body: use bold labels inside the body; no #, ##, or leading ### Issue heading\n" +
    "                            Pass '-' to read from stdin. Empty or whitespace-only input is rejected; W201 is advisory; the write still applies",
  "from-manifest":
    "--from-manifest <path>    new: atomically file ordered {title, file?, status?, priority?} items with automatic IDs.\n" +
    "                            With new or body use {\"version\":1,\"items\":[...]}; preview before applying.\n" +
    "                            body items {id,file} replace bodies (or append with --append) in one\n" +
    "                            commit; preview with --dry-run, apply with --if-plan <token> from the preview;\n" +
    "                            an item drops **外移记录** pointer blocks only with \"allowRemove\": [\"(archived)\"]",
  append: "--append                  body: add text at the end of the existing issue body",
  "drop-criteria":
    "--drop-criteria           body --body-file: allow the replacement to delete every criteria item (without it\n" +
    "                            that exits 2; to keep them, include the original criteria block in the new body;\n" +
    "                            losing some items is written and named as W276; --append never needs it)",
  "allow-archived-drop":
    "--allow-archived-drop     body --body-file: allow the replacement to delete **外移记录** pointer blocks (their frames in\n" +
    "                            <stem>.archive.md become orphans; without it such a rewrite exits 2; --from-archive first keeps the text)",
  "move-evidence": "--move-evidence <LABEL>   body: move one visible evidence block into 附录 and link it from the body",
  "drop-block": "--drop-block <LABEL>      body: delete one visible non-criteria label block from an open body\n" +
    "                            preview with --dry-run, apply with --if-unchanged",
  drop: "--drop                    section: delete a custom H2 section, or with \"### TITLE\" one H3 subsection inside ## 附录\n" +
    "                            (not frames issuemd manages); preview with --dry-run, apply with --if-unchanged",
  criteria: "--criteria <TEXT>         new/criteria/narrow/close: one Markdown line, no newline\n" +
    "                            use --criteria-file when the criteria are a list (one item per line)\n" +
    "                            close: table-cell text; on an open id, requires --status; a prose body is backed up to <stem>.archive.md unless --keep-body/--drop-body\n" +
    "                            close: on a closed id, correct the criteria cell only; \\| spells a literal pipe",
  "criteria-file": "--criteria-file <path|->  new/criteria/narrow: one line or a Markdown list (`1. item` or `- item`)\n" +
    "                            close: one criteria line. Use '-' for only one input per invocation.",
  "add-item": "--add-item <TEXT>          criteria/narrow: append one item; repeat to append an ordered batch atomically. A pasted list marker is removed; the target list chooses its own marker. narrow needs --note/--note-file, applies with its reviewed preview and supports repeated items",
  "set-item": "--set-item <N>             criteria: replace one item identified by the 1-based criteriaItems order",
  "item-text": "--item-text <TEXT>        criteria --set-item: single-line text, with at most one optional pasted list marker",
  "remove-item": "--remove-item <N>       criteria: remove one reviewed item without renumbering adjacent lines",
  "archive-patch": "--archive-patch           close: include the full archive diff instead of a frame summary in a body backup preview",
  "criteria-from-body":
    "--criteria-from-body      close: lift the criteria block (**验收判据** or **Acceptance criteria**) into\n" +
    "                            the column (the default when the body has one); refuses if it is missing or empty",
  "no-criteria": "--no-criteria             close: leave the criteria cell empty and delete the body (unless kept)",
  "keep-body": "--keep-body               close: keep the body in 附录 instead of backing it up to <stem>.archive.md (W250;\n" +
    "                            reopen restores it; prune --to-archive moves it out later)",
  "to-archive": "--to-archive              prune: move the kept body from 附录 into <stem>.archive.md (a frame + a pointer;\n" +
    "                            reopen still restores it) instead of deleting it\n" +
    "                            body: move old review-round blocks of an open body into <stem>.archive.md (one frame\n" +
    "                            and one **外移记录** pointer block per run); needs --dry-run or --if-unchanged\n" +
    "                            section: move a custom H2 (with its H3/H4) or a 附录 \"### TITLE\" into <stem>.archive.md;\n" +
    "                            the heading stays, followed by one **外移记录** pointer block; a later run moves only\n" +
    "                            what follows the last pointer block (**外移记录 k**)",
  relocate: "--relocate                expunge: move recorded v2 IDs to a distinct target, including after a copy or rename",
  to: "--to <PATH>               expunge: the plain Markdown file the closed rows move to (created with\n" +
    "                            '# Expunged rows from <ledger>' and the closed table's header, else rows join its table;\n" +
    "                            not the ledger, not *.archive.md, not another ledger). Each id's pointers, close notes,\n" +
    "                            criteria items record, kept body and referenced archive frames follow under\n" +
    "                            '## Attachments of #ID' (verbatim, fenced), so the export can be read on its own.\n" +
    "                            Closed singleton IDs may have a suffix, e.g. 27b. Source archive frames stay.\n" +
    "                            The ledger records the exact retired IDs and per-ID v2 export proofs. Relative --to\n" +
    "                            starts at the working directory; the record is relative to the resolved ledger.\n" +
    "                            body --relabel: the new name of the label line (no '**', one line)",
  "from-archive": "--from-archive            body: put every evidence pointer block of an open body back from <stem>.archive.md\n" +
    "                            (the frames stay there); needs --dry-run or --if-unchanged\n" +
    "                            section: put every pointer block of the section back in place",
  "all-open": "--all-open                body --to-archive: every open issue, with --keep-latest N and no ID; ids whose rounds\n" +
    "                            cannot be ordered are skipped and named",
  "keep-latest": "--keep-latest <N>         body --to-archive: keep the newest N review rounds (stamped heads with the same round and date can group); N ≥ 1\n" +
    "                            close --notes-to-archive: keep the newest N close notes in 附录; N required, 0 for closed rows only",
  "notes-to-archive": "--notes-to-archive        close: move the id's older close-note frames into <stem>.archive.md (verbatim; one\n" +
    "                            **外移记录** pointer block per id; show still reads them); needs --keep-latest N and\n" +
    "                            --dry-run or --if-unchanged",
  "closed-records": "--closed-records           compact: move every closed issue's attachments (body backup, criteria items, close notes)\n" +
    "                            into one archive record and leave one pointer in its closed row; --ids LIST limits it",
  "close-notes": "--close-notes keep-latest=N\n" +
    "                            compact: move close notes in a batch (N required; 0 selects only current closed rows)\n" +
    "                            as the last part",
  keep: "--keep <LABEL>            body --to-archive --keep-latest, compact --bodies: also keep this round head (repeatable; not counted in N)",
  bodies: "--bodies keep-latest=N    compact: run body --all-open --to-archive --keep-latest N (N ≥ 1) as the last part",
  section: "--section <TITLE>         compact: move this section's text out, as section --to-archive (repeatable; in order)",
  block: "--block <LABEL>           body --to-archive: move exactly this block (repeatable; --occurrence needs a single --block)",
  skeleton: "--skeleton                reopen: rebuild a skeleton body when the archive-file frame the pointer names is\n" +
    "                            missing or unreadable (the pointer is removed; the archive file is left as it is),\n" +
    "                            or when sync --archive-lost recorded the body as lost (a skeleton either way)",
  "drop-body": "--drop-body               close: delete a body that holds prose with no backup and no pointer (git history keeps it);\n" +
    "                            a no-op when nothing would be deleted. Without either flag, close backs a prose body\n" +
    "                            up to <stem>.archive.md first (commit that file with the ledger)",
  guide: "--guide                   sync: refresh the guide and normalize a valid status declaration",
  statuses: "--statuses                sync: add a status to the existing 状态口径 declaration after review",
  add: "--add <NAME>              sync --statuses: name to declare",
  class: "--class <open|closed>     sync --statuses: table the new status belongs to",
  "fix-tables": "--fix-tables              sync: add missing table separator rows",
  titles: "--titles                  sync: align body headings with index summaries",
  "criteria-labels": "--criteria-labels         sync: rename one unambiguous nearby criteria label per issue (--ids ID… limits it)",
  "merge-nearby":
    "--merge-nearby            sync: fold nearby criteria blocks into the canonical criteria block (pointer/duplicate\n" +
    "                            blocks are removed, new items appended; prose blocks are refused).\n" +
    "                            With --ids, preview and apply the exact selection with S-I; a blocked issue refuses the batch.",
  "criteria-items":
    "--criteria-items          sync: preview the item boundaries a flattened closed cell would be\n" +
    "                            recorded with. Apply with --confirm --if-unchanged S-I from the preview.",
  "drop-record":
    "--drop-record <ID>        sync --criteria-items: remove ID's criteria items record (e.g. a wrong split\n" +
    "                            W274 names). Preview first, then apply with --confirm --if-unchanged S-I.",
  "accept-flat": "--accept-flat <ID>        sync --criteria-items: treat the entire inline closed cell as one item.\n" +
    "                            Preview first, then apply with --confirm --if-unchanged S-I.",
  force: "--force                   sync --criteria-labels: rename even when the block has no list items",
  expunged:
    "--expunged                sync: record missing bare IDs and preserve existing suffix retirements\n" +
    "                            Preview with --dry-run. Apply with --if-unchanged and the preview's ifUnchanged\n" +
    "                            token (S-I), or run its nextCommand.",
  skipped: "--skipped                 sync: record selected known unused W282 gaps with --ids and a reviewed S-I;\n" +
    "                            still fileable with new --id. History unknown? Leave the advisory or restore the missing row.",
  ids: "--ids <LIST>              sync --expunged/--skipped: select ids (a comma list and ranges, repeatable),\n" +
    "                            e.g. --ids '1-10,15'; the rest stay reported by W282.\n" +
    "                            sync --criteria-labels/--merge-nearby: preview only these open issues, e.g. --ids '2,4a'.",
  adopt: "--adopt SOURCE            archive: verify the source archive's owner and the ledger's pointers, then\n" +
    "                            create the missing <stem>.archive.md with the same frame bytes. Preview first,\n" +
    "                            then run its next command. Archive writes are unavailable on Windows.",
  "archive-lost":
    "--archive-lost            sync: when <stem>.archive.md is missing for good, turn every pointer into it into a\n" +
    "                            visible '> 外移内容已丢失：…' line (lost criteria cells end in （全文已丢失）); irreversible.\n" +
    "                            Refused when the file exists or a sibling *.archive.md holds the frames (copy that).\n" +
    "                            Preview with --dry-run. Apply with --if-unchanged and the preview's ifUnchanged\n" +
    "                            token (S-I), or run its nextCommand.",
  "repair-export":
    "--repair-export ID        sync: preview moving one retired integer ID's W289 evidence into a trusted local\n" +
    "                            recorded export. The source companion archive is retained. Apply with the\n" +
    "                            preview's S-I token; on Windows only --dry-run is available.",
  "appendix-strays": "--appendix-strays        sync: wrap safe W284 runs in the appendix without moving their contents (preview required)",
  "blank-lines":
    "--blank-lines             sync: collapse W286 blank runs in ## 附录 to one (plain prose or complete close-note frames);\n" +
    "                            skips protected Markdown and managed content, and never adds a blank.\n" +
    "                            Preview with --dry-run. Apply with --if-unchanged and the preview's ifUnchanged\n" +
    "                            token (S-I), or run its nextCommand.",
  "fix-hashes": "--fix-hashes              sync: wrap W202 literal hashes in safe body/appendix prose spans",
  "require-complete": "--require-complete        sync --fix-hashes: refuse if any W202 warning would remain",
  confirm: "--confirm                 prune: delete the reviewed archive; sync --criteria-items: apply the preview\n" +
    "                            (both apply with --if-unchanged and the preview's S-I token).\n" +
    "                            unlock: remove a leftover lock after every check passes",
  relabel: "--relabel <OLD>           body: rename one label line to --to NEW (colon, trailing text and round stamp kept;\n" +
    "                            refuses a name already in use and criteria <-> plain; --occurrence K picks the copy)",
  occurrence: "--occurrence <N>          show --label, body --before/--drop-block/--move-evidence/--block/--relabel: pick the Nth copy\n" +
    "                            (1-based) of a label that occurs more than once; section/read --archived: the Nth heading with that title",
  relations: "--relations               list --json: include explicit dependency edges and exact endpoint nodes in the same snapshot",
  "depends-on": "--depends-on ID           relate: declare that the source issue depends on this exact issue ID",
  remove: "--remove                   relate: remove the specified edge, without changing either issue",
  legacy: "--legacy                  unlock: remove a pid-only lock from an older issuemd when its pid is not\n" +
    "                            running on this host and its mtime is at least 10 min old (it records no host)",
  prefer: "--prefer <body|table>     sync --titles: which side wins (default body)",
  "move-progress": "--move-progress           sync --titles: move progress text into the body",
  "drop-progress": "--drop-progress           sync --titles: discard progress text",
  report: "--report <path>           adopt: create a new decision-list file even with --dry-run; never overwrite an existing report",
  "status-class": "--status-class <NAME=open|closed>  adopt: the class of a status word the conversion adds to 状态口径 (repeatable).\n" +
    "                            Without it a word is closed only when every issue using it is in a closed table",
  "dry-run": "--dry-run                 write: print a unified diff, don't modify the file; stderr gives its snapshot",
  "if-unchanged":
    "--if-unchanged <S|S-I>    write: apply a preview with its ifUnchanged token (S-I) or run its nextCommand.\n" +
    "                            S-I binds the file, operation, target and inputs. A mismatch or an older token\n" +
    "                            exits 4 (E132). Re-run --dry-run.\n" +
    "                            snapshot is the file as the command leaves it, a content baseline.\n" +
    "                            A bare S from snapshot checks ledger content only (E130).\n" +
    "                            snapshotBefore (applied writes, --json) is what the write read.",
};

const READ_COMMANDS: Command[] = ["check", "list", "show", "find", "counts", "read"];


export const HELP = [
  "issuemd — read and maintain a single-file Markdown issue ledger",
  "",
  "Usage:",
  ...READ_COMMANDS.map((name) => `  ${COMMANDS[name].usage}`),
  "  issuemd --version",
  "",
  "  [write — atomic, keeps BOM/line endings/mode; --dry-run prints a diff]:",
  ...(Object.keys(COMMANDS) as Command[]).filter((name) => !READ_COMMANDS.includes(name))
    .map((name) => `  ${COMMANDS[name].usage}`),
  "",
  "  issuemd <command> --help   that command's usage and options",
  "",
  "Options:",
  ...Object.values(OPTION_HELP).map((text) => `  ${text}`),
  "",
  EXIT_CODES,
  "",
].join("\n");

const COMMAND_OPTION_HELP: Partial<Record<Command, Partial<Record<keyof typeof OPTION_HELP, string>>>> = {
  close: {
    note: "--note <TEXT>             close: a review note; on an open issue it closes it (requires --status), on a closed issue it appends a note",
    "notes-to-archive": OPTION_HELP["notes-to-archive"] + "\n" +
      "                            To recover a note deleted outside issuemd, check version history. The newest\n" +
      "                            or only note can disappear without leaving a gap for check to report.",
  },
  counts: {
    json: "--json                    counts: machine-readable counts; `counts.byPriority` groups open and closed per P0–P3\n" +
      "                            (one read instead of several `list --priority` calls)",
  },
};

export function commandHelp(name: Command): string {
  const { usage, options } = COMMANDS[name];
  const lines = [`usage: ${usage}`, ""];
  const own = COMMAND_OPTION_HELP[name] ?? {};
  if (options.length > 0) lines.push("Options:", ...options.map((option) => `  ${own[option as keyof typeof OPTION_HELP] ?? OPTION_HELP[option as keyof typeof OPTION_HELP]}`), "");
  lines.push(EXIT_CODES, "");
  return lines.join("\n");
}
