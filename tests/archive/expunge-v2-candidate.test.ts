import { expect, test } from "bun:test";
import { proveExpungeOutput } from "../../src/expunge-output-proof.js";
import { MAX_EXPORT_BYTES, type ExportChunkProof } from "../../src/expunge-proof.js";

const owner = "x.md";
const path = "cold.md";
const header = ["| # | 状态 | P | 摘要 | 验收判据 |", "| --- | --- | --- | --- | --- |"] as const;
const previousRow = "| 8 | 已修 | P1 | previous row | proof |";
const selectedRow = "| 8b | 已修 | P1 | original row | proof |";
const unrelatedRow = "| 9 | 已修 | P1 | unregistered row | proof |";
const details = ["真实细节", "second line"];
const selection = [{ id: "8b", row: selectedRow, chunks: [{ kind: "inline", lines: details }] as const }];
// Independently computed using the documented route framing and recorded alias.
const previous = {
  id: "8", owner, path: "../ledger/cold.md", line: 12,
  sha256: "180f0831ee16f32308e5a92ecbb2a4882d76d36da0adb3674a6a7ed4d0c40870",
};
// The independently generated vector from expunge-v2-verification.test.ts.
const selectedProof = { id: "8b", sha256: "b87700a6ca08a99ca74ac00d42c572dfa29a49b0a7b1be0204c0aabffc7aeea2" };
const exported = [
  `# Expunged rows from ${owner}`, "", ...header, previousRow, selectedRow,
  "", "## Attachments of #8b", "", "```", ...details, "```", "",
].join("\n");

const prove = (
  text = exported, selected: Parameters<typeof proveExpungeOutput>[4] = selection,
  existing: Parameters<typeof proveExpungeOutput>[5] = [previous],
) => proveExpungeOutput(Buffer.from(text), owner, path, header, selected, existing);

test("a mixed candidate proves the new suffix while preserving the active alias claim", () => {
  expect(prove()).toEqual({ proofs: [selectedProof] });
});

test("a same-size edit to an active recipient row fails its exact claim", () => {
  expect(prove(exported.replace("previous row", "modified row"))).toEqual({
    problem: "#8: export content digest does not match",
  });
});

test("an altered serialized new attachment fails the selected proof", () => {
  expect(prove(exported.replace("second line", "second Line"))).toEqual({
    problem: "#8b: export content digest does not match",
  });
});

test("a candidate reports the first failed active claim when both rows have changed", () => {
  expect(prove(exported.replace("previous row", "modified row").replace("original row", "changed  row"))).toEqual({
    problem: "#8: export content digest does not match",
  });
});

test("a byte-different serialized table separator fails verification", () => {
  expect(prove(exported.replace(header[1], ` ${header[1]}`), selection, [])).toEqual({
    problem: "#8b: export content digest does not match",
  });
});

test("a duplicate selection fails even though the single serialized row matches both claims", () => {
  expect(prove(exported, [...selection, ...selection])).toEqual({ problem: "#8b: duplicate selected export ID" });
});

test("active claims for the same ID under separate aliases are ambiguous", () => {
  expect(prove(exported, selection, [previous, { ...previous, path }])).toEqual({ problem: "#8: duplicate active export ID" });
});

test("a selected ID cannot overlap an active claim even when the candidate matches both", () => {
  expect(prove(exported, selection, [previous, { ...selectedProof, owner, path, line: 13 }])).toEqual({
    problem: "#8b: selected ID already has an active export proof",
  });
});

test("a raw unrelated row remains outside the authoritative proof set", () => {
  expect(prove(exported.replace(selectedRow, `${unrelatedRow}\n${selectedRow}`), selection, [])).toEqual({ proofs: [selectedProof] });
});

test("an active route owned by another ledger fails with its exact ID", () => {
  expect(prove(exported, selection, [{ ...previous, owner: "other.md" }])).toEqual({
    problem: "#8: v2 route names a different ledger owner",
  });
});

test("a candidate with a different serialized owner is refused", () => {
  expect(prove(exported.replace("from x.md", "from other.md"))).toEqual({
    problem: "#8: export owner does not match the ledger",
  });
});

test("an empty selection is refused even with a verified active recipient", () => {
  expect(prove(exported, [])).toEqual({ problem: "no selected export IDs" });
});

test("the serialized byte budget is checked before inspecting the candidate", () => {
  expect(proveExpungeOutput(Buffer.alloc(MAX_EXPORT_BYTES + 1), owner, path, header, selection, [])).toEqual({
    problem: "export byte budget exhausted",
  });
});

test("the combined claim budget is checked before validating individual IDs", () => {
  expect(prove(exported, selection, Array(100_000).fill(previous))).toEqual({ problem: "export claim budget exhausted (100000-id limit)" });
});

test("the byte work of the planned proof is bounded even when the serialized candidate is small", () => {
  const chunks: ExportChunkProof[] = [{ kind: "inline", lines: Array(65).fill("a".repeat(1024 * 1024)) }];
  expect(prove(exported, [{ id: "8b", row: selectedRow, chunks }])).toEqual({ problem: "export proof byte budget exhausted" });
});

test("a serialized candidate with a late overlong line reports the reader's incomplete result", () => {
  expect(prove(`${exported}\n${"a".repeat(1024 * 1024 + 1)}\n`)).toEqual({
    problem: "#8: archive line exceeds the read budget",
  });
});

test("a new proof must use a canonical recorded path", () => {
  expect(proveExpungeOutput(Buffer.from(exported), owner, "./cold.md", header, selection, [previous])).toEqual({
    problem: "#8b: v2 export route cannot be encoded",
  });
});
