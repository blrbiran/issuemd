import { usesEnglishStarter, type StatusDeclaration } from "./statuses.js";

const chinese = { symptom: "现象", rootCause: "根因", expected: "期望", criteria: "验收判据", colon: "：" };
const english = { symptom: "Symptom", rootCause: "Root cause", expected: "Expected behavior", criteria: "Acceptance criteria", colon: ":" };
const englishLabels = new Set([english.symptom, english.rootCause, english.expected, english.criteria, "Reproduction steps"]);

/** Rendering defaults follow a starter profile; parsing accepts both languages. */
export function bodyVocabulary(statuses: StatusDeclaration | undefined) {
  return statuses && usesEnglishStarter(statuses) ? english : chinese;
}

export const isEnglishBodyLabel = (label: string) => englishLabels.has(label);
export const isCanonicalCriteriaLabel = (label: string | undefined) => label === chinese.criteria || label === english.criteria;

/** For guidance; write planners still refuse ambiguous/mixed ownership. */
export function criteriaLabelName(labels: readonly { label: string }[], fallback: string = chinese.criteria): string {
  return labels.find(({ label }) => isCanonicalCriteriaLabel(label))?.label ?? fallback;
}

/** Mixed spellings can never be merged implicitly, even if empty or identical. */
export function mixedCriteriaLines(labels: Iterable<{ label: string; line: number }>, offset = 0): number[] | undefined {
  const lines: number[] = [];
  let first: string | undefined;
  let mixed = false;
  for (const { label, line } of labels) {
    if (!isCanonicalCriteriaLabel(label)) continue;
    if (first === undefined) first = label;
    else if (first !== label) mixed = true;
    lines.push(line + offset);
  }
  return mixed ? lines : undefined;
}
