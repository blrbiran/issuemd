// Round 31: a closed row moved into the archive file (`row` frame) and the
// `archived-rows` marker. The row is moved by hand here, so the readers are
// pinned independently of `expunge`.
import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { payloadSha } from "../../src/archive-file.js";
import { insertRows } from "../../src/archived-row.js";
import { parseRowPayload } from "../../src/frame-dependencies.js";
import { run } from "../../src/cli.js";
import { parseLedger } from "../../src/ledger.js";
import { archiveWrites, tempDir, writerInDirs, zhStarter } from "../kit.js";
import { serializeArchiveFrame } from "../zh.js";

const fixture = writerInDirs(tempDir("issuemd-archived-row-"), "ledger.md", zhStarter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (args: string[]) => {
  const result = await run(args);
  expect(result.code, result.stderr).toBe(0);
  return result;
};
const check = async (file: string) => JSON.parse((await run(["check", file, "--json"])).stdout);
const found = (report: any, code: string) => [...report.diagnostics.errors, ...report.diagnostics.warnings].filter((item: any) => item.code === code);

/** #1 (body, criteria) and #2 (并入 #1), both closed, #3 open. */
async function ledger() {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, "**现象**：漂移的数字\n\n更多说明\n\n**验收判据**：\n\n1. 连续三轮\n2. 没有告警\n");
  await ok(["new", file, "--title", "第一条", "--body-file", body]);
  for (const title of ["第二条", "第三条"]) await ok(["new", file, "--title", title, "--criteria", "c"]);
  await ok(["close", file, "1", "--status", "已修", "--note", "复核通过"]);
  await ok(["close", file, "2", "--status", "并入", "--criteria", "并入 #1"]);
  return file;
}

/** What `expunge` will do, by hand: the row into a frame, the id into both markers. */
function moveRow(file: string, id: string, payload = (row: string) => [row]) {
  const lines = read(file).split("\n");
  const at = lines.findIndex((line) => line.startsWith(`| ${id} |`));
  const row = lines.splice(at, 1)[0]!;
  const frame = serializeArchiveFrame({ kind: "row", key: id, date: "2026-12-24", payload: payload(row) });
  writeFileSync(archiveOf(file), `${read(archiveOf(file)).replace(/\n?$/u, "\n")}\n${frame.join("\n")}\n`);
  const h2 = lines.findIndex((line) => line.startsWith("## "));
  const sha16 = payloadSha(payload(row)).slice(0, 16);
  lines.splice(h2 - 1, 0, "<!-- issuemd:high-water: 3 -->", `<!-- issuemd:expunged: ${id} -->`, `<!-- issuemd:archived-rows: ${id}=${sha16} -->`);
  writeFileSync(file, lines.join("\n").replace(/(<!-- issuemd:high-water: 3 -->\n)([\s\S]*?)\1/u, "$2$1"));
  return { row, sha16 };
}

test("a row frame is exactly one closed row of its own id", () => {
  const row = "| 5 | 已修 | P1 | a \\| b | done |";
  expect(parseRowPayload("5", [row])).toEqual({ row, status: "已修", priority: "P1" });
  for (const [id, payload] of [["6", [row]], ["5", [row, row]], ["5", ["text"]], ["5", ["| 5 | 已修 |"]], ["5", ["| 5-6 | 已修 |  | a | b |"]],
    ["5", ["| 5 | 已修 |  | a | b <!-- issuemd:archived kind=record key=6 sha256=0123456789abcdef --> |"]]] as const) {
    expect(parseRowPayload(id, payload)).toHaveProperty("problem");
  }
});

test.skipIf(!archiveWrites)("a moved row checks clean and is counted in one note", async () => {
  const file = await ledger();
  moveRow(file, "1");
  const report = await check(file);
  for (const code of ["W210", "W265", "W277", "W278", "W279", "W282", "E133"]) expect(found(report, code), code).toEqual([]);
  expect(report.notes).toEqual(["1 of the closed rows is in ledger.archive.md, not in the table"]);
});

test.skipIf(!archiveWrites)("W278 when the archive, the row frame or anything behind it is gone", async () => {
  const gone = await ledger();
  moveRow(gone, "1");
  rmSync(archiveOf(gone));
  const missing = found(await check(gone), "W294");
  expect(missing.length).toBe(1);
  expect(missing[0].ids).toContain("1");

  const cut = async (kind: string) => {
    const file = await ledger();
    moveRow(file, "1");
    const text = read(archiveOf(file));
    writeFileSync(archiveOf(file), text.replace(new RegExp(`### #1 [^\\n]*\\n<!-- issuemd:archive:v1 kind=${kind} [\\s\\S]*?<!-- issuemd:archive:end -->\\n`, "u"), ""));
    expect(read(archiveOf(file))).not.toBe(text);
    return found(await check(file), "W278").map(({ id, message }: any) => `${id} ${message}`).join("\n");
  };
  expect(await cut("row")).toContain("1 #1's row is in ledger.archive.md, but row 1 sha256");
  expect(await cut("record")).toContain("(named by row 1)");
  expect(await cut("body")).toContain("(named by record 1)");

  const bad = await ledger();
  moveRow(bad, "1", (row) => [row, row]);
  expect(found(await check(bad), "W278")[0].message).toContain("not one table row");
});

test.skipIf(!archiveWrites)("E133: a marker that cannot be read, is repeated, or names an id that is not retired", async () => {
  const file = await ledger();
  const { sha16 } = moveRow(file, "1");
  const text = read(file);
  const marker = `<!-- issuemd:archived-rows: 1=${sha16} -->`;
  expect(text).toContain(marker);
  for (const bad of [marker.replace("1=", "1:"), marker.replace(" -->", `,1=${sha16} -->`), marker.replace("1=", "01="), `${marker}\n${marker}`, marker.replace(" -->", `,2=${sha16} -->`)]) {
    writeFileSync(file, text.replace(marker, bad));
    expect(found(await check(file), "E133").length, bad).toBe(1);
  }
  writeFileSync(file, text.replace(marker, `\`\`\`\n${marker.replace("1=", "bad")}\n\`\`\`\n${marker}`));
  expect(found(await check(file), "E133")).toEqual([]);
});

test.skipIf(!archiveWrites)("a row in a table wins over the marker", async () => {
  const file = await ledger();
  const { row } = moveRow(file, "1");
  const back = insertRows(parseLedger(read(file)), [row]);
  if ("problem" in back) throw new Error(back.problem);
  expect(back.lines[back.at - 1]).toBe(row);
  writeFileSync(file, back.lines.join("\n") + "\n");
  rmSync(archiveOf(file));
  const report = await check(file);
  expect(found(report, "W265").map(({ id }: any) => id)).toEqual(["1"]);
  expect(found(report, "W265")[0].message).toContain("issuemd expunge");
  expect(found(report, "W265")[0].message).not.toContain("--to");
  expect(report.notes ?? []).toEqual([]);
});

test.skipIf(!archiveWrites)("find reads the moved row's text, never its record pointer", async () => {
  const file = await ledger();
  moveRow(file, "1");
  const search = async (pattern: string) => JSON.parse((await ok(["find", file, pattern, "--json"])).stdout);
  const hits = await search("第一条");
  expect(hits.matches.map(({ id, table, kind }: any) => ({ id, table, kind }))).toEqual([{ id: "1", table: "closed", kind: "row" }]);
  expect(hits.scope.complete).toBe(true);
  expect((await search("kind=record")).matches).toEqual([]);
});

test.skipIf(!archiveWrites)("a companion without the row frame or what it needs is not called whole", async () => {
  for (const kind of ["row", "record"]) {
    const file = await ledger();
    moveRow(file, "1");
    const from = join(dirname(file), "old.archive.md");
    writeFileSync(from, read(archiveOf(file)).replace("# ledger.md", "# old.md").replace("ledger=ledger.md", "ledger=old.md")
      .replace(new RegExp(`### #1 [^\\n]*\\n<!-- issuemd:archive:v1 kind=${kind} [\\s\\S]*?<!-- issuemd:archive:end -->\\n`, "u"), ""));
    rmSync(archiveOf(file));
    const { message } = found(await check(file), kind === "row" ? "W294" : "W278")[0];
    expect(message).toMatch(new RegExp(`${kind} 1 sha256 [0-9a-f]{16} has no matching frame`, "u"));
    expect(message).not.toContain("one table row");
  }
});
