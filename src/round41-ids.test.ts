import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 41 A8 A9 A14 E4: W282 restore hint, W271 "registered, row removed"
// ids are retired by `sync --expunged`, suffixed jumps are recorded.

const root = tempDir("issuemd-round41-ids-");
const dropped = canonical.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "");
const citing = (prose: string, text: string) => text.replace("## 附录", `${prose}\n\n## 附录`);

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const warnings = async (path: string, code: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === code) as { id?: string; message: string; missingIds?: number[] }[];
const snapshotOf = (stdout: string) => /snapshot[: ]+(\S+)/.exec(stdout)?.[1] ?? JSON.parse(stdout).snapshot;

test("A9: a cited removed row is retired by sync --expunged; W271 and W282 then stay quiet", async () => {
  const path = fresh(citing("见 #5 的后续。", dropped));
  const [w271] = await warnings(path, "W271");
  expect(w271!.id).toBe("5");
  expect(w271!.message).toContain("records it as retired");
  expect(w271!.message).toContain("add a source prefix");
  expect(w271!.message).not.toContain("(or expunged)");
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toMatch(/issuemd:expunged: [^>]*\b5\b/);
  const applied = await run(["sync", path, "--expunged", "--confirm", "--if-unchanged", snapshotOf(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(await warnings(path, "W271")).toEqual([]);
  expect(await warnings(path, "W282")).toEqual([]);
});

test("a close-note-held id cited in prose is not retired by sync --expunged", async () => {
  const path = fresh(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--drop-body"])).code).toBe(0);
  const text = read(path).replace(/\| 2 \|[^\n]*\n/, "");
  writeFileSync(path, citing("见 #2 的后续。", text));
  expect(await warnings(path, "W282")).toEqual([]);
  const found = (await warnings(path, "W271")).filter((w) => w.id === "2");
  for (const w of found) expect(w.message).not.toContain("records it as retired");
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.stdout).not.toMatch(/issuemd:expunged:[^>]*\b2\b/);
});
