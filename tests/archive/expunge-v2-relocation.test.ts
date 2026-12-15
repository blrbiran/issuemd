import { expect, test } from "bun:test";
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-15");
const fixture = writerInDirs(tempDir("issuemd-expunge-v2-relocation-"));
const along = (file: string, name: string) => file.replace(/x\.md$/u, name);
async function reviewed(args: string[]) {
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr || preview.stdout).toBe(0);
  const applied = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged, "--json"]);
  expect(applied.code, applied.stderr || applied.stdout).toBe(0);
}

test("a copied ledger can move selected proved IDs without rewriting the original export", async () => {
  const file = fixture(canonical);
  const old = along(file, "closed.md");
  await reviewed(["expunge", file, "1", "5", "--to", old]);
  const before = readFileSync(file);
  const exported = readFileSync(old);
  const copy = along(file, "copied.md");
  const target = along(file, "copied-history.md");
  copyFileSync(file, copy);
  await reviewed(["expunge", copy, "1", "--relocate", "--to", target]);
  expect(readFileSync(file)).toEqual(before);
  expect(readFileSync(old)).toEqual(exported);
  expect(readFileSync(target, "utf8")).toStartWith("# Expunged rows from copied.md\n");
  expect(readFileSync(target, "utf8")).not.toContain("| 5 |");
  const checked = JSON.parse((await run(["check", copy, "--strict", "--json"])).stdout);
  expect(checked.expunged).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: "copied-history.md", ids: [1], proofs: [{ id: "1", state: "verified" }] }),
    expect.objectContaining({ path: "closed.md", ids: [5] }),
  ]));
  const shown = JSON.parse((await run(["show", copy, "5", "--json"])).stdout);
  expect(shown.expungedTo).toBe("closed.md");
  await reviewed(["expunge", copy, "5", "--relocate", "--to", target]);
  const complete = await run(["check", copy, "--strict", "--json"]);
  expect(complete.code, complete.stdout || complete.stderr).toBe(0);
  expect(readFileSync(old)).toEqual(exported);
});

test("relocation refuses a changed old export before creating the recipient", async () => {
  const file = fixture(canonical);
  const old = along(file, "closed.md");
  await reviewed(["expunge", file, "1", "--to", old]);
  writeFileSync(old, readFileSync(old, "utf8").replace("登录页闪烁", "修改的标题"));
  const before = readFileSync(file);
  const target = along(file, "new.md");
  const refused = await run(["expunge", file, "1", "--relocate", "--to", target, "--dry-run"]);
  expect(refused.code, refused.stderr).toBe(3);
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("a previously reviewed relocation rejects an identical replacement source entry", async () => {
  const file = fixture(canonical);
  const old = along(file, "closed.md");
  const target = along(file, "moved.md");
  await reviewed(["expunge", file, "1", "--to", old]);
  const command = ["expunge", file, "1", "--relocate", "--to", target, "--json"];
  const preview = await run([...command, "--dry-run"]);
  expect(preview.code).toBe(0);
  const before = readFileSync(file);
  writeFileSync(old + ".saved", readFileSync(old));
  renameSync(old + ".saved", old);
  const applied = await run([...command, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code).toBe(4);
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});
