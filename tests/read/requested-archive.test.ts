import { expect, test } from "bun:test";
import { basename, join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { archivedPointerLine, recordPointerText } from "../../src/record-pointer.js";
import { parseArchive, payloadSha } from "../../src/archive-file.js";
import { canonical, pinnedDate, tempDir } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const date = "2026-12-01";
pinnedDate(date);
const ledgerAndArchive = () => {
  const path = join(tempDir("issuemd-requested-"), "L.md");
  const archive = path.replace(/\.md$/u, ".archive.md");
  const write = (frames: Parameters<typeof serializeArchiveFrame>[0][]) => writeFileSync(archive,
    [...ARCHIVE_HEADER(basename(path)), ...frames.flatMap(frame => ["", ...serializeArchiveFrame(frame)])].join("\n") + "\n");
  return { path, archive, write };
};
const payload = ["### Issue 1: 已修正表头错位", "", "**现象**：backed up"];
const sha = payloadSha(payload).slice(0, 16);
const bodyFrame = { kind: "body" as const, key: "1", date, payload };
const json = async (...argv: string[]) => {
  const result = await run([...argv, "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
};
const codes = (view: { diagnostics: { warnings: { code: string }[] } }) => view.diagnostics.warnings.map(({ code }) => code);
const firstClosed = (view: { issues: { id: string }[] }) => view.issues.find(({ id }) => id === "1");

function recordLedger(recordSha: string, moved = false) {
  const oldRow = canonical.split("\n").find(line => line.startsWith("| 1 | 已修 |"))!;
  const base = oldRow.replace(/\|\s*$/u, "");
  return canonical.replace(oldRow, `${moved ? `${base.slice(0, base.lastIndexOf("|") + 1)} summary（全文已外移） ` : base}${recordPointerText("1", recordSha)} |`);
}

test("legacy archive failures appear in the diagnostics of the views that read them", async () => {
  const { path, archive, write } = ledgerAndArchive();
  writeFileSync(path, canonical + `\n${archivedPointerLine("1", sha, "body")}\n`);
  for (const damaged of [false, true]) {
    if (damaged) {
      write([bodyFrame]);
      writeFileSync(archive, readFileSync(archive, "utf8").replace("backed up", "edited"));
    }
    const expected = damaged ? ["W277", "W278"] : ["W294"];
    const shown = await json("show", path, "1");
    const listed = await json("list", path, "--closed", "--with-body");
    expect(shown.bodyUnavailable).toMatchObject({ id: "1", archiveFile: "L.archive.md" });
    expect(firstClosed(listed)).toMatchObject({ bodyUnavailable: shown.bodyUnavailable });
    expect(codes(shown).filter(code => ["W277", "W278", "W294"].includes(code))).toEqual(expected);
    expect(codes(listed).filter(code => ["W277", "W278", "W294"].includes(code))).toEqual(expected);
  }
});

test("an unreadable record root does not prove its criteria pointer is missing", async () => {
  const { path } = ledgerAndArchive();
  writeFileSync(path, recordLedger("0123456789abcdef", true));
  for (const args of [["show", path, "1"], ["list", path, "--closed", "--with-body"]]) {
    const view = await json(...args);
    const issue = view.issues ? firstClosed(view) : view;
    expect(issue).toMatchObject({ recordUnavailable: expect.stringContaining("not beside"), closeNotesComplete: false, criteriaItems: [] });
    expect(issue.criteriaUnavailable).toBeUndefined();
    expect(codes(view)).toContain("W294");
  }
});

test("an open body's missing evidence is diagnosed by both body views", async () => {
  const { path } = ledgerAndArchive();
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。",
    `**验收判据**：重启后保持上次宽度。\n\n**外移记录**：复核已外移\n${archivedPointerLine("2", sha, "evidence")}`);
  expect(source).not.toBe(canonical);
  writeFileSync(path, source);
  const line = source.split("\n").findIndex(text => text.includes("kind=evidence")) + 1;
  for (const args of [["show", path, "2"], ["list", path, "--open", "--with-body"]]) {
    const view = await json(...args);
    expect(view.diagnostics.warnings.find(({ code }: { code: string }) => code === "W294")).toMatchObject({ line, ids: ["2"] });
  }
});

test("record views skip unrelated companion payloads and open the manifest only when needed", async () => {
  const { path, archive, write } = ledgerAndArchive();
  const member = archivedPointerLine("1", sha, "body");
  const record = [member];
  writeFileSync(path, recordLedger(payloadSha(record).slice(0, 16)));
  write([bodyFrame, { kind: "record", key: "1", date, payload: record },
    { kind: "body", key: "99", date, payload: Array.from({ length: 1000 }, (_, n) => `log ${n} ${"text ".repeat(30)}`) }]);
  const frames = parseArchive(readFileSync(archive)).frames;
  const stage: string[] = [];
  __setTestHook(name => { stage.push(name); });
  try {
    await json("show", path, "2");
    await json("list", path, "--open", "--with-body");
    expect(stage.filter(s => /archive-(buffered-scan|manifest-read)/u.test(s))).toEqual([]);
    stage.length = 0;
    const shown = await json("show", path, "1");
    expect(shown.body).toMatchObject({ source: "archive-file", frameLine: frames[0]!.line, payloadLine: frames[0]!.line + 3 });
    expect(stage.filter(s => /archive-(buffered-scan|manifest-read)/u.test(s))).toEqual(["archive-manifest-read"]);
    expect(stage.filter(s => s === "issue-archive-payload")).toHaveLength(2);
    writeFileSync(archive, readFileSync(archive, "utf8").replace("log 999", "edited"));
    const reread = await json("show", path, "1");
    expect(reread.body).toEqual(shown.body);
    expect(codes(reread)).not.toContain("W277");
    expect(codes(await json("check", path))).toContain("W277");
  } finally { __setTestHook(undefined); }
});
