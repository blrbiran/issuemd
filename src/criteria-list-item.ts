/** Physical Markdown item markers supported by the single-item editor. */
export const CRITERIA_ITEM_MARKER = String.raw`[-*+]|\d{1,9}[.)]`;
const prefix = new RegExp(`^(?:${CRITERIA_ITEM_MARKER})(?:[ \\t]+|$)`);

/** Undefined outside a list item; the empty string denotes a marker without text. */
export function withoutCriteriaItemMarker(text: string): string | undefined {
  const match = prefix.exec(text);
  return match ? text.slice(match[0].length) : undefined;
}
