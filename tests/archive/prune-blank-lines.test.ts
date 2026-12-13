import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, printedToken } from "../kit.js";

const dir = tempDir("issuemd-prune-blanks-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(): string {
  const path = join(dir, `${++sequence}.md`);
  // Real ledgers end with a newline; TEMPLATE.md now does too, and a document
  // without a final newline lets `terminate` absorb the residue silently.
  writeFileSync(path, template);
  return path;
}

const trailing = (text: string) => {
  const lines = text.split("\n");
  let count = 0;
  for (let index = lines.length - 1; index >= 0 && lines[index] === ""; index--) count++;
  return count;
};
const maxRunOutsideArchives = (text: string) => {
  let run = 0;
  let best = 0;
  let inArchive = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("<!-- issuemd:kept-body:start -->")) inArchive = true;
    if (inArchive) {
      if (line.startsWith("<!-- issuemd:kept-body:end -->")) inArchive = false;
      continue;
    }
    if (line.trim() === "") { run++; best = Math.max(best, run); } else run = 0;
  }
  return best;
};

async function archivedLedger(): Promise<string> {
  const path = ledger();
  for (const title of ["T1", "T2", "T3"]) {
    const id = (await run(["new", path, "--title", title])).stdout.trim();
    const body = join(dir, `body-${++sequence}.txt`);
    writeFileSync(body, `正文${id}\n`);
    expect((await run(["body", path, id, "--body-file", body, "--append"])).code).toBe(0);
    expect((await run(["close", path, id, "--status", "已修", "--keep-body", "--criteria", `c${id}`])).code).toBe(0);
  }
  return path;
}

async function prune(path: string, id: string) {
  const preview = await run(["prune", path, id, "--dry-run"]);
  if (preview.code !== 0) return preview;
  return run(["prune", path, id, "--confirm", "--if-unchanged", printedToken(preview.stderr)]);
}

// Every pruned block used to leave its own trailing blank line behind; the
// residue piled up in front of the next heading and paid out at EOF (dogfood #162).
test("pruning every block keeps one trailing blank line and no double blank between blocks", async () => {
  const path = await archivedLedger();
  const original = readFileSync(path, "utf8");
  expect(trailing(original)).toBe(1);
  for (const id of ["1", "2", "3"]) {
    const result = await prune(path, id);
    expect(result.code).toBe(0);
    const text = readFileSync(path, "utf8");
    expect(trailing(text)).toBe(1);
    expect(maxRunOutsideArchives(text)).toBeLessThanOrEqual(1);
  }
});

test("pruning the last block alone keeps one trailing blank line", async () => {
  const path = await archivedLedger();
  expect((await prune(path, "3")).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(trailing(text)).toBe(1);
  expect(maxRunOutsideArchives(text)).toBeLessThanOrEqual(1);
});

test("pruning the first block leaves exactly one blank line before the next heading", async () => {
  const path = await archivedLedger();
  expect((await prune(path, "1")).code).toBe(0);
  const lines = readFileSync(path, "utf8").split("\n");
  const next = lines.findIndex((line) => line.startsWith("### #2 "));
  expect(next).toBeGreaterThan(0);
  expect(lines[next - 1]).toBe("");
  expect(lines[next - 2]).not.toBe("");
});

test("prune refuses when user text follows the end marker", async () => {
  const path = await archivedLedger();
  // Insert prose after the first archive's (#1) end marker: the delete span
  // cannot include it, and guessing the boundary would swallow user text.
  const text = readFileSync(path, "utf8").split("\n");
  const marker = text.findIndex((line) => line === "<!-- issuemd:kept-body:end -->");
  text.splice(marker + 1, 0, "", "手写尾注，必须保留。");
  writeFileSync(path, text.join("\n"));
  const preview = await run(["prune", path, "1", "--dry-run"]);
  const result = preview.code === 0
    ? await run(["prune", path, "1", "--confirm", "--if-unchanged", printedToken(preview.stderr)])
    : preview;
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("user text after its end marker");
  expect(readFileSync(path, "utf8")).toBe(text.join("\n"));
});