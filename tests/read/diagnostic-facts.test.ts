import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { run } from "../../src/cli.js";
import { diagnosticsField } from "../../src/cli-format.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../../src/archive-file.js";
import { tempDir, writerInDirs } from "../kit.js";

const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-diagnostic-facts-"), "owner's ledger.md");
const ledger = (top = 5) => template.replace("\n", `\n\n<!-- issuemd:high-water: ${top} -->\n`)
  .replace("## 已关闭", "| 1 | Open | P2 | First |\n\n## 已关闭")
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
    expect(warning(view, "W282")).toMatchObject({ missingIds: [3, 4, 5] });
  }
  const full = await json("check", file);
  expect(full.warnings).toEqual(full.diagnostics.warnings);
  expect(full.errors).toEqual(full.diagnostics.errors);
  expect(warning(full, "W282")).toMatchObject({ gapScope: "archive-absent", message: expect.stringContaining("3-5") });
  expect(warning(await json("counts", file), "W282")).toMatchObject({ gapScope: "ledger-only" });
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
  expect(warning(count, "W282")).toMatchObject({ missingIds: [3, 4, 5], gapScope: "ledger-only" });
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

test("a long sparse gap list gives the complete canonical JSON location", async () => {
  const sparse = Array.from({ length: 250 }, (_, i) => i * 2 + 4).join(",");
  const file = fixture(ledger(506).replace("<!-- issuemd:high-water: 506 -->", `<!-- issuemd:high-water: 506 -->\n<!-- issuemd:skipped: ${sparse} -->`));
  const text = (await run(["check", file])).stdout;
  expect(text).toContain("diagnostics.warnings[].missingIds");
  expect(text).toContain("--json");
  expect(warning(await json("check", file), "W282").missingIds).toHaveLength(254);
});
