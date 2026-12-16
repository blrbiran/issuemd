import { expect, test } from "bun:test";
import { boundedEvidenceIntent, compareCompactIntent, decodeCompactIntent, decodeEvidenceIntent, encodeCompactIntent, evidenceIntentDigest, intentDateCurrent, MAX_COMPACT_INTENT_TOKEN, verifyCompactIntent, verifyEvidenceIntent, type CompactIntentItem } from "../../src/compact-intent.js";
import { compatibilityFrameIdentities } from "../../src/archive-file.js";

const date = "2026-12-04";
const snapshot = "a".repeat(16);
const hash = (letter: string) => letter.repeat(64);
const binding = { ledger: { real: "/test/台账.md", parent: "2:100" }, options: { bodies: 1, sections: ["## 快照,=:🙂"] }, manifest: "v1:" + hash("f") };
const section: CompactIntentItem = { kind: "section", selector: "## 快照,=:🙂", labels: [], sha256: hash("2"), pointers: [{ key: "s-123456789aba", sha16: "3".repeat(16) }] };
const evidence: CompactIntentItem = { kind: "evidence", selector: "2", labels: ["复核 1", "复核 1"], sha256: hash("4"), pointers: [] };

function mutate(token: string, transform: (payload: string) => string): string {
  const [version, day, payload, digest] = token.split(":");
  return [version, day, transform(payload!), digest].join(":");
}

test("compact v3 round trips Unicode selectors and repeated labels and binds the inputs", () => {
  const token = encodeCompactIntent(date, { snapshot, items: [section, evidence] }, binding);
  expect(token).toMatch(/^v3:2026-12-04:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
  const decoded = decodeCompactIntent(token)!;
  expect(decoded).toMatchObject({ date, snapshot, items: [section, evidence] });
  expect(verifyCompactIntent(decoded, binding)).toBe(true);
  expect(verifyCompactIntent(decoded, { ...binding, ledger: { ...binding.ledger, parent: "2:101" } })).toBe(false);
  expect(verifyCompactIntent(decoded, { ...binding, manifest: undefined })).toBe(false);
  expect(verifyCompactIntent(decoded, { ...binding, options: { ...binding.options, bodies: 2 } })).toBe(false);
  const modified = mutate(token, payload => Buffer.from(Buffer.from(payload, "base64url").toString().replace(hash("2"), hash("1"))).toString("base64url"));
  expect(verifyCompactIntent(decodeCompactIntent(modified)!, binding)).toBe(false);
  expect(verifyCompactIntent(decodeCompactIntent(token.replace(date, "2026-12-03"))!, binding)).toBe(false);
});

test.each([
  ["2026-12-04", "2026-12-04", true], ["2026-12-03", "2026-12-04", true], ["2026-12-02", "2026-12-04", false],
  ["2026-12-05", "2026-12-04", false], ["2026-11-30", "2026-12-01", true], ["2024-02-29", "2024-03-01", true],
  ["2026-02-29", "2026-03-01", false], ["0099-12-31", "0100-01-01", true],
])("token date %s under %s is accepted: %p", (day, current, expected) => {
  expect(intentDateCurrent(day, current)).toBe(expected);
});

test("rejects malformed encoding, schema, unknown kinds and oversize payloads", () => {
  const token = encodeCompactIntent(date, { snapshot, items: [section] }, binding);
  const bom = mutate(token, payload => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(payload, "base64url")]).toString("base64url"));
  expect(decodeCompactIntent(bom)).toBeUndefined();
  expect(decodeCompactIntent(token.replace(date, "2026-02-30"))).toBeUndefined();
  for (const payload of ["a", "e30=", "e30%", "_w", Buffer.from(" ").toString("base64url"), "a".repeat(MAX_COMPACT_INTENT_TOKEN)]) {
    expect(decodeCompactIntent(mutate(token, () => payload))).toBeUndefined();
  }
  for (const value of [null, { snapshot, items: {} }, { snapshot, items: [{ ...section, kind: "unknown" }] },
    { snapshot, items: [{ ...section, selector: "bare" }] }, { snapshot, items: [{ ...section, sha256: "bad" }] },
    { snapshot, items: [{ ...section, extra: "unknown" }] }, { snapshot, items: [{ ...evidence, labels: [] }] }]) {
    expect(decodeCompactIntent(mutate(token, () => Buffer.from(JSON.stringify(value)).toString("base64url")))).toBeUndefined();
  }
});

test("when a run extends, a new occurrence is added even though item count is unchanged", () => {
  const changed = { ...evidence, labels: ["复核 1", "复核 1", "复核 1"], sha256: hash("5") };
  expect(compareCompactIntent([evidence], [changed])).toEqual([{ id: "2", label: "复核 1", why: "added" }]);
  expect(compareCompactIntent([changed], [evidence])).toEqual([{ id: "2", label: "复核 1", why: "gone" }]);
});

test("run boundaries, order, source bytes and pointer changes invalidate the intent", () => {
  const item = { ...evidence, labels: ["A", "B"] };
  expect(compareCompactIntent([item], [item])).toEqual([]);
  expect(compareCompactIntent([section], [{ ...section, pointers: [{ sha16: section.pointers[0]!.sha16, key: section.pointers[0]!.key }] }])).toEqual([]);
  for (const current of [
    [{ ...item, sha256: hash("e") }],
    [{ ...item, labels: ["B", "A"] }],
    [{ ...item, labels: ["A"] }, { ...item, labels: ["B"] }],
    [{ ...item, pointers: [{ key: "2", sha16: "3".repeat(16) }] }],
  ]) expect(compareCompactIntent([item], current)).toContainEqual({ id: "2", label: "A", why: "changed" });
  expect(compareCompactIntent([item], [{ ...item, sha256: hash("9") }])).toEqual([
    { id: "2", label: "A", why: "changed" }, { id: "2", label: "B", why: "changed" },
  ]);
  expect(compareCompactIntent([section], [])).toEqual([{ id: section.selector, label: section.selector, why: "gone" }]);
});

test("the evidence token commits to ordered effects even after diagnostic detail fills the budget", () => {
  const small = boundedEvidenceIntent(date, { snapshot, items: [evidence] }, binding);
  expect(small).toMatch(/^e1:/);
  expect(decodeEvidenceIntent(small)?.items).toEqual([evidence]);
  const large = Array.from({ length: 1000 }, (_, i) => ({ ...evidence, selector: String(i + 1) }));
  const token = boundedEvidenceIntent(date, { snapshot, items: large }, binding);
  expect(token.length).toBeLessThan(400);
  const decoded = decodeEvidenceIntent(token)!;
  expect(decoded.items).toBeUndefined();
  expect(decoded.effect).toBe(evidenceIntentDigest(large));
  expect(decoded.effect).not.toBe(evidenceIntentDigest([...large].reverse()));
  expect(decoded.effect).not.toBe(evidenceIntentDigest(large.slice(0, -1)));
  expect(verifyEvidenceIntent(decoded, binding)).toBe(true);
  expect(verifyEvidenceIntent(decoded, { ...binding, options: { bodies: 2 } })).toBe(false);
  expect(decodeEvidenceIntent(token.replace(date, "2026-02-30"))).toBeUndefined();
  expect(decodeEvidenceIntent(mutate(token, payload => `${payload}=`))).toBeUndefined();
});

test("the frame identity index distinguishes duplicate identities from short-prefix ambiguity", () => {
  const a = { kind: "evidence", key: "2", sha256: hash("a") };
  const b = { ...a, sha256: "a".repeat(16) + "b".repeat(48) };
  const index = compatibilityFrameIdentities([a, a, b, { ...a, key: "3" }]);
  expect(index.prefix("evidence", "2", "a".repeat(16)).map(({ meta }) => meta.sha256)).toEqual([a.sha256, b.sha256]);
  expect(index.exact("evidence", "2", a.sha256)?.meta).toEqual(a);
  expect(index.prefix("evidence", "4", "a".repeat(16))).toEqual([]);
});
