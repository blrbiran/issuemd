import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-append-duplicate-"));
for (const extra of [[], ["--before", "现象"]]) {
  test(`duplicate label reports source coordinates (${extra.length ? "before" : "tail"})`, async () => {
    const file = fixture(canonical);
    const path = `${file}.input.md`;
    writeFileSync(path, "﻿\r\n\r\n**现象**：Another value.\r\n");
    const before = readFileSync(file);
    const args = ["body", file, "2", "--append", "--body-file", path, ...extra, "--dry-run"];
    const result = await run([...args, "--json"]);
    expect(result.code).toBe(2);
    const { conflict, error } = JSON.parse(result.stdout);
    expect(conflict).toEqual({ kind: "duplicate-label", label: "现象", existingLedgerLines: [56], incomingInputLines: [3] });
    expect((await run(args)).stderr.trimEnd()).toBe(error);
    expect(readFileSync(file)).toEqual(before);
  });
}

test("duplicate labels within the input report both input lines after a synthesized head", async () => {
  const file = fixture(canonical);
  const path = `${file}.input.md`;
  writeFileSync(path, "\nOpening prose.\n\n**试验环境**：first.\n\n**试验环境**：second.\n");
  const result = await run(["body", file, "2", "--append", "--body-file", path, "--dry-run", "--json"]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).conflict).toEqual({ kind: "duplicate-label", label: "试验环境", incomingInputLines: [4, 6] });
  expect(readFileSync(file, "utf8")).toBe(canonical);
});
