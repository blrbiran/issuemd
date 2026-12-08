/**
 * Refusals the write planners share with the commands that still build
 * their own edits (round 73 Task 8: moved below commands/ so planners do not
 * import a command module).
 *
 * @internal
 */
import { err, type CliResult } from "../cli-result.js";
import { spanText, type findRow } from "../ledger-read.js";

/** An id that shares its row, or sits inside a range, must be split before a per-id edit. */
export function perIdRefusal(verb: string, idText: string, found: NonNullable<ReturnType<typeof findRow>>): CliResult | null {
  if (!found.inRange && found.row.ids.length === 1) return null;
  const ids = found.row.ids.map(spanText).join(", ");
  const what = found.row.ids.length > 1 ? `shares a row with other ids (${ids})` : `is inside the range ${ids}`;
  return err(`issuemd ${verb}: #${idText} ${what}; split the row first: issuemd split FILE ${idText}\n`, 2);
}
