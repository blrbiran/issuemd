import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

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
const warnings = async (path: string, code: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === code) as { id?: string; message: string; missingIds?: number[] }[];
const snapshotOf = (stdout: string) =>
  /--if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{48})?)/.exec(stdout)?.[1] ?? /snapshot[: ]+(\S+)/.exec(stdout)?.[1] ?? JSON.parse(stdout).snapshot;

test("A9: a cited removed row is retired by sync --expunged; W271 and W282 then stay quiet", async () => {
  const path = fresh(citing("见 #5 的后续。", dropped));
  const [w271] = await warnings(path, "W271");
  expect(w271!.id).toBe("5");
  expect(w271!.message).toContain(`issuemd sync ${ledgerArgument(path)} --expunged --ids 5 --dry-run`);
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

