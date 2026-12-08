import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-round23-");

function fixture(name: string, content: string): string {
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}

test("comment-only supplemental criteria do not block close", async () => {
  const ledger = fixture("comment-only-supplement.md", canonical);
  const body = fixture("comment-only-supplement.body", [
    "**验收判据**：可通过。",
    "",
    "**追加判据**",
    "<!-- no criteria here -->",
    "",
  ].join("\n"));
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);

  const check = JSON.parse((await run(["check", ledger, "--json"])).stdout);
  expect(check.warnings).not.toContainEqual(expect.objectContaining({ code: "W264", id: "2" }));
  expect((await run(["close", ledger, "2", "--drop-body"])).code).toBe(0);
});

test("criteriaOccurrences returns source-preserving canonical and supplement occurrences", async () => {
  const { criteriaOccurrences } = await import("./ledger-edit.js");
  const body = [
    "**验收判据**：",
    "1. 第一条；含字面分号。",
    "",
    "**验收判据**：",
    "2. 第二条。",
    "",
    "**追加判据**：",
    "3. 第三条。",
    "",
    "**关闭时判据**：历史值。",
  ];
  const occurrences = criteriaOccurrences(body, 100);
  expect(occurrences.map(({ line, label, kind }) => ({ line, label, kind }))).toEqual([
    { line: 101, label: "验收判据", kind: "canonical" },
    { line: 104, label: "验收判据", kind: "canonical" },
    { line: 107, label: "追加判据", kind: "supplement" },
  ]);
  expect(occurrences[0]?.lines).toContain("1. 第一条；含字面分号。");
});

test("closed show and batch list expose criteria blocks from the same unique archive", async () => {
  const ledger = fixture("criteria-blocks-archive.md", canonical);
  const body = fixture("criteria-blocks-archive.body", [
    "**现象**：archived evidence",
    "",
    "**验收判据**",
    "1. 原始判据；保留源结构。",
    "",
  ].join("\n"));
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
  expect((await run(["close", ledger, "2", "--criteria", "table-only value", "--drop-body"])).code).toBe(0);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  const listed = JSON.parse((await run(["list", ledger, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  const batch = listed.issues.find(({ id }: { id: string }) => id === "2");
  expect(shown.criteria).toBe("table-only value");
  expect(shown.criteriaSource).toBe("table");
  expect(shown.body.archived).toBe(true);
  expect(shown.criteriaBlocks).toHaveLength(1);
  expect(shown.criteriaBlocks[0].lines).toContain("1. 原始判据；保留源结构。");
  expect(batch.criteriaBlocks).toEqual(shown.criteriaBlocks);
});

