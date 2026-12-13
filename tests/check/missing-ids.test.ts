import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { printedToken, canonical, tempDir, archiveWrites, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 40 C Task 3 (spec §3.3, §11 S3/S5; dogfood #245): W282 lists ids
// missing from the tables (advisory), and `sync --expunged` records them once.

const root = tempDir("issuemd-round40-missing-");

/** canonical (rows 1-6, range 7–20) with rows 5 and 6 gone: 5 and 6 are missing, 7–20 are covered by the range. */
const gapped = canonical
  .replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "")
  .replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", "");
const withPreamble = (markers: string, text = gapped) => text.replace("# Demo Issue 台账\n", `# Demo Issue 台账\n\n${markers}\n`);

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const report = async (path: string, ...extra: string[]) => {
  const result = await run(["check", path, "--json", ...extra]);
  const json = JSON.parse(result.stdout);
  return { code: result.code, w282: json.warnings.filter((w: { code: string }) => w.code === "W282") as { message: string; missingIds: number[] }[], json };
};

test("check JSON uses identical diagnostics for both field names", async () => {
  const { json } = await report(fresh(gapped));
  expect(json.warnings.some((w: { missingIds?: number[] }) => w.missingIds?.includes(5))).toBe(true);
  expect(json.diagnostics).toEqual({ errors: json.errors, warnings: json.warnings });
});

test("sync --expunged previews exact retirement candidates and marker transition", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 22 -->\n<!-- issuemd:expunged: 21 -->"));
  const before = read(path);
  const preview = await run(["sync", path, "--expunged", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const json = JSON.parse(preview.stdout);
  expect(json.retirement).toEqual({ ids: [5, 6, 22], missing: [5, 6, 22], registeredRemoved: [], before: "21", after: "5-6,21-22" });
  expect(json.report).toContain("retire 3 id(s): 5-6,22");
  expect(read(path)).toBe(before);
});

test("sync --expunged --dry-run previews the marker; applying it clears W282 and merges with the existing marker", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 22 -->\n<!-- issuemd:expunged: 21 -->"));
  const before = read(path);
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("+<!-- issuemd:expunged: 5-6,21-22 -->");
  expect(preview.stdout).toContain("-<!-- issuemd:expunged: 21 -->");
  expect(preview.stderr).toContain("apply this reviewed operation:");
  expect(preview.stderr).toContain("next:");
  expect(read(path)).toBe(before);
  const snapshot = /--if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{48})?)/.exec(preview.stderr)?.[1];
  expect(snapshot).toBeTruthy();
  const applied = await run(["sync", path, "--expunged", "--if-unchanged", snapshot!]);
  expect(applied.code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:expunged: 5-6,21-22 -->");
  expect((await report(path, "--strict")).w282).toEqual([]);
  const again = await run(["sync", path, "--expunged"]);
  expect(again.stdout).toBe("(no changes)\n");
});

// #326: the retired set depends on the archive, so apply takes the full S-I
// the preview prints; a bare snapshot is refused (see the test below).
const snapshotOf = (stderr: string) => /--if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{48})?)/.exec(stderr)![1]!;
const syncExpunged = async (path: string) => {
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  return run(["sync", path, "--expunged", "--if-unchanged", snapshotOf(preview.stderr)]);
};

test("sync --expunged adds the marker (and a high-water marker) when none exists; nothing missing is (no changes)", async () => {
  const path = fresh(gapped);
  expect((await syncExpunged(path)).code).toBe(0);
  const text = read(path);
  expect(text).toContain("<!-- issuemd:high-water: 20 -->");
  expect(text).toContain("<!-- issuemd:expunged: 5-6 -->");
  const clean = fresh(canonical);
  const result = await run(["sync", clean, "--expunged"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toBe("(no changes)\n");
  expect(read(clean)).toBe(canonical);
});

test.skipIf(!archiveWrites)("an id held only by a moved round's table in the archive file is not W282 and not recorded", async () => {
  const dir = join(root, `moved${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
  writeFileSync(path, template);
  const stamp = (n: number) => ` <!-- issuemd:seq ${n} 2026-12-02 -->`;
  const body = ["**复测记录（2026-11-01）**" + stamp(1), "一轮", "", "| 编号 | 摘要 |", "|---|---|", "| 4 | 旧引用 |", "",
    "**复测记录（2026-11-02）**" + stamp(2), "二轮", "", "**验收判据**", "- 甲", ""].join("\n");
  writeFileSync(join(dir, "body.md"), body);
  expect((await run(["new", path, "--title", "t1", "--body-file", join(dir, "body.md")])).code).toBe(0);
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", printedToken(dry.stderr)])).code).toBe(0);
  writeFileSync(path, read(path).replace("<!-- issuemd:high-water: 1 -->", "<!-- issuemd:high-water: 6 -->"));
  expect(read(path)).toContain("high-water: 6");
  expect(read(path)).not.toContain("| 4 | 旧引用 |");
  expect((await report(path)).w282[0]!.missingIds).toEqual([2, 3, 5, 6]);
  expect((await syncExpunged(path)).code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:expunged: 2-3,5-6 -->");
});

// dogfood #326: the ids `sync --expunged` retires are chosen partly from the
// archive (an id a moved round's table holds is not a gap). The preview token
// must bind that read: an archive that changes after the preview, with the
// ledger untouched, must refuse the old token instead of retiring a different
// set than the one reviewed.
test.skipIf(!archiveWrites)("sync --expunged refuses an apply when the archive changed after the preview", async () => {
  const dir = join(root, `readset${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  writeFileSync(path, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8"));
  const stamp = (n: number) => ` <!-- issuemd:seq ${n} 2026-12-02 -->`;
  const body = ["**复测记录（2026-11-01）**" + stamp(1), "一轮", "", "| 编号 | 摘要 |", "|---|---|", "| 4 | 旧引用 |", "",
    "**复测记录（2026-11-02）**" + stamp(2), "二轮", "", "**验收判据**", "- 甲", ""].join("\n");
  writeFileSync(join(dir, "body.md"), body);
  expect((await run(["new", path, "--title", "t1", "--body-file", join(dir, "body.md")])).code).toBe(0);
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", printedToken(dry.stderr)])).code).toBe(0);
  writeFileSync(path, read(path).replace("<!-- issuemd:high-water: 1 -->", "<!-- issuemd:high-water: 6 -->"));
  const before = read(path);
  const preview = await run(["sync", path, "--expunged", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const token = JSON.parse(preview.stdout).ifUnchanged as string;
  expect(token).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  // The archive decides that #4 is not a gap; removing it changes the set to
  // {2,3,4,5,6}, so the reviewed token must no longer apply.
  renameSync(path.replace(/\.md$/, ".archive.md"), join(dir, "moved-away.archive.md"));
  expect(read(path)).toBe(before);
  const applied = await run(["sync", path, "--expunged", "--if-unchanged", token]);
  expect(applied.code).toBe(4);
  expect(read(path)).toBe(before);
});

test("sync --expunged refuses a bare snapshot and asks for the S-I the preview printed", async () => {
  const path = fresh(gapped);
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  const bare = /snapshot: ([0-9a-f]{16})\b/.exec(preview.stderr)?.[1];
  expect(bare).toBeTruthy();
  const applied = await run(["sync", path, "--expunged", "--if-unchanged", bare!]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("S-I");
  expect(read(path)).toBe(gapped);
});

// #326: a reviewed subset lets a maintainer confirm a few gaps at a time; the
// rest stay reported by W282 instead of one irreversible all-or-nothing apply.
test("sync --expunged does not infer gaps from an unreadable archive", async () => {
  const path = fresh(gapped);
  mkdirSync(path.replace(/\.md$/, ".archive.md"));
  const result = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("cannot prove the retirement set");
  expect(read(path)).toBe(gapped);
});

test("sync --expunged rechecks an absent archive under the ledger lock", async () => {
  const path = fresh(gapped);
  const preview = await run(["sync", path, "--expunged", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  let reached = false;
  const previous = __setTestHook((stage) => {
    if (stage !== "ledger-only-locked") return;
    reached = true;
    writeFileSync(path.replace(/\.md$/, ".archive.md"), "archive appeared after planning\n");
  });
  try {
    const result = await run(["sync", path, "--expunged", "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    expect(reached).toBe(true);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("dependency changed");
    expect(read(path)).toBe(gapped);
  } finally { __setTestHook(previous); }
});

test("sync --expunged --ids retires only the selected gaps and leaves the rest to W282", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 22 -->\n<!-- issuemd:expunged: 21 -->"));
  const preview = await run(["sync", path, "--expunged", "--ids", "5-6", "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const { retirement, ifUnchanged } = JSON.parse(preview.stdout) as { retirement: { ids: number[] }; ifUnchanged: string };
  expect(retirement.ids).toEqual([5, 6]);
  expect((await run(["sync", path, "--expunged", "--ids", "6", "--ids", "5", "--if-unchanged", ifUnchanged])).code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:expunged: 5-6,21 -->");
  // The unselected gap (22) is still reported.
  expect((await report(path)).w282[0]!.missingIds).toEqual([22]);
});

test("sync --expunged --ids refuses a non-candidate id, an empty set, or use without --expunged", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 22 -->\n<!-- issuemd:expunged: 21 -->"));
  const before = read(path);
  const outside = await run(["sync", path, "--expunged", "--ids", "5,9", "--dry-run"]);
  expect(outside.code).toBe(2);
  expect(outside.stderr).toContain("9");
  expect((await run(["sync", path, "--expunged", "--ids", "  ", "--dry-run"])).code).toBe(2);
  expect((await run(["sync", path, "--ids", "5", "--dry-run"])).code).toBe(2);
  expect(read(path)).toBe(before);
});



test("numeric gap repair carries suffix retirement without inferring that the bare sibling had a row", async () => {
  const text = withPreamble("<!-- issuemd:expunged: 5b -->", gapped.replace("## 附录", "见本台账 #5、#5b 与 #5c。\n\n## 附录"));
  const path = fresh(text);
  const { w282, json } = await report(path);
  expect(w282[0]?.missingIds).toEqual([6]);
  const prose = json.warnings.filter(({ code }: { code: string }) => code === "W271");
  expect(prose.map(({ id }: { id: string }) => id)).toEqual(["5", "5c"]);
  expect(prose[0].message).not.toContain("its row was removed");
  expect((await run(["sync", path, "--expunged", "--ids", "5b", "--dry-run"])).code).toBe(2);
  expect((await run(["sync", path, "--expunged", "--ids", "5", "--dry-run"])).code).toBe(2);
  expect((await syncExpunged(path)).code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:expunged: 5b,6 -->");
  const skipped = fresh(withPreamble("<!-- issuemd:expunged: 5b -->\n<!-- issuemd:skipped: 5 -->"));
  const claimed = await run(["new", skipped, "--id", "5", "--title", "claim the skipped bare id"]);
  expect(claimed.code).toBe(0);
  expect(read(skipped)).toContain("| 5 | 未决 |");
  expect(read(skipped)).toContain("<!-- issuemd:expunged: 5b -->");
});

test("numeric gap repair refuses malformed or duplicate retirement metadata", async () => {
  for (const markers of ["<!-- issuemd:expunged: 5B -->", "<!-- issuemd:expunged: 5b -->\n<!-- issuemd:expunged: 4a -->", "<!-- issuemd:skipped: 4b -->"]) {
    const text = withPreamble(markers);
    const path = fresh(text);
    const result = await run(["sync", path, "--expunged", "--dry-run"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("E133");
    expect(read(path)).toBe(text);
  }
});
