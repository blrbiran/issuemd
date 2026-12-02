# Several agents, one ledger: snapshots, plan tokens, locks

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes.

## Optimistic writes and snapshots

Writes are optimistic: each command re-checks the file just before replacing it. If someone else wrote in between, it refuses with **exit `4`** (`E130 … changed after it was read`) and changes nothing. Then: re-read (`show` / `list`), decide again, retry the command. A read that races another writer's replace also exits `4` (`E130 … changed while it was being read`). Exit `4` is the only retryable code — `2` is your usage error, `3` is the ledger.

A successful write (exit `0`) is never lost to another cooperating CLI writer using the same path and lock protocol: the final check-and-replace runs under a lock file `.FILE.issuemd-lock` beside the ledger, which records the holder's pid, host, start time and a token. A waiting writer removes an existing lock only when it is provably stale by the same checks `unlock --confirm` uses (see below); it then prints `note: reclaimed a stale lock left by pid N on HOST (started …)` and competes for a fresh lock as usual. A successful write whose lock cannot be released reports the committed snapshot and warns that the lock may remain; re-read before retrying. This guarantee excludes older CLI versions, non-cooperating editors, direct library writes and hard-link aliases.

- `--dry-run` previews the file *as it is now*; it is not a lock. It prints `snapshot: S` on stderr. To apply exactly what you reviewed, run the real command with the value the preview names: if anyone wrote in between, it exits `4` and changes nothing — re-run the dry-run and review again.
  - Every successful preview that has something to apply ends with `next: <command>` — the preview's own command without `--dry-run`/`--json`, plus the gate that applies it (`--if-unchanged S` or `S-I`; `--confirm --if-unchanged S` for `prune` and `sync --criteria-items`; `--if-plan TOKEN` for `close --note`, `compact`, `body --from-manifest`, `close --criteria-manifest`). `--json` carries the same string as `nextCommand`. A preview that shows `(no changes)` prints no `next:` (nothing to apply). Run it as printed; a command that read stdin (`--body-file -`) needs the same bytes piped again.
  - What the value covers: `S` covers the ledger bytes only. A write that reads input files (`--body-file`, `--criteria-file`, `--note-file`, a path or stdin `-`) prints a composite `S-I` instead (`apply exactly this preview: add --if-unchanged S-I`; `--json`: `ifUnchanged`, with `inputs` = I and `snapshot` still S).
  - `I` covers the bytes of those inputs as read (the order of the flags on the command line does not matter), so editing `b.md` after the preview — or piping different stdin — exits `4` with `E132 inputs changed since the preview (--body-file b.md)`; a changed ledger is still `E130`.
  - Command-line text (`--criteria TEXT`, `--note TEXT`, `--status`) is not in `I`: you typed it into the command you run. A bare `S` is still accepted for such a write, but prints `note: … inputs were not compared` — pass the `S-I` from the preview.
  - `--if-plan` verbs (`body --from-manifest`, `close --criteria-manifest`, `compact`) print no `S-I`: their plan token already binds the manifest and every item file, so a changed item exits `4` there too.
  - A snapshot means "the content is still exactly what you reviewed"; it is not tied to a path, so a preview made on a copy can be applied to the original on purpose. `--if-plan` tokens do bind the path.
  - A plan token is `v2:DATE:HASH`, where DATE is the preview's day; applying it writes that date into the frames the plan adds (close note, criteria record, archive `date=`), so a preview reviewed before midnight still applies after it. It does not expire. An older `v1:HASH` token still works, on the preview's day only. `--if-unchanged` writes always date with today.
  - Every `--json` read view (`show`, `list`, `counts`, `check`) carries the same `snapshot` field, so "read, decide, write" works the same way: `show --json` → decide → `close … --if-unchanged S`.
  - Write commands also take `--json`: stdout is one envelope `{ok, code, command, id?, snapshot, report?, warnings[], …}` whose `snapshot` is the value for your *next* `--if-unchanged`, so a chain of writes never has to scrape stderr. Each notice appears once in `report`; on failure stdout is still the envelope (`ok:false`) and stderr keeps the human text, so do not merge the two streams with `2>&1` if you parse stdout.
- Don't have two agents edit the same issue at once; if a `close` says "already closed", someone else closed it — re-read before acting.
- Use one path for a shared ledger. A symlink is fine (writes go through to the target); a hard link is not (the other name keeps the old content after a write — you get a warning).

## A write says the lock is held

While waiting for `.FILE.issuemd-lock`, a write reclaims a leftover lock by itself when every `unlock` check below passes (same host, pid not running, at least 60 s old, same pid namespace, bytes unchanged), prints one `note: reclaimed a stale lock …` line, and proceeds. It never reclaims a lock from another host, a pid-only lock, a lock younger than 60 s, one whose holder is running, a lock from another pid namespace, or a lock that records no pid namespace when this process has one (written by an issuemd older than round 39; `unlock` can still clear it). When a lock is not reclaimed, a writer that waits too long exits `4` and says who holds it: pid, host, age, and whether that pid is running on this host. If the holder is still running, wait and retry. If it is a leftover:

```bash
issuemd unlock FILE --dry-run     # list each check; nothing removed
issuemd unlock FILE --confirm     # remove the lock only if every check passes
```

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
