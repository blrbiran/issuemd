/**
 * Round 40 C (spec §3.1, §3.2, §11 B1/B2/S1/S5; dogfood #246): `expunge`
 * moves closed single-id table rows out of the ledger into a plain Markdown
 * file and records their ids in the `<!-- issuemd:expunged: … -->` marker.
 *
 * The target is plain Markdown (spec §9 item 2): `# Expunged rows from
 * <ledger>`, a blank line, the ledger's closed-table header and separator,
 * then rows, byte for byte. There is no read-back verb.
 *
 * `planExpunge` is pure: gates and the candidate ledger lines.
 * `prepareExpungeTarget` checks the target outside the lock;
 * `publishExpungeTarget` writes it under the ledger lock with the archive
 * file's protections (no symlinks, one link, the ledger's device, whole-file
 * atomic replace guarded by the bytes read, read-back).
 */
import { createHash, randomUUID } from "node:crypto";
import { accessSync, closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, openSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { archiveHeaderLedger, directoryEntries } from "./archive-file.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { fsyncDir, fsyncFile, readBytesNoFollow, testStage, writeBufferAtomically } from "./io.js";
import { parseId } from "./issue-id.js";
import {
  archiveInventory, archivedPointers, bodyBlocks, expungedIds, inPlaceMarkers, isLedger, setIdMarker, strayEvidenceMarkers, type parseLedger,
} from "./ledger.js";
import { findRow, spanText } from "./ledger-read.js";

type Ledger = ReturnType<typeof parseLedger>;
export type ExpungeRefusal = { error: string; code: 1 | 2 | 3 };
export type ExpungePlan = {
  /** The candidate ledger: rows deleted, expunged marker updated (high-water written if absent). */
  lines: string[];
  /** The ids, ascending, as the receipt names them. */
  ids: string[];
  /** The removed rows' raw lines, in ledger order. */
  rows: string[];
  /** The closed table's header and separator lines, verbatim. */
  header: string[];
};

/**
 * Gate every id, then build the candidate. An id may already be in the
 * expunged marker while its row is still there (a crash between the target
 * write and the ledger write, or a hand edit): it is expunged again and the
 * marker stays as it is. An id with no row that the marker names is "already
 * expunged" (exit 2).
 */
export function planExpunge(ledger: Ledger, file: string, ids: readonly string[]): ExpungePlan | ExpungeRefusal {
  const marker = expungedIds(ledger);
  if (marker.problems.length > 0) {
    const at = marker.problems.map(({ line }) => `L${line}`).join(", ");
    return { error: `E133 at ${at}: the expunged id marker cannot be read; repair it before expunging more ids`, code: 3 };
  }
  const wanted = [...new Set(ids)];
  const rows = new Map<number, { id: string; line: number }>();
  const blocked: string[] = [];
  for (const given of wanted) {
    const parsed = parseId(given);
    if (!parsed) return { error: `'${given}' is not an issue id`, code: 2 };
    if (parsed.suffix) {
      return { error: `#${given} has a suffix; the expunged marker records whole numbers only, so suffixed ids cannot be expunged`, code: 2 };
    }
    const id = String(parsed.start);
    if ([...rows.values()].some((row) => row.id === id)) continue;
    const found = findRow(ledger, id);
    if (!found) {
      if (marker.ids.has(parsed.start)) return { error: `#${id} is already expunged (see the expunged marker); nothing to do`, code: 2 };
      return { error: `no such issue: ${id}`, code: 1 };
    }
    if (found.table === "open") {
      return { error: `#${id} is open; only closed rows can be expunged. Close it first: issuemd close ${file} ${id} --status S`, code: 2 };
    }
    if (found.inRange || found.row.ids.length !== 1) {
      const what = found.row.ids.length > 1 ? `shares a row with other ids (${found.row.ids.map(spanText).join(", ")})` : `is inside the range ${spanText(found.span)}`;
      return { error: `#${id} ${what}; expunge takes single-id rows. Split the row first: issuemd split ${file} ${id}`, code: 2 };
    }
    const reasons = attachments(ledger, file, id);
    if (reasons.length > 0) blocked.push(`#${id} cannot be expunged: it ${reasons.join("; it ")}`);
    rows.set(found.row.line, { id, line: found.row.line });
  }
  if (blocked.length > 0) {
    return { error: `${blocked.join(". ")}. The row stays`, code: 3 };
  }
  const ordered = [...rows.values()].sort((left, right) => left.line - right.line);
  const lines = [...ledger.lines];
  for (const { line } of [...ordered].reverse()) lines.splice(line - 1, 1);
  const added = ordered.map(({ id }) => Number(id)).filter((id) => !marker.ids.has(id));
  // Only a new id changes the marker: a rerun after a crash leaves it byte for byte.
  const candidate = added.length > 0 ? setIdMarker(lines, ledger, "expunged", [...marker.ids, ...added]) : lines;
  const closed = ledger.sections.find((section) => section.level === 2 && section.title === "已关闭")!;
  const table = ledger.blocks.find((block) => block.line > closed.line_start && block.line <= closed.line_end)!;
  return {
    lines: candidate,
    ids: [...ordered].sort((left, right) => Number(left.id) - Number(right.id)).map(({ id }) => id),
    rows: ordered.map(({ line }) => ledger.lines[line - 1]!),
    header: [ledger.lines[table.line - 1]!, ledger.lines[table.line]!],
  };
}

/** What still hangs off a closed id besides its row; each would be orphaned by expunge (spec §3.2, §11 S1). */
function attachments(ledger: Ledger, file: string, id: string): string[] {
  const out: string[] = [];
  const at = (lines: number[]) => lines.map((line) => `L${line}`).join(", ");
  const body = bodyBlocks(ledger).filter((block) => spanText(block.id) === id);
  if (body.length > 0) out.push(`still has a body under ## 正文 (${at(body.map(({ line }) => line))})`);
  const kept = archiveInventory(ledger).archives.filter((archive) => archive.id === id);
  if (kept.length > 0) {
    out.push(`still has a kept body in 附录 (${at(kept.map(({ section }) => section.line_start))}); delete it first with ` +
      `'issuemd prune ${file} ${id} --dry-run'. 'issuemd prune ${file} ${id} --to-archive' keeps it as history in the archive file instead, and then the row stays`);
  }
  const pointers = archivedPointers(ledger).filter((pointer) => pointer.id === id);
  const bodyPointers = pointers.filter((pointer) => pointer.kind === "body");
  if (bodyPointers.length > 0) {
    out.push(`has an archived body in the archive file (pointer at ${at(bodyPointers.map(({ line }) => line))}); expunging would orphan it, so the row stays as its anchor`);
  }
  const criteria = pointers.filter((pointer) => pointer.kind === "criteria");
  if (criteria.length > 0) {
    out.push(`has its criteria cell in the archive file (pointer at ${at(criteria.map(({ line }) => line))}); ` +
      `rewrite the cell with 'issuemd close ${file} ${id} --criteria TEXT', which drops the pointer, then expunge`);
  }
  const evidence = [...inPlaceMarkers(ledger), ...strayEvidenceMarkers(ledger)].filter((marker) => marker.kind === "evidence" && marker.id === id);
  if (evidence.length > 0) out.push(`has evidence pointer(s) into the archive file (${at([...new Set(evidence.map(({ line }) => line))])}); expunging would orphan them`);
  const records = inventoryCriteriaItemsRecords(ledger).records.filter((record) => record.id === id);
  if (records.length > 0) {
    out.push(`has a criteria items record in 附录 (${at(records.map(({ start }) => start))}); remove it with ` +
      `'issuemd sync ${file} --criteria-items --drop-record ${id}' if the items are no longer needed`);
  }
  const notes = inventoryCloseNotes(ledger);
  const inLedger = notes.notes.filter((note) => note.id === id);
  const moved = notes.pointers.filter((pointer) => pointer.id === id);
  if (inLedger.length > 0) {
    out.push(`has ${inLedger.length} close-note frame(s) in 附录 (${at(inLedger.map(({ line }) => line))}); expunging would orphan them. ` +
      `Close notes are history: 'issuemd close ${file} ${id} --notes-to-archive --keep-latest N' or 'issuemd compact ${file} --close-notes keep-latest=N' ` +
      "moves older ones to the archive file, and the newest stays");
  } else if (moved.length > 0) {
    out.push(`has ${moved.length} archived close note(s) in the archive file (pointer at ${at(moved.map(({ line }) => line))}); ` +
      "expunging would orphan them. They stay as history, and so does the row");
  }
  return out;
}

// ---- the target file ---------------------------------------------------

export type PreparedTarget = {
  /** The path as given (for messages and the receipt). */
  shown: string;
  path: string;
  /** Bytes read, or "absent". */
  sha: string;
  current?: { raw: Buffer; dev: number; ino: number };
  /** A crash between link() and unlink(tmp) on creation left this second name; it is removed under the lock. */
  recoverTmp?: string;
  /** The bytes after the write; equal to `current.raw` when every row is already there. */
  next: Buffer;
  appendedRows: number;
  addedBytes: number;
  mode: number;
};

const sha256Hex = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** The target's first table header: the first `|` line and the line after it. */
function firstTableHeader(lines: string[]): string[] | undefined {
  const at = lines.findIndex((line) => line.trimStart().startsWith("|"));
  return at < 0 || at + 1 >= lines.length ? undefined : [lines[at]!, lines[at + 1]!];
}

/**
 * Everything a target write can check before the lock (spec §11 B1): the path
 * is not the ledger, not an archive file and not another ledger; it is a
 * regular single-link file on the ledger's device (or absent, in an existing
 * directory on that device); an existing file starts like an expunge target
 * with the same closed-table header and ends in a table row.
 */
export function prepareExpungeTarget(
  ledgerPath: string, target: string, header: readonly string[], rows: readonly string[],
): PreparedTarget | { refusal: string; code: 2 | 3 } {
  const path = resolve(target);
  const ledger = lstatSync(ledgerPath);
  const ledgerReal = realpathSync(ledgerPath);
  const dir = dirname(path);
  let dirStat: ReturnType<typeof statSync>;
  try {
    dirStat = statSync(dir);
  } catch {
    return { refusal: `--to '${target}': the directory '${dir}' does not exist`, code: 2 };
  }
  if (!dirStat.isDirectory()) return { refusal: `--to '${target}': '${dir}' is not a directory`, code: 2 };
  const real = join(realpathSync(dir), basename(path));
  let sameAsLedger = real === ledgerReal;
  try {
    sameAsLedger ||= realpathSync(path) === ledgerReal;
  } catch {
    // Absent: compared by its directory's real path above.
  }
  if (sameAsLedger) return { refusal: `--to '${target}' is the ledger itself; name a separate Markdown file`, code: 2 };
  if (/\.archive\.md$/i.test(basename(path))) {
    return { refusal: `--to '${target}' is an archive file (*.archive.md), which holds issuemd frames; name a plain Markdown file`, code: 2 };
  }
  let read: ReturnType<typeof readBytesNoFollow>;
  try {
    read = readBytesNoFollow(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTREG") return { refusal: `--to '${target}' is not a regular file (a symbolic link or special file); issuemd will not write it`, code: 2 };
    if (code === "EACCES" || code === "EPERM") return { refusal: `cannot read --to '${target}': ${code}`, code: 2 };
    throw error;
  }
  const mode = ledger.mode & 0o7777;
  const rowBlock = rows.join("\n") + "\n";
  if (!read) {
    if (dirStat.dev !== ledger.dev) return { refusal: `--to '${target}' is on another device than the ledger`, code: 3 };
    const next = Buffer.from(`# Expunged rows from ${basename(ledgerReal)}\n\n${header.join("\n")}\n${rowBlock}`);
    return { shown: target, path, sha: "absent", next, appendedRows: rows.length, addedBytes: next.length, mode };
  }
  const { raw, stat } = read;
  const text = raw.toString("utf8");
  if (archiveHeaderLedger(text) !== undefined) {
    return { refusal: `--to '${target}' is an archive file, which holds issuemd frames; name a plain Markdown file`, code: 2 };
  }
  if (isLedger(text)) return { refusal: `--to '${target}' is an issuemd ledger (it has ## 索引, ## 已关闭 and ## 正文); name a plain Markdown file`, code: 2 };
  if (stat.dev !== ledger.dev) return { refusal: `--to '${target}' is on another device than the ledger`, code: 3 };
  let recoverTmp: string | undefined;
  if (stat.nlink === 2) {
    const twins = directoryEntries(dir).filter((entry) => entry.ino === stat.ino && entry.name !== basename(path));
    if (twins.length === 1 && /^\.issuemd-[^/]*\.tmp$/.test(twins[0]!.name)) recoverTmp = join(dir, twins[0]!.name);
  }
  if (stat.nlink !== 1 && !recoverTmp) {
    return { refusal: `--to '${target}' has ${stat.nlink - 1} other hard link(s); issuemd will not append to a shared file`, code: 3 };
  }
  try {
    accessSync(path, constants.W_OK);
  } catch (error) {
    return { refusal: `cannot write --to '${target}': ${(error as NodeJS.ErrnoException).code ?? "EACCES"}`, code: 2 };
  }
  if (!Buffer.from(text, "utf8").equals(raw) || text.includes("\r") || text.startsWith("﻿")) {
    return { refusal: `--to '${target}' is not LF-only UTF-8 without a BOM; issuemd appends only to files it can keep byte for byte`, code: 3 };
  }
  const lines = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
  const found = firstTableHeader(lines);
  if (!found || found[0] !== header[0] || found[1] !== header[1]) {
    return {
      refusal: `--to '${target}' exists but its first table header is not the closed table's (${header[0]}); ` +
        "append to a file earlier expunges of this ledger wrote, or name a new file",
      code: 3,
    };
  }
  // A crash between the target write and the ledger write left these rows already (spec §11 B1).
  const present = new Set(lines);
  const fresh = rows.filter((row) => !present.has(row));
  if (fresh.length > 0 && !(lines.at(-1) ?? "").trimStart().startsWith("|")) {
    return { refusal: `--to '${target}' has text after its table; appended rows would not join it. Move that text above the table, or name a new file`, code: 3 };
  }
  const tail = fresh.length === 0 ? "" : (text.endsWith("\n") || text === "" ? "" : "\n") + fresh.join("\n") + "\n";
  const next = Buffer.concat([raw, Buffer.from(tail)]);
  return {
    shown: target, path, sha: sha256Hex(raw), current: { raw, dev: stat.dev, ino: stat.ino }, next, ...(recoverTmp ? { recoverTmp } : {}),
    appendedRows: fresh.length, addedBytes: next.length - raw.length, mode,
  };
}

/** The target part of a preview: only the lines this write adds, as a diff. */
export function targetTailDiff(prepared: PreparedTarget): string {
  const old = prepared.current?.raw ?? Buffer.alloc(0);
  if (prepared.next.length === old.length) return "";
  const countLines = (data: Buffer) => data.length === 0 ? 0 : data.toString("utf8").split("\n").length - (data.at(-1) === 0x0a ? 1 : 0);
  const added = prepared.next.subarray(old.length).toString("utf8").replace(/^\n/, "").replace(/\n$/, "").split("\n");
  const start = countLines(old);
  return [
    prepared.current ? `--- a/${prepared.shown}` : "--- /dev/null",
    `+++ b/${prepared.shown}`,
    `@@ -${start},0 +${start + 1},${added.length} @@`,
    ...added.map((line) => `+${line}`),
  ].join("\n") + "\n";
}

export type PublishedTarget = { created: boolean; durable: boolean; code?: string };

/** Create the target without ever overwriting a file that appeared meanwhile: tmp → fsync → link → unlink. */
function createTarget(prepared: PreparedTarget, stillOwned: () => boolean): PublishedTarget | { refusal: string; code: 2 | 4 } | { lockLost: true } {
  const temp = join(dirname(prepared.path), `.issuemd-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      let written = 0;
      while (written < prepared.next.length) written += writeSync(fd, prepared.next, written, prepared.next.length - written);
      fchmodSync(fd, prepared.mode);
      fsyncFile(fd);
    } finally {
      closeSync(fd);
    }
    if (!stillOwned()) return { lockLost: true };
    try {
      linkSync(temp, prepared.path);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return { refusal: `--to '${prepared.shown}' appeared while this write was running; nothing written. Retry`, code: 4 };
      if (code === "EPERM" || code === "ENOTSUP" || code === "EXDEV" || code === "EOPNOTSUPP") {
        return { refusal: `this filesystem cannot create --to '${prepared.shown}' without overwrite (hard links unsupported: ${code}); nothing written`, code: 2 };
      }
      throw error;
    }
  } finally {
    unlinkSync(temp);
  }
  return { created: true, ...fsyncDir(dirname(prepared.path)) };
}

/**
 * Write the target under the ledger lock (spec §11 B1): its bytes must still
 * be the ones `prepareExpungeTarget` read (else exit 4); then create, replace
 * whole, or — when every row is already there — fsync it as it is; then read
 * it back through a new descriptor and compare every byte.
 */
export function publishExpungeTarget(
  prepared: PreparedTarget, stillOwned: () => boolean,
): PublishedTarget | { refusal: string; code: 2 | 3 | 4 } | { lockLost: true } {
  const changed = { refusal: `--to '${prepared.shown}' changed after it was read; nothing written. Re-run the preview`, code: 4 as const };
  let now: ReturnType<typeof readBytesNoFollow>;
  try {
    now = readBytesNoFollow(prepared.path);
  } catch {
    return changed;
  }
  const same = now
    ? prepared.current !== undefined && sha256Hex(now.raw) === prepared.sha && now.stat.dev === prepared.current.dev && now.stat.ino === prepared.current.ino
    : prepared.sha === "absent";
  if (!same) return changed;
  if (prepared.recoverTmp) {
    const twin = lstatSync(prepared.recoverTmp, { throwIfNoEntry: false });
    if (!twin || twin.ino !== now!.stat.ino || twin.dev !== now!.stat.dev) return changed;
    unlinkSync(prepared.recoverTmp);
    fsyncDir(dirname(prepared.path));
  }
  let published: PublishedTarget;
  if (!prepared.current) {
    const created = createTarget(prepared, stillOwned);
    if (!("created" in created)) return created;
    published = created;
  } else if (prepared.appendedRows > 0) {
    const written = writeBufferAtomically(prepared.path, prepared.next, prepared.sha, prepared.mode, "expunge-target-renamed", stillOwned);
    if (!written.ok && "lockLost" in written) return written;
    if (!written.ok) return changed;
    published = { created: false, durable: written.durable, ...(written.code ? { code: written.code } : {}) };
  } else {
    // A crashed earlier run may have left the rows only in the page cache.
    const fd = openSync(prepared.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.ino !== prepared.current.ino || stat.dev !== prepared.current.dev) return changed;
      fsyncFile(fd);
    } finally {
      closeSync(fd);
    }
    published = { created: false, ...fsyncDir(dirname(prepared.path)) };
  }
  let back: ReturnType<typeof readBytesNoFollow>;
  try {
    back = readBytesNoFollow(prepared.path);
  } catch {
    back = undefined;
  }
  if (!back || !back.raw.equals(prepared.next)) {
    return { refusal: `--to '${prepared.shown}' did not read back as written; the ledger was not changed`, code: 3 };
  }
  testStage("expunge-target-verified");
  return published;
}
