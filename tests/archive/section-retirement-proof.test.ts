import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import * as proof from "../../src/section-retirement-proof.js";

const expected = {
  key: "s-4a7585a6868b",
  sha256: "8ce91d66cfcafcfbd5e81920e21bc0979a64c7fe34dbb7557c7bda9af25a6c4d",
};
const sample = {
  level: 3, title: "证据", occurrence: 2, eol: "\r\n", terminated: true,
  lines: [
    "  ### 证据 ###  ", "", "**外移记录**：原标签  ",
    "<!-- issuemd:archived kind=section key=s-0123456789ab sha256=54480cc5bb9a97a6 -->", " \t",
  ],
  references: [{ key: "s-0123456789ab", sha256: "54480cc5bb9a97a69f4320a5fc0c9136b448c8354bd7cb12fb30e8ce5991478f" }],
} as const;
const independentIdentity = (bytes: Buffer) => {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { sha256, key: `s-${createHash("sha256").update(`issuemd:section-retirement\0${sha256}`).digest("hex").slice(0, 12)}` };
};

test("canonical retirement proof preserves original bytes and physical pointer order", () => {
  const encoded = proof.encodeRetirementProof(sample);
  expect(encoded).toMatchObject({ identity: expected });
  if (!("line" in encoded)) throw new Error(encoded.problem);
  expect(Buffer.byteLength(encoded.line)).toBe(378);
  expect(proof.decodeRetirementProof(Buffer.from(encoded.line), expected)).toEqual(sample);
});

test("a layout cannot take credit for two uses of the same exact frame", () => {
  const repeated = { ...sample, lines: [...sample.lines.slice(0, -1), sample.lines[3]], references: [sample.references[0], sample.references[0]] };
  expect(proof.encodeRetirementProof(repeated)).toMatchObject({ problem: expect.stringContaining("repeated") });
});

test("even a matching full digest does not admit noncanonical proof JSON", () => {
  const encoded = proof.encodeRetirementProof(sample);
  if (!("line" in encoded)) throw new Error(encoded.problem);
  for (const invalid of [encoded.line.replace('{"', '{ "'), encoded.line.replace('"level":3', '"level":2,"level":3'),
    encoded.line.replace('"occurrence":2', '"occurrence":0'), encoded.line.replace('"terminated":true', '"terminated":true,"extra":0')]) {
    const bytes = Buffer.from(invalid);
    expect(proof.decodeRetirementProof(bytes, independentIdentity(bytes))).toHaveProperty("problem");
  }
});

test("a proof refuses ambiguous short references, masked pointers, and impossible EOF", () => {
  const sharedPrefix = sample.references[0].sha256.slice(0, 16);
  const alias = { ...sample.references[0], sha256: `${sharedPrefix}${"b".repeat(48)}` };
  expect(proof.encodeRetirementProof({ ...sample, references: [...sample.references, alias], lines: [...sample.lines.slice(0, -1), sample.lines[3]] })).toHaveProperty("problem");
  expect(proof.encodeRetirementProof({ ...sample, lines: sample.lines.map((line, at) => at === 2 ? `${line}<!--` : line) })).toHaveProperty("problem");
  expect(proof.encodeRetirementProof({ ...sample, terminated: false, lines: [...sample.lines, ""] })).toHaveProperty("problem");
});

test("proof bounds and scalar checks run before a concrete layout is accepted", () => {
  expect(proof.encodeRetirementProof({ ...sample, lines: [...sample.lines, ...Array<string>(508).fill("")] })).toHaveProperty("problem");
  expect(proof.encodeRetirementProof({ ...sample, lines: [...sample.lines, " ".repeat(65_536)] })).toHaveProperty("problem");
  expect(proof.encodeRetirementProof({ ...sample, lines: [...sample.lines, "\ud800"] })).toHaveProperty("problem");
  const encoded = proof.encodeRetirementProof(sample);
  if (!("line" in encoded)) throw new Error(encoded.problem);
  const bytes = Buffer.from(encoded.line);
  expect(proof.decodeRetirementProof(bytes, { ...expected, key: "s-0123456789ab" })).toHaveProperty("problem");
});
