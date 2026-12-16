import { createHash } from "node:crypto";
import { isCalendarDate, manifestPlanToken } from "./body-manifest.js";
import { idText, parseId } from "./issue-id.js";

export const MAX_COMPACT_INTENT_TOKEN = 16 * 1024;
type CompactIntentKind = "evidence" | "section" | "criteria" | "close-note";
type IntentPointer = { key: string; sha16: string };
export type CompactIntentItem = { kind: CompactIntentKind; selector: string; labels: string[]; sha256: string; pointers: IntentPointer[]; layout?: string };
type CompactIntent = { snapshot: string; items: CompactIntentItem[] };
export type DecodedCompactIntent = CompactIntent & { date: string; payload: string; hash: string };
type CompactIntentBindings = { ledger: { real: string; parent: string }; options: object; manifest?: string; mode?: "body-evidence" };
export type CompactIntentChange = { id: string; label: string; why: "changed" | "gone" | "added" };

const HEX16 = /^[0-9a-f]{16}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const id = (text: string) => { const parsed = parseId(text); return parsed !== undefined && idText(parsed) === text; };
const noteKey = (text: string) => {
  const match = /^([^\.]+)\.([1-9]\d*)$/.exec(text);
  return !!match && id(match[1]!) && Number.isSafeInteger(Number(match[2]));
};
const section = /^(?:##|###) [^\r\n\0]+$/;
const sectionKey = /^s-[0-9a-f]{12}$/;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

function validItem(value: unknown): value is CompactIntentItem {
  if (!record(value) || !exactKeys(value, ["kind", "selector", "labels", "sha256", "pointers", ...(Object.hasOwn(value, "layout") ? ["layout"] : [])]) ||
      (value.layout !== undefined && (typeof value.layout !== "string" || !HEX64.test(value.layout))) ||
      typeof value.selector !== "string" || typeof value.sha256 !== "string" || !HEX64.test(value.sha256) ||
      !Array.isArray(value.labels) || !Array.isArray(value.pointers)) return false;
  const { kind, selector, labels } = value;
  const selectorValid = kind === "section" ? section.test(selector) : kind === "close-note" ? noteKey(selector)
    : (kind === "evidence" || kind === "criteria") && id(selector);
  if (!selectorValid || (kind === "evidence" ? !labels.length : !!labels.length)) return false;
  if (!labels.every(label => typeof label === "string" && label !== "" && !/[\r\n\0]/.test(label))) return false;
  const keyValid = kind === "section" ? (key: string) => sectionKey.test(key) : kind === "close-note" ? noteKey : id;
  return value.pointers.every(pointer => record(pointer) && exactKeys(pointer, ["key", "sha16"]) &&
    typeof pointer.key === "string" && keyValid(pointer.key) && typeof pointer.sha16 === "string" && HEX16.test(pointer.sha16));
}

const canonicalItem = ({ kind, selector, labels, sha256, pointers, layout }: CompactIntentItem): CompactIntentItem =>
  ({ kind, selector, labels, sha256, pointers: pointers.map(({ key, sha16 }) => ({ key, sha16 })), ...(layout === undefined ? {} : { layout }) });

function canonicalIntent(intent: CompactIntent): string {
  return JSON.stringify({ snapshot: intent.snapshot, items: intent.items.map(canonicalItem) });
}

function checksum(date: string, payload: string, bindings: CompactIntentBindings): string {
  return manifestPlanToken({ version: 3, mode: bindings.mode ?? "compact", date, payload, ledger: bindings.ledger,
    options: bindings.options, manifest: bindings.manifest ?? null }).slice(3);
}

export function encodeCompactIntent(date: string, intent: CompactIntent, bindings: CompactIntentBindings): string {
  const payload = Buffer.from(canonicalIntent(intent), "utf8").toString("base64url");
  return `v3:${date}:${payload}:${checksum(date, payload, bindings)}`;
}

/** Stop at the wire budget before building an oversized token. Only the bounded payload is encoded. */
export function boundedCompactIntent(date: string, intent: CompactIntent, bindings: CompactIntentBindings): string | undefined {
  const prefix = `{"snapshot":${JSON.stringify(intent.snapshot)},"items":[`;
  const payload = boundedPayload(prefix, intent.items);
  return payload && `v3:${date}:${payload}:${checksum(date, payload, bindings)}`;
}

function boundedPayload(prefix: string, effects: readonly CompactIntentItem[]): string | undefined {
  const limit = Math.floor((MAX_COMPACT_INTENT_TOKEN - 79) * 3 / 4);
  let size = Buffer.byteLength(prefix) + 2;
  const items: string[] = [];
  for (const item of effects) {
    // Cheap lower bound: stop before serializing one giant run. Quoting,
    // escaping and UTF-8 can only make the eventual representation larger.
    let lower = size + 3 * item.labels.length + 20 * item.pointers.length - 1;
    if (lower > limit) return undefined;
    for (const label of item.labels) if ((lower += label.length) > limit) return undefined;
    const canonical = JSON.stringify(canonicalItem(item));
    size += Buffer.byteLength(canonical) + (items.length === 0 ? 0 : 1);
    if (size > limit) return undefined;
    items.push(canonical);
  }
  return Buffer.from(`${prefix}${items.join(",")}]}`, "utf8").toString("base64url");
}

type EvidenceIntent = { snapshot: string; effect: string; items?: CompactIntentItem[] };
export type DecodedEvidenceIntent = EvidenceIntent & { date: string; payload: string; hash: string };

export function evidenceIntentDigest(items: readonly CompactIntentItem[]): string {
  const hash = createHash("sha256").update("issuemd:evidence-effect:e1\0");
  for (const item of items) hash.update(JSON.stringify(canonicalItem(item))).update("\n");
  return hash.digest("hex");
}

const evidenceChecksum = (date: string, payload: string, bindings: CompactIntentBindings) =>
  manifestPlanToken({ protocol: "e1", date, payload, ledger: bindings.ledger, options: bindings.options,
    mode: bindings.mode ?? "compact", manifest: bindings.manifest ?? null }).slice(3);

export function boundedEvidenceIntent(date: string, intent: CompactIntent, bindings: CompactIntentBindings): string {
  const core: EvidenceIntent = { snapshot: intent.snapshot, effect: evidenceIntentDigest(intent.items) };
  const json = JSON.stringify(core);
  const payload = boundedPayload(`${json.slice(0, -1)},"items":[`, intent.items) ?? Buffer.from(json).toString("base64url");
  return `e1:${date}:${payload}:${evidenceChecksum(date, payload, bindings)}`;
}

export function decodeEvidenceIntent(token: string): DecodedEvidenceIntent | undefined {
  const decoded = decodePayload(token, "e1");
  if (!decoded) return undefined;
  const { date, payload, hash, text, value } = decoded;
  if (!record(value) || typeof value.snapshot !== "string" || !HEX16.test(value.snapshot) ||
      typeof value.effect !== "string" || !HEX64.test(value.effect)) return undefined;
  const intent: EvidenceIntent = { snapshot: value.snapshot, effect: value.effect };
  if (value.items !== undefined) {
    if (!Array.isArray(value.items) || !value.items.every((item): item is CompactIntentItem => validItem(item) && item.kind === "evidence") ||
        evidenceIntentDigest(value.items) !== intent.effect) return undefined;
    intent.items = value.items.map(canonicalItem);
  }
  return JSON.stringify(intent) === text ? { ...intent, date, payload, hash } : undefined;
}

export function verifyEvidenceIntent(intent: DecodedEvidenceIntent, bindings: CompactIntentBindings): boolean {
  return evidenceChecksum(intent.date, intent.payload, bindings) === intent.hash;
}

export function moveConflictSummary(changed: readonly CompactIntentChange[]): string {
  const summary = changed.slice(0, 5).map(({ id, label, why }) => `${id.startsWith("#") ? id : `#${id}`} ${label}: ${why}`).join("; ");
  return summary + (changed.length > 5 ? `; ${changed.length - 5} more` : "");
}

function decodePayload(token: string, version: "v3" | "e1"): { date: string; payload: string; hash: string; text: string; value: unknown } | undefined {
  if (token.length > MAX_COMPACT_INTENT_TOKEN) return;
  const match = /^(v3|e1):(\d{4}-\d{2}-\d{2}):([A-Za-z0-9_-]+):([0-9a-f]{64})$/.exec(token);
  if (match?.[1] !== version || !isCalendarDate(match[2]!)) return;
  const date = match[2]!, payload = match[3]!, hash = match[4]!;
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.toString("base64url") !== payload) return;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return { date, payload, hash, text, value: JSON.parse(text) };
  } catch { return undefined; }
}

export function decodeCompactIntent(token: string): DecodedCompactIntent | undefined {
  const decoded = decodePayload(token, "v3");
  if (!decoded) return;
  const { date, payload, hash, text, value } = decoded;
  if (!record(value) || !exactKeys(value, ["snapshot", "items"]) || typeof value.snapshot !== "string" || !HEX16.test(value.snapshot) ||
      !Array.isArray(value.items) || !value.items.every(validItem)) return;
  const intent = { snapshot: value.snapshot, items: value.items };
  // Only the generator's canonical JSON is an intent. This also rejects duplicate keys.
  return canonicalIntent(intent) === text ? { ...intent, date, payload, hash } : undefined;
}

export function changedEvidenceIntent(intent: DecodedEvidenceIntent, actual: readonly CompactIntentItem[]): CompactIntentChange[] | undefined {
  return intent.effect === evidenceIntentDigest(actual) ? undefined : intent.items ? compareCompactIntent(intent.items, actual) : [];
}

export function verifyCompactIntent(decoded: DecodedCompactIntent, bindings: CompactIntentBindings): boolean {
  return checksum(decoded.date, decoded.payload, bindings) === decoded.hash;
}

export function intentDateCurrent(date: string, today: string): boolean {
  if (!isCalendarDate(date) || !isCalendarDate(today)) return false;
  const days = (Date.parse(today + "T00:00:00Z") - Date.parse(date + "T00:00:00Z")) / 86_400_000;
  return days === 0 || days === 1;
}

const itemKey = ({ kind, selector }: CompactIntentItem) => `${kind}\0${selector}`;

function group(items: readonly CompactIntentItem[]): Map<string, CompactIntentItem[]> {
  const result = new Map<string, CompactIntentItem[]>();
  for (const item of items) {
    const key = itemKey(item);
    const previous = result.get(key);
    if (previous) previous.push(item);
    else result.set(key, [item]);
  }
  return result;
}

const labelsOf = (items: readonly CompactIntentItem[]) => items.flatMap(({ labels, selector }) => labels.length ? labels : [selector]);
const idOf = ({ kind, selector }: CompactIntentItem) => kind === "close-note" ? selector.split(".")[0]! : selector;

/** Multiset subtraction, preserving the order and count of unmatched occurrences. */
function extraLabels(labels: string[], other: string[]): string[] {
  const counts = new Map<string, number>();
  for (const label of other) counts.set(label, (counts.get(label) ?? 0) + 1);
  return labels.filter(label => {
    const available = counts.get(label) ?? 0;
    if (!available) return true;
    counts.set(label, available - 1);
    return false;
  });
}

export function compareCompactIntent(expected: readonly CompactIntentItem[], actual: readonly CompactIntentItem[]): CompactIntentChange[] {
  const before = group(expected), after = group(actual);
  const changes: CompactIntentChange[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key) ?? [], next = after.get(key) ?? [];
    if (JSON.stringify(old.map(canonicalItem)) === JSON.stringify(next.map(canonicalItem))) continue;
    const id = idOf((old[0] ?? next[0])!);
    const oldLabels = labelsOf(old), nowLabels = labelsOf(next);
    const gone = extraLabels(oldLabels, nowLabels);
    const added = extraLabels(nowLabels, oldLabels);
    for (const label of gone) changes.push({ id, label, why: "gone" });
    for (const label of added) changes.push({ id, label, why: "added" });
    if (!gone.length && !added.length) {
      const volatile = new Set<string>();
      for (const [at, item] of old.entries()) {
        if (!next[at] || JSON.stringify(canonicalItem(item)) !== JSON.stringify(canonicalItem(next[at]!))) {
          for (const label of labelsOf([item])) volatile.add(label);
          if (next[at]) for (const label of labelsOf([next[at]!])) volatile.add(label);
        }
      }
      // An evidence digest covers the whole run, including separators. Name
      // its labels rather than claiming to know which line in it changed.
      for (const label of volatile) changes.push({ id, label, why: "changed" });
    }
  }
  if (!changes.length) {
    const index = expected.findIndex((item, at) => actual[at] === undefined || itemKey(item) !== itemKey(actual[at]!));
    if (index >= 0) {
      const item = expected[index]!;
      changes.push({ id: idOf(item), label: item.labels[0] ?? item.selector, why: "changed" });
    }
  }
  return changes;
}
