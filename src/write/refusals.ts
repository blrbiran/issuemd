/**
 * Refusals the write planners share with the commands that still build
 * their own edits (round 73 Task 8: moved below commands/ so planners do not
 * import a command module). Task 10a: the heading-title checks new, rename
 * and reopen share.
 */
import { err, missingIssue, type CliResult } from "../cli-result.js";
import { countSuffix, highWaterRecords, malformedHighWater, retirementId, type parseLedger } from "../ledger.js";
import { findRow, spanText } from "../ledger-read.js";
import { unescapeCell } from "../ledger-edit.js";
import { LEDGER } from "../cli-text.js";
import type { ArchiveRead } from "../archive-file.js";
import { archiveDamage, findMovedRow, lostRows, movedRowOf } from "../archived-row.js";
import { archivedRows, idMarkerProblem } from "../archived-rows-marker.js";
import { isExpunged } from "../cli-shared.js";
import { exactKey, parseExactId } from "../issue-id.js";
import { exportedTo, legacyExports } from "../legacy-exports.js";
import { commentCloseAt } from "../scan.js";

/** Allocation must not guess which history an unreadable marker protects. */
export function allocationMarkerRefusal(verb: string, ledger: ReturnType<typeof parseLedger>): CliResult | undefined {
  const water = malformedHighWater(highWaterRecords(ledger));
  const ids = water ? undefined : idMarkerProblem(ledger);
  const problem = water ?? (ids && { ...ids, code: "E133" });
  if (problem) return err(`issuemd ${verb}: ${problem.code} at L${problem.line}: ${problem.message}; nothing written\n`, 3);
}

/** The title both single and batch intake render in the row and heading. */
export const normalizeNewTitle = (title: string) => unescapeCell(title.trim().replace(/\s+/g, " "));

/** No row for this id: it never was, or its row is in the archive file and must come back first. */
export function missingRow(verb: string, ledger: ReturnType<typeof parseLedger>, idText: string): CliResult {
  if (movedRowOf(ledger, idText) === undefined) {
    const missing = missingIssue(verb, idText);
    return missing.code === 1 && isExpunged(ledger, idText)
      ? { ...missing, stderr: `${missing.stderr}note: #${idText} is retired; 'issuemd show ${LEDGER} ${idText}' says where its row is\n` } : missing;
  }
  return err(`issuemd ${verb}: #${idText}'s row is in the archive file; bring it back first: issuemd reopen ${LEDGER} ${idText}\n`, 2);
}

/** An id whose row left the ledger: `message` gets where it went, in parentheses. `new --id`, `reopen` and `show` share it. */
export function expungedIssue(ledger: ReturnType<typeof parseLedger>, idText: string, code: number, message: (where: string) => string,
  readArchive: () => ArchiveRead | undefined): CliResult {
  const id = parseExactId(idText);
  const lost = id && lostRows(ledger).get(exactKey(id));
  const moved = findMovedRow(ledger, idText, readArchive) !== undefined;
  const path = !moved && id ? exportedTo(ledger, retirementId(id)) : undefined;
  // The row may be there all the same: say that the look-up failed.
  const archive = moved || path !== undefined || lost !== undefined ? undefined : readArchive();
  const blind = archive?.parsed && !archive.problem ? archiveDamage(archive.parsed) : archive?.problem && !archive.missing ? "not readable" : undefined;
  const unread = [...archivedRows(ledger).problems, ...legacyExports(ledger).problems];
  const where = moved ? "its row is in the archive file"
    : path !== undefined ? `moved to ${path}`
    : lost !== undefined ? `its row was lost with the archive file; recorded at L${lost}`
    : `destination not recorded${unread.length > 0 ? `; L${unread.map(({ line }) => line).join(", L")} cannot be read` : ""}${blind ? `; ${archive!.name ?? "the archive file"} is ${blind}, so its row may be there` : ""}`;
  return { ...err(`${message(` (${where})`)}\n`, code), ...(path === undefined ? {} : { expungedTo: path }) };
}

/** The row a per-id write edits, or its refusal: no such issue, or a row it shares (split it first). */
export function perIdRow(verb: string, ledger: ReturnType<typeof parseLedger>, idText: string): NonNullable<ReturnType<typeof findRow>> | CliResult {
  const found = findRow(ledger, idText);
  if (!found) return missingRow(verb, ledger, idText);
  return perIdRefusal(verb, idText, found) ?? found;
}

/** An id that shares its row, or sits inside a range, must be split before a per-id edit. */
export function perIdRefusal(verb: string, idText: string, found: NonNullable<ReturnType<typeof findRow>>): CliResult | null {
  if (!found.inRange && found.row.ids.length === 1) return null;
  const ids = found.row.ids.map(spanText).join(", ");
  const what = found.row.ids.length > 1 ? `shares a row with other ids (${ids})` : `is inside the range ${ids}`;
  return err(`issuemd ${verb}: #${idText} ${what}; split the row first: issuemd split ${LEDGER} ${idText}\n`, 2);
}

export function titleProblem(title: string): string | null {
  // Raw comment delimiters in a generated Markdown heading can hide the rest
  // of the document even though they look like ordinary title text.
  if (title.includes("<!--") || commentCloseAt(title) >= 0) {
    return "the title contains a raw HTML comment delimiter; write it as '< !--' or '&lt;!--' instead.";
  }
  // new/rename refuse an empty title up front; reopen of an empty summary
  // would otherwise write `### Issue N: ` (round-twelve probe).
  if (title.trim() === "") return "the title is empty.";
  // A heading ending in a count is E121 (spec §2.2); say it before the gate does.
  if (countSuffix(title)) {
    return "the title ends with a count like '（2）'; headings must not carry counts (E121). Drop or reword it.";
  }
  return titleEndsWithHash(title);
}

function titleEndsWithHash(title: string): string | null {
  const hashes = /#+\s*$/.exec(title);
  if (!hashes) return null;
  const before = title.slice(0, hashes.index);
  // The heading template inserts `: ` before the title, so a title that is
  // *only* hashes is also followed by a space in the rendered heading.
  if (before !== "" && !/\s$/.test(before)) return null; // `C#` is fine
  const stem = before.trim();
  return "the title ends with '#'; Markdown strips a trailing '#' as a heading's closing marker, " +
    `so the body title would not match the summary. Rephrase it (e.g. '${stem ? `${stem} ` : ""}hash #').`;
}
