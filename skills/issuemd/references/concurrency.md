# Several agents, one ledger: snapshots, plan tokens, locks

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes.

## Optimistic writes and snapshots

<a id="e130"></a>
Writes are optimistic. Each command checks the ledger again before replacing it. A read or write that races a replacement can return exit `4` with E130. Re-read the ledger and review a fresh preview. Other exit `4` reasons have their own recovery paths in the [table below](#exit-4-recovery).

A successful write (exit `0`) is never lost to another cooperating CLI writer using the same path and lock protocol: the final check-and-replace runs under a lock file `.FILE.issuemd-lock` beside the ledger, which records the holder's pid, host, start time and a token. A waiting writer removes an existing lock only when it is provably stale by the same checks `unlock --confirm` uses (see below); it then prints `note: reclaimed a stale lock left by pid N on HOST (started …)` and competes for a fresh lock as usual. A successful write whose lock cannot be released reports the committed snapshot and warns that the lock may remain; re-read before retrying. This guarantee covers writes through the package API (`run`), which is the same CLI; it excludes older CLI versions, non-cooperating editors and hard-link aliases.

Write the ledger through issuemd only; for a batch of replacements use `body --from-manifest`, not a script that saves the whole Markdown file. An external save can overwrite a successful write or roll the issue numbering back. The current files are authoritative; issuemd does not detect or recover a full rollback. `check` W288 can report an archive frame whose former contents are still in the ledger without a pointer, but it cannot tell whether a restore, interrupted write or other action left that state. Keep a shared ledger directory (ledger and `<stem>.archive.md` together) under version control or backup: that history is the trusted record. After a whole-directory rollback, reconcile the lost writes from it before writing again; issuemd keeps no outside baseline by design (ADR 0007).

- `--dry-run` sends the diff to **stdout** and, when applicable, `next:` to the **last line of stderr**. Scripts should read `nextCommand` from `--json` stdout without merging streams. Use `-` for only one input; if it read stdin, pipe the same bytes again. A one-shot path such as `/dev/fd/3` is still valid for preview, but the CLI omits `next:` and explains how to apply. For direct input flags, supply regular files containing the same bytes and use the printed S-I on the same ledger. For a single close that printed both gates, use S-I rather than assuming its `--if-plan` accepts another path. If you no longer have the reviewed bytes, make a fresh preview. JSON one-shot previews expose `unreplayable.sources` (`[{flag, path}]`) and `unreplayable.recovery`: `replace-with-regular-files` means supply the same bytes and apply with `ifUnchanged`; `re-preview` means save the bytes and preview again.
  - A preview's `S-I` token binds the ledger file, the operation and its target(s), and captured input bytes. The JSON `snapshot` is a content baseline for the ledger as the command leaves it. A bare `S` checks content only, not the reviewed operation or inputs. Applied writes also report the content hash they read in `snapshotBefore`. For a `(no changes)` apply, both hashes are equal. Conditional writes that read external inputs require the full token, even when the requested write would be a no-op.
  - `I` contains three 16-hex digests: real ledger path and parent identity; bytes read from `--body-file`, `--criteria-file`, `--note-file` or stdin; and the parsed operation (verb, target, and write options, including inline values). Flag order is immaterial. The same bytes in a different input file still match. `expunge` binds the resolved `--to` destination. An explicit preview token apply cannot also take `adopt --report` or an independent `--if-plan`.
<a id="e132"></a>
  - Apply checks file identity, operation, input bytes, then ledger content. A changed operation or token from an older build exits `4` with `reason: "plan-changed"`; wrong file and input drift retain their own E132 reasons. Re-run `--dry-run` and review it again. A changed ledger snapshot exits `4` with E130. The token does not generally freeze today’s date. Archive selections that depend on the archive bind its state; `expunge` also binds the export target state.
  - `expunge`, `prune`, `section --drop` and `body --drop-block` require the complete preview token. A bare snapshot from a read view is not an apply token for these operations: it exits `4` without writing. Preview again rather than copying just the first 16 hex digits.
  - Archive moves (`body --to-archive`, `section --to-archive`, `close --criteria-to-archive`, `close --notes-to-archive`) also require the full token. Re-preview old archive-move tokens if they no longer match.
  - `criteria`, `narrow`, and `body --body-file` replacements can still run directly. If supplying a token for a change, use the full token from a reviewed preview, not a read view’s snapshot.
  - The apply command uses `--confirm --if-unchanged S-I` for `prune` and `sync --criteria-items`. `close --note`, `compact`, `body --from-manifest`, and `close --criteria-manifest` use `--if-plan TOKEN`. Plan tokens also bind the ledger identity. A token previewed on a different ledger exits `4` and names the file to preview again. Tokens previewed before round 40 no longer match. A preview that reports `(no changes)` has no `next:` line and no `nextCommand`. An `--if-unchanged` preview shows its full token in `snapshot: S-I (no changes to apply)`.
  - `compact` normally emits a [v3 intent token](compaction.md#compacting-in-one-commit), which allows unrelated edits and accepts the preview date today or yesterday. Other plan verbs (and legacy or oversized compact plans) use `v2:DATE:HASH`, with no date expiry because it binds the full ledger snapshot. Both write the preview's date into new frames. An older `v1:HASH` still works on the preview's day.
  - Changing ordinary `body --body-file` previews bind the date and final bytes. Eligible tail appends instead bind the exact open row, original body and stamped insertion: another issue can change without invalidating the review. Use the full opaque token in either case. If the original target changes or already contains the append, preview again. Restoring all bound target state can make an old token usable again; tokens do not record past applications. If the insert has references or other syntax whose scope cannot be proven, the preview still binds the whole ledger. The apply always checks the latest ledger bytes before replacing them. A local append can retry a source race before writing, unless it read the archive to assign the stamp. Changed archive history that alters the stamp requires a new preview. Other `--if-unchanged` modes still use today's date.
  - Every `--json` read view (`show`, `list`, `counts`, `check`) carries the same `snapshot` field, for content-only compare-and-swap where the verb allows it. To apply a reviewed change, use the preview’s `next:` command.
  - Write commands also take `--json`: stdout is one envelope `{ok, code, command, id?, snapshot, snapshotBefore?, report?, warnings[], …}` whose `snapshot` describes the ledger content as the command leaves it and `snapshotBefore` (writes only) the content it read. Each notice appears once in `report`; on failure stdout is still the envelope (`ok:false`) and stderr keeps the human text, so do not merge the two streams with `2>&1` if you parse stdout.
- Don't have two agents edit the same issue at once; if a `close` says "already closed", someone else closed it — re-read before acting.
- Use one path for a shared ledger. A symlink is fine (writes go through to the target); a hard link is not (the other name keeps the old content after a write — you get a warning).

## Exit `4` recovery

An exit `4` JSON envelope includes `reason` and `snapshot`. The snapshot is the first 16 hex digits of the SHA-256 of the current ledger bytes, read again when the command refuses. It is `null` if those bytes are unavailable. Use it to compare with a fresh preview. Always review a fresh preview before applying a destructive write such as `expunge` or `body --drop-block`.

| `reason` | What to do |
| --- | --- |
| `ledger-changed` | Re-read the ledger and review a fresh preview. |
| `plan-changed` | Preview again with the intended options and inputs. This also covers an older preview token and changes to an archive or expunge target. |
| `wrong-file` | Check the path and preview the intended ledger. |
| `inputs-changed` | Review the current inputs and preview again. `inputs.expected` and `inputs.actual` are the 16-hex input digests. `inputs.read` lists the `{flag, path}` pairs read, with `-` for stdin. |
| `input-unstable` | Wait for the manifest or input file to settle, then preview again. |
| `lock-held` | Wait for the holder to finish and retry the same command. `lock` gives `path` and, when available, `pid`, `host`, and `ageSeconds`. |
| `lock-lost` | Wait briefly and retry the same write. For `unlock`, run `--dry-run` again to check the current lock. The JSON keeps `lock`, `checks`, `removed`, and `dryRun`. |

Text refusals other than `lock-held` and `lock-lost` end with `snapshot: S (current; re-run the preview)`, where `S` may be `null`. A file that changes during manifest capture exits `4`. A manifest or its parent directory that is missing before capture is a usage error (exit `2`).

## A write says the lock is held

While waiting for `.FILE.issuemd-lock`, a write reclaims a leftover lock by itself when every `unlock` check below passes (same host, pid not running, at least 60 s old, same pid namespace, bytes unchanged), prints one `note: reclaimed a stale lock …` line, and proceeds. It never reclaims a lock from another host, a pid-only lock, a lock younger than 60 s, one whose holder is running, a lock from another pid namespace, or a lock that records no pid namespace when this process has one (written by an issuemd older than round 39; `unlock` can still clear it). When a lock is not reclaimed, a writer that waits too long exits `4` and says who holds it: pid, host, age, and whether that pid is running on this host. If the holder is still running, wait and retry. If it is a leftover:

When the holder's pid is dead on this host and the only unmet check is age, the timeout message (exit `4`) says the lock is reclaimed automatically once it is 60 s old and to retry in about K s, and `unlock --confirm` exits `3` with the same retry-in-about-K-s advice; neither points at removing the lock by hand. A lock whose `started=` is later than this clock uses its mtime for the age, shows `clock skew`, and ages never display below 0.

```bash
issuemd unlock FILE --dry-run     # list each check; nothing removed
issuemd unlock FILE --confirm     # remove the lock only if every check passes
```

<a id="unlock"></a>
`unlock` (also `--json`) removes the lock only when all of these hold:

- it is a regular file;
- its host is this host;
- its pid is not running;
- it is at least 60 s old;
- pid namespace: the lock's `pidns=` is this process's, or neither side records one ("none": not Linux, or no readable `/proc`). A lock with no `pidns` read by a process that has one passes here (an older issuemd wrote it; you vouch for it by running `unlock`), but a waiting write never reclaims it. A lock from another pid namespace fails: its pid cannot be checked from here;
- its bytes are unchanged right before removal.

Otherwise it exits `3` and lists the failed checks (a ledger path that does not exist exits `1`). Removal renames the lock aside first and puts it back if its bytes changed, so it never deletes a lock a writer took meanwhile. A legacy pid-only lock (from an older issuemd) records no host, so a writer on another machine sharing the disk cannot be ruled out; it is removed only with the explicit opt-in `unlock FILE --confirm --legacy` (preview with `--dry-run --legacy`), and only when its pid is not running on this host, its mtime is at least 10 minutes old, and its bytes are unchanged right before removal. Plain `unlock` refuses it and names `--legacy`; `--legacy` on a lock that records a host exits `2`. If a check fails and you are sure no writer is running anywhere, stop all writers and get explicit permission before removing the lock by hand.

Removers (`unlock` and reclaiming writers) take turns through `.FILE.issuemd-lock.reclaim` (while another remover holds it, `unlock` exits `4`; re-run it). A leftover sentinel at least 10 s old (by mtime) is cleared automatically when its pid is not running on this host in the same pid namespace (the lock's rule) or it records no readable pid/host (a remover killed mid-create leaves it empty). One from another host or another pid namespace, one with no pid namespace read by a process that has one, or one whose pid is running here (possibly a reused pid), is never cleared automatically: both `unlock`'s exit `4` and a timed-out writer's exit `4` name the sentinel path, its holder and its age; confirm no issuemd write or unlock is running there, then remove that file by hand.

Every writer re-reads its own lock right before committing: if it is gone or replaced, the write exits `4` (`the write lost its lock`) and the ledger is unchanged — re-read and retry. Containers that share a hostname but not a pid namespace can see a running holder as dead. On Linux a lock records its writer's pid namespace (`pidns=`, from `/proc/self/ns/pid`) and is reclaimed only from the same one; where neither side can read one (not Linux, or no readable `/proc`) the 60 s age is the only guard, so don't share one ledger across such containers there.
