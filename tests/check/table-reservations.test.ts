import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { printedToken, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 39 #248 (spec §12 item 3): a free table's numbered rows reserve ids
// in an open body; once its round moves to an evidence frame they still do,
// read as if the payload sat under `## 正文`. Moving a round therefore frees
// nothing, and `new` allocates as before the move. Closed-body frames still
// reserve nothing (round 38), and the refusal that can still happen names
// the line and the way out.

const dir = tempDir("issuemd-r39-tables-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;
let sequence = 0;

/** A ledger holding #1 with `body` (its rows 1..), ready to edit. */
async function ledger(body: string): Promise<string> {
  const sub = join(dir, `d${++sequence}`);
  mkdirSync(sub);
  const path = join(sub, "ledger.md");
  writeFileSync(path, template);
  const bodyFile = join(sub, "body.md");
  writeFileSync(bodyFile, `${body}\n**验收判据**\n- 甲\n`);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}
const snapshot = printedToken;
const nextId = async (path: string) => /^\+\| (\d+) \|/m.exec((await run(["new", path, "--title", "probe", "--dry-run"])).stdout)?.[1];

// The old round holds a numbered table: #2 is the next id, #485 is past the high-water mark.
const table = ["| 编号 | 摘要 |", "|---|---|", "| 2 | 旧引用 |", "| 485 | 远处的旧引用 |"];
const rounds = [`**复测记录（2026-11-01）**${stamp(1)}`, "一轮", "", ...table, "", `**复测记录（2026-11-02）**${stamp(2)}`, "二轮", ""].join("\n");

test.skipIf(!archiveWrites)("moving a round with a numbered table does not free ids", async () => {
  const path = await ledger(rounds);
  const before = await nextId(path);
  expect(before).toBe("3");
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.stderr).not.toContain("would free");
  expect(dry.code).toBe(0);
  const written = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(dry.stderr)]);
  expect(written.code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("| 485 |");
  expect(readFileSync(join(path, "..", "ledger.archive.md"), "utf8")).toContain("| 485 | 远处的旧引用 |");
  expect(await nextId(path)).toBe(before);
  expect((await run(["new", path, "--title", "probe", "--dry-run"])).stderr)
    .toContain("note: skipped #2 (reserved by a cited table in archived evidence frame 1); filed #3");
  const explicit = await run(["new", path, "--title", "x", "--id", "485", "--dry-run"]);
  expect(explicit.code).toBe(2);
  expect(explicit.stderr).toContain("archived evidence frame 1");
  expect((await run(["check", path])).code).toBe(0);
});

test.skipIf(!archiveWrites)("moving a custom-status citation into evidence keeps the id reserved", async () => {
  const path = await ledger(rounds.replace(table.join("\n"), [
    "| 编号 | 状态 | Owner |", "|---|---|---|", "| 2 | 待复测 | Q |",
  ].join("\n")));
  writeFileSync(path, readFileSync(path, "utf8").replace("<!-- issuemd:statuses:end -->", "| 待复测 | open |\n<!-- issuemd:statuses:end -->"));
  expect(await nextId(path)).toBe("3");
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code, dry.stderr).toBe(0);
  const applied = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(dry.stderr)]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("| 2 | 待复测 | Q |");
  expect(await nextId(path)).toBe("3");
  expect((await run(["show", path, "2"])).stderr).toContain("cited by a table in archived evidence frame 1");
});

test.skipIf(!archiveWrites)("--all-open moves the round and check lists it as a candidate", async () => {
  const path = await ledger(rounds);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.compaction.candidates.map(({ id }: { id: string }) => id)).toEqual(["1"]);
  expect(json.compaction.skipped ?? []).toEqual([]);
  const dry = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).not.toContain("skip:");
});

test("freed-ids refusal names the line and the header hint", async () => {
  const path = await ledger(["**现象**：甲", "", ...table, ""].join("\n"));
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "甲", "--keep-body"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  const line = text.split("\n").findIndex((entry) => entry.startsWith("| 2 | 旧引用 |")) + 1;
  expect(line).toBeGreaterThan(0);
  const refused = await run(["prune", path, "1", "--to-archive", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain(`#2 at L${line}`);
  expect(refused.stderr).toContain(`L${line} is cited in a table under '## 附录'`);
  expect(refused.stderr).toContain("rename its '#' column");
  expect(readFileSync(path, "utf8")).toBe(text);
});

test.skipIf(!archiveWrites)("closed-body frames still do not reserve", async () => {
  const path = await ledger(["**现象**：甲", "", ...table, ""].join("\n"));
  expect(await nextId(path)).toBe("3");
  const closed = await run(["close", path, "1", "--status", "已修", "--criteria", "甲"]);
  expect(closed.code).toBe(0);
  expect(closed.stderr).toMatch(/note: no longer reserved after the body moved out: #2 was at L\d+, #485 was at L\d+\n/);
  expect(closed.stderr).not.toContain("rename its '#' column");
  expect(readFileSync(join(path, "..", "ledger.archive.md"), "utf8")).toContain("| 485 | 远处的旧引用 |");
  expect(await nextId(path)).toBe("2");
  expect((await run(["new", path, "--title", "x", "--id", "485", "--dry-run"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("after the move, W271 does not advise filing a frame-cited id, and new and show agree", async () => {
  const path = await ledger(["**现象**：见 #2", "", rounds].join("\n"));
  const warned = (json: { diagnostics: { warnings: { code: string; id?: string }[] } }) => json.diagnostics.warnings.filter(({ code, id }) => code === "W271" && id === "2");
  expect(warned(JSON.parse((await run(["check", path, "--json"])).stdout))).toEqual([]);
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(dry.stderr)])).code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("| 2 | 旧引用 |");
  expect(warned(JSON.parse((await run(["check", path, "--json"])).stdout))).toEqual([]);
  const explicit = await run(["new", path, "--title", "x", "--id", "2", "--dry-run"]);
  expect(explicit.code).toBe(2);
  expect(explicit.stderr).toContain("issuemd new: id 2 is reserved: a table in archived evidence frame 1 cites it");
  const next = await run(["new", path, "--title", "probe", "--dry-run"]);
  expect(next.stderr).toContain("#2 (reserved by a cited table in archived evidence frame 1)");
  expect(next.stderr).not.toContain("re-run the preview:");
  expect(next.stdout).not.toContain("+<!-- issuemd:skipped: 2 -->");
  const shown = await run(["show", path, "2"]);
  expect(shown.code).toBe(1);
  expect(shown.stderr).toContain("issuemd show: #2 is not tracked, but is cited by a table in archived evidence frame 1");
});
