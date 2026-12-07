/**
 * The label a reopened body gives its old criteria once the table's criteria
 * replace them (round 39 §12-2, #237). It must not read as a criteria label or
 * alias, a review/round head, or a sentence label: it holds history, so
 * `close --criteria-from-body` and `criteriaItems` skip it.
 *
 * A leaf so cli.ts can re-export it without loading the reopen workflow.
 */
export const REOPEN_HISTORY_LABEL = "重开前的验收条件";
