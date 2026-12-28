/**
 * What issuemd says when a ledger's companion is not beside it (round 36),
 * in one place. A ledger copied alone is the usual cause and nothing is
 * broken, so no text here speaks of a repair, and none recommends recording
 * the loss: that cannot be undone, and only its owner knows it is one.
 */
import { LEDGER } from "./cli-text.js";

/** The fact, as the `problem` of an archive read. */
export const absentProblem = (name: string) => `'${name}' is not beside the ledger`;

/** The fact and what it means, for `check`. */
export const absentNote = (name: string) =>
  `${absentProblem(name)}. If only the ledger was copied here, nothing is wrong: put that file beside it to read the text it holds`;

/** The `check` code that reports why a companion cannot serve: away, or not whole. */
export const companionCode = (read: { missing?: true } | undefined) => read?.missing ? "W294" : "W278";

export const absentWithCode = (name: string) => `${absentProblem(name)} (${companionCode({ missing: true })})`;

/** What to do so that a refused read or write can go on; starts a sentence. */
export const companionRemedy = (read: { missing?: true } | undefined) => read?.missing
  ? `Put that file beside the ledger ('issuemd check ${LEDGER}' looks for a renamed one) and retry; if it is lost for good, see issuemd sync --help`
  : "Restore the archive file (for example from git) and retry";
