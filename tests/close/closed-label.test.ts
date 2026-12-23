import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

const dir = tempDir("issuemd-closed-label-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, `${template}\n`);
  return path;
}
async function closedWithOldBody(path: string) {
  const body = join(dir, `body-${++sequence}.txt`);
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n\n1. OLD criterion from the body.\n");
  expect((await run(["new", path, "--title", "label probe", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW criterion written at close time.", "--keep-body"])).code).toBe(0);
}
const criteria = async (path: string) =>
  JSON.parse((await run(["show", path, "1", "--json"])).stdout).criteria as string;

// For a closed issue the table cell is the authoritative criteria; --label
// used to read the archived pre-close body and disagree with show --json with
// no hint that two views existed (dogfood #157).
test("--label 验收判据 on a closed issue reads the table criteria", async () => {
  const path = ledger();
  await closedWithOldBody(path);
  const shown = await run(["show", path, "1", "--label", "验收判据"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("NEW criterion written at close time");
  expect(shown.stdout).not.toContain("OLD criterion from the body");
  const cell = await criteria(path);
  expect(shown.stdout.replace(/^\*\*验收判据\*\*[：:]?[ \t]*\n?/u, "").trim()).toBe(cell);
});

test("--label output minus the label line equals .criteria for a multi-item cell", async () => {
  const path = ledger();
  const body = join(dir, `body-${++sequence}.txt`);
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n\n1. 甲。\n2. 乙。\n");
  expect((await run(["new", path, "--title", "multi", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const cell = await criteria(path);
  const shown = await run(["show", path, "1", "--label", "验收判据"]);
  expect(shown.code).toBe(0);
  const lines = shown.stdout.replace(/\n$/, "").split("\n");
  expect(lines[0]).toMatch(/^\*\*验收判据\*\*[：:]?/u);
  expect(lines.slice(1).join("\n").trim()).toBe(cell);
});

test("--label 判据 is accepted as the criteria label on a closed issue", async () => {
  const path = ledger();
  await closedWithOldBody(path);
  const shown = await run(["show", path, "1", "--label", "判据"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("NEW criterion written at close time");
  expect(shown.stdout).not.toContain("OLD criterion from the body");
});

test("--label 验收判据 --archived reads the archived body and says so", async () => {
  const path = ledger();
  await closedWithOldBody(path);
  const shown = await run(["show", path, "1", "--label", "验收判据", "--archived"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("OLD criterion from the body");
  expect(shown.stderr).toContain("archived");
});

test("--label on a non-criteria block of a closed issue notes the archived source", async () => {
  const path = ledger();
  await closedWithOldBody(path);
  const shown = await run(["show", path, "1", "--label", "现象"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("x");
  expect(shown.stderr).toContain("archived");
});

test("--json --label returns the table criteria as the paragraph", async () => {
  const path = ledger();
  await closedWithOldBody(path);
  const shown = JSON.parse((await run(["show", path, "1", "--json", "--label", "验收判据"])).stdout);
  expect(shown.paragraph).toBe(await criteria(path));
  expect(shown.criteriaSource).toBe("table");
});

test("an open issue still reads its body label", async () => {
  const path = ledger();
  const body = join(dir, `body-${++sequence}.txt`);
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n\n1. open body criteria\n");
  expect((await run(["new", path, "--title", "open probe", "--body-file", body])).code).toBe(0);
  const shown = await run(["show", path, "1", "--label", "验收判据"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("open body criteria");
  expect(shown.stderr).toBe("");
});

test("--archived cannot combine with --body-only; without --label it prints the body (round 37 §7)", async () => {
  const path = ledger();
  await closedWithOldBody(path);
  const archived = await run(["show", path, "1", "--archived"]);
  expect(archived.code).toBe(0);
  expect(archived.stdout).toBe((await run(["show", path, "1", "--body-only"])).stdout);
  expect((await run(["show", path, "1", "--archived", "--body-only"])).code).toBe(2);
  // #494: the way to the same text in JSON exists, and the refusal names it.
  const refused = await run(["show", path, "1", "--archived", "--json"]);
  expect(refused.code).toBe(2);
  expect(JSON.parse(refused.stdout).error).toContain("body.content");
  expect(typeof JSON.parse((await run(["show", path, "1", "--json"])).stdout).body.content).toBe("string");
  expect((await run(["show", path, "1", "--label", "验收判据", "--archived", "--body-only"])).code).toBe(2);
});