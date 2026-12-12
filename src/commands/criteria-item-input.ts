import type { Values } from "../cli-shared.js";
import { err, type CliResult } from "../cli-result.js";
import type { CriteriaItemMutation } from "../ledger-edit.js";

export function criteriaItemInput(v: Values): CriteriaItemMutation | CliResult | undefined {
  const options = [v["add-item"], v["set-item"], v["remove-item"], v["item-text"]];
  if (options.some((values) => (values?.length ?? 0) > 1)) {
    return err("issuemd criteria: use only one value for each item edit option\n", 2);
  }
  const [add, set, remove, replacement] = options.map((values) => values?.[0]);
  const selected = [add, set, remove].filter((value) => value != null).length;
  if (selected === 0 && replacement == null) return undefined;
  if (selected !== 1 || v.criteria != null || v["criteria-file"] != null || (replacement != null) !== (set != null)) {
    return err("issuemd criteria: choose --add-item TEXT, --set-item N --item-text TEXT, or --remove-item N; do not combine item edits with replacement\n", 2);
  }
  const raw = add ?? replacement;
  const text = raw?.trim();
  if (raw !== undefined && (text === "" || /[\x00-\x08\x0a-\x1f\x7f]|<!--|-->/.test(raw) || [0x2028, 0x2029].some((c) => raw.includes(String.fromCharCode(c))))) {
    return err("issuemd criteria: item text is empty or not a single line of Markdown text\n", 2);
  }
  if (add !== undefined) return { kind: "add", text: text! };
  const ordinal = set ?? remove!;
  if (!/^[1-9]\d{0,8}$/.test(ordinal)) return err("issuemd criteria: an item index is a positive whole number (in criteriaItems order)\n", 2);
  const index = Number(ordinal);
  return set != null ? { kind: "set", index, text: text! } : { kind: "remove", index };
}
