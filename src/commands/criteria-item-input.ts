import type { Values } from "../cli-shared.js";
import { err, type CliResult } from "../cli-result.js";
import type { CriteriaItemMutation } from "../ledger-edit.js";
import { withoutCriteriaItemMarker } from "../criteria-list-item.js";
import { isThematicBreak } from "../scan.js";

export type ItemInput = { mutation: CriteriaItemMutation; prefixed?: true } | { items: string[]; prefixed?: true };

/** Validate item edit options; narrow always returns an ordered append batch. */
export function criteriaItemInput(v: Values, mode: "criteria" | "narrow" = "criteria"): ItemInput | CliResult | undefined {
  const verb = mode === "narrow" ? "narrow" : "criteria";
  const adds = v["add-item"] ?? [];
  const setValues = v["set-item"] ?? [];
  const removeValues = v["remove-item"] ?? [];
  const replacementValues = v["item-text"] ?? [];
  if (setValues.length > 1 || removeValues.length > 1 || replacementValues.length > 1) {
    return err(`issuemd ${verb}: use only one value for each item edit option\n`, 2);
  }
  const set = setValues[0];
  const remove = removeValues[0];
  const replacement = replacementValues[0];
  if (adds.length > 0) {
    if (setValues.length > 0 || removeValues.length > 0 || replacementValues.length > 0 || v.criteria != null || v["criteria-file"] != null) {
      return err(`issuemd ${verb}: choose --add-item TEXT (repeat for several items), --set-item N --item-text TEXT, or --remove-item N; do not combine item edits with replacement\n`, 2);
    }
    const items: string[] = [];
    let prefixed = false;
    for (const raw of adds) {
      const parsed = normalizeItem(raw, verb);
      if ("code" in parsed) return parsed;
      items.push(parsed.text);
      prefixed ||= parsed.prefixed === true;
    }
    if (mode === "narrow" || items.length > 1) return { items, ...(prefixed ? { prefixed: true as const } : {}) };
    return { mutation: { kind: "add", text: items[0]! }, ...(prefixed ? { prefixed: true as const } : {}) };
  }
  const selected = (set != null ? 1 : 0) + (remove != null ? 1 : 0);
  if (selected === 0 && replacement == null) return undefined;
  if (selected !== 1 || v.criteria != null || v["criteria-file"] != null || (replacement != null) !== (set != null)) {
    return err(`issuemd ${verb}: choose --add-item TEXT, --set-item N --item-text TEXT, or --remove-item N; do not combine item edits with replacement\n`, 2);
  }
  if (set != null) {
    const parsed = normalizeItem(replacement!, verb);
    if ("code" in parsed) return parsed;
    const ordinal = set;
    if (!/^[1-9]\d{0,8}$/.test(ordinal)) return err(`issuemd ${verb}: an item index is a positive whole number (in criteriaItems order)\n`, 2);
    return { mutation: { kind: "set", index: Number(ordinal), text: parsed.text }, ...(parsed.prefixed ? { prefixed: true as const } : {}) };
  }
  if (remove != null) {
    if (!/^[1-9]\d{0,8}$/.test(remove)) return err(`issuemd ${verb}: an item index is a positive whole number (in criteriaItems order)\n`, 2);
    return { mutation: { kind: "remove", index: Number(remove) } };
  }
  return undefined;
}

function normalizeItem(raw: string, verb: string): { text: string; prefixed?: true } | CliResult {
  let text = raw.trim();
  if (text === "" || /[\x00-\x08\x0a-\x1f\x7f]|<!--|-->/.test(raw) || [0x2028, 0x2029].some((c) => raw.includes(String.fromCharCode(c)))) {
    return err(`issuemd ${verb}: item text is empty or not a single line of Markdown text\n`, 2);
  }
  const content = withoutCriteriaItemMarker(text);
  if (isThematicBreak(text) || content === "" || (content !== undefined && (isThematicBreak(content) || withoutCriteriaItemMarker(content) !== undefined))) {
    return err(`issuemd ${verb}: pass one nonempty item, not a thematic break or nested list (for example 'new criterion' or '1. new criterion')\n`, 2);
  }
  if (content !== undefined) text = content;
  return { text, ...(content !== undefined ? { prefixed: true as const } : {}) };
}
