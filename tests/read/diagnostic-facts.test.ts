import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { run } from "../../src/cli.js";
import { diagnosticsField } from "../../src/cli-format.js";

import { tempDir, writerInDirs, zhStarter } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame, serializeCloseNote } from "../zh.js";

const template = zhStarter;
const fixture = writerInDirs(tempDir("issuemd-diagnostic-facts-"), "owner's ledger.md");
const ledger = (top = 5) => template.replace("\n", `\n\n<!-- issuemd:high-water: ${top} -->\n`)
  .replace("## 已关闭", "| 1 | 未决 | P2 | First |\n\n## 已关闭")
  .replace("## 附录", "### Issue 1: First\n\n见本台账 #2。\n\n**Acceptance criteria**: done\n\n## 附录");
const json = async (...argv: string[]) => JSON.parse((await run([...argv, "--json"])).stdout);
const warning = (view: any, code: string) => view.diagnostics.warnings.find((finding: any) => finding.code === code);

test("read diagnostics do not accidentally export an extra field from an internal fact", () => {
  const internal = { code: "W271", line: 3, column: 2, id: "5", message: "reserved", internalDetail: "not a public field" };
  expect(diagnosticsField([], [internal]).diagnostics.warnings).toEqual([
    { code: "W271", line: 3, column: 2, id: "5", message: "reserved", advisory: true },
  ]);
});

test("every full read view keeps code-specific diagnostic fields and cheap views name their scope", async () => {
  const file = fixture(ledger());
  for (const view of [await json("check", file), await json("list", file), await json("counts", file), await json("show", file, "1"), await json("find", file, "First")]) {
    expect(warning(view, "W271")).toMatchObject({ column: 6, advisory: true });
    // Which ids are missing takes the archive file to answer: only check says it.
    expect(warning(view, "W282") !== undefined).toBe("ok" in view && "strict" in view);
  }
  const full = await json("check", file);
  expect(full.diagnostics.warnings).toEqual(full.diagnostics.warnings);
  expect(full.diagnostics.errors).toEqual(full.diagnostics.errors);
  expect(warning(full, "W282")).toMatchObject({ gapScope: "archive-absent", message: expect.stringContaining("3-5") });
});

test("an archive-only close-note reserves its ID without widening the cheap read's inspection", async () => {
  const file = fixture(ledger());
  const archive = file.replace(/\.md$/, ".archive.md");
  const frame = serializeArchiveFrame({ kind: "close-note", key: "5.1", date: "2026-12-17", payload: ["history"] });
  writeFileSync(archive, `${ARCHIVE_HEADER(basename(file)).join("\n")}\n\n${frame.join("\n")}\n`);
  const full = await json("check", file);
  const count = await json("counts", file);
  expect(count.snapshot).toBe(full.snapshot);
  expect(warning(full, "W282")).toMatchObject({ missingIds: [3, 4], gapScope: "archive-checked" });
  expect(warning(count, "W282")).toBeUndefined();
  const retirement = await json("sync", file, "--expunged", "--dry-run");
  expect(retirement.retirement.missing).toEqual([3, 4]);
  expect(retirement.retirement.ids).not.toContain(5);
});

test("archived note reservations never become W271 retirement targets", async () => {
  const file = fixture(ledger().replace("#2。", "#2，#3。"));
  const frame = serializeArchiveFrame({ kind: "close-note", key: "3.1", date: "2026-12-17", payload: ["history"] });
  writeFileSync(file.replace(/\.md$/, ".archive.md"), `${ARCHIVE_HEADER(basename(file)).join("\n")}\n\n${frame.join("\n")}\n`);
  const view = await json("check", file);
  expect(view.diagnostics.warnings.some(({ code, id }: { code: string; id?: string }) => code === "W271" && id === "3")).toBe(false);
  expect(warning(view, "W282").missingIds).toEqual([4, 5]);
  const preview = await json("sync", file, "--expunged", "--dry-run");
  expect(preview.retirement.ids).not.toContain(3);
  const explicit = await json("sync", file, "--expunged", "--ids", "3", "--dry-run");
  expect(explicit.code).toBe(2);
});

test("moving a bare reference or a suffix into evidence does not change gap actions", async () => {
  const file = fixture(ledger(9).replace("#2。", "#7 和 #8b。"));
  const before = await json("check", file);
  const gap = (view: any) => warning(view, "W282").missingIds;
  const actions = async () => Promise.all([
    json("sync", file, "--skipped", "--ids", "7", "--dry-run"),
    json("sync", file, "--skipped", "--ids", "8", "--dry-run"),
    json("sync", file, "--expunged", "--ids", "7", "--dry-run"),
    json("new", file, "--id", "7", "--title", "Reclaim #7", "--criteria", "done", "--dry-run"),
  ]).then(out => out.map(({ code }) => code));
  expect(await actions()).toEqual([2, 0, 0, 0]);
  writeFileSync(file, ledger(9).replace("见本台账 #2。\n\n", ""));
  const frame = serializeArchiveFrame({ kind: "evidence", key: "1", date: "2026-12-17", label: "复核记录（2026-12-17）", blocks: 1,
    payload: ["**复核记录（2026-12-17）**：见本台账 #7 和 #8b。"] });
  writeFileSync(file.replace(/\.md$/u, ".archive.md"), `${ARCHIVE_HEADER(basename(file)).join("\n")}\n\n${frame.join("\n")}\n`);
  const after = await json("check", file);
  expect(gap(after)).toEqual(gap(before));
  expect(after.diagnostics.warnings.find(({ code, id }: any) => code === "W271" && id === "7")).toMatchObject({ file: basename(file).replace(/\.md$/u, ".archive.md"), line: 7 });
  expect(await actions()).toEqual([2, 0, 0, 0]);
});

test("an archived suffix owner protects the numeric family from gap dispositions", async () => {
  const file = fixture(ledger(9).replace("见本台账 #2。\n\n", "").replace("\n\n| 1 | 未决", "\n| 1 | 未决"));
  const archive = file.replace(/\.md$/u, ".archive.md");
  const note = serializeCloseNote("8b", "2026-12-17", 1, ["history"]);
  for (const frame of [
    serializeArchiveFrame({ kind: "row", key: "8b", date: "2026-12-17", payload: ["| 8b | 已修 | P2 | History | verified |"] }),
    serializeArchiveFrame({ kind: "close-note", key: "8b.1", date: "2026-12-17", payload: note }),
  ]) {
    writeFileSync(archive, [...ARCHIVE_HEADER(basename(file)), "", ...frame, ""].join("\n"));
    const report = await json("check", file);
    expect(report.diagnostics.errors).toEqual([]);
    expect(warning(report, "W282").missingIds).not.toContain(8);
    for (const flag of ["--skipped", "--expunged"]) expect((await json("sync", file, flag, "--ids", "8", "--dry-run")).code).toBe(2);
    expect((await json("new", file, "--id", "8", "--title", "Exact ID", "--criteria", "done", "--dry-run")).code).toBe(0);
  }
});

test("a long sparse gap list gives the complete canonical JSON location", async () => {
  const sparse = Array.from({ length: 250 }, (_, i) => i * 2 + 4).join(",");
  const file = fixture(ledger(506).replace("<!-- issuemd:high-water: 506 -->", `<!-- issuemd:high-water: 506 -->\n<!-- issuemd:skipped: ${sparse} -->`));
  const text = (await run(["check", file])).stdout;
  expect(text).toContain("diagnostics.warnings[].missingIds");
  expect(text).toContain("--json");
  expect(warning(await json("check", file), "W282").missingIds).toHaveLength(254);
});
