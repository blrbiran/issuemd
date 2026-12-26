// Round 31: a closed row in the archive file reads, reopens and is lost like
// any closed issue's history. Acceptance 1–5 of the spec.
import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs, zhStarter } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-moved-row-"), "ledger.md", zhStarter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (args: string[]) => {
  const result = await run(args);
  expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result;
};
/** Preview, then the printed next command's token. */
const apply = async (...args: string[]) => {
  const preview = await ok([...args, "--dry-run"]);
  const [, flag, token] = /(--if-unchanged|--if-plan) (\S+)\n?$/u.exec(preview.stderr.trimEnd())!;
  return ok([...args, flag!, token!]);
};
const show = async (file: string, id: string) => JSON.parse((await ok(["show", file, id, "--json"])).stdout);
const check = async (file: string) => JSON.parse((await run(["check", file, "--json"])).stdout);
const w278 = async (file: string) => (await check(file)).diagnostics.warnings.filter(({ code }: any) => code === "W278").map(({ message }: any) => message).join("\n");
/** Remove every frame of this kind and key, superseded records included. */
const cut = (file: string, kind: string, key: string) => {
  let text = read(archiveOf(file)), cuts = 0;
  for (let at; (at = text.indexOf(`<!-- issuemd:archive:v1 kind=${kind} key=${key} `)) >= 0; cuts++) {
    const start = text.lastIndexOf("\n### ", at) + 1, end = text.indexOf("<!-- issuemd:archive:end -->\n", at) + 29;
    text = text.slice(0, start) + text.slice(end);
  }
  expect(cuts).toBeGreaterThan(0);
  writeFileSync(archiveOf(file), text);
};
const copy = (file: string, name: string) => {
  const dir = join(dirname(file), name);
  mkdirSync(dir);
  copyFileSync(file, join(dir, "ledger.md"));
  copyFileSync(archiveOf(file), join(dir, "ledger.archive.md"));
  return join(dir, "ledger.md");
};

/** #1: body with moved rounds, several criteria, two notes (one supersedes). #2 stays closed, #3 open. */
async function ledger() {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, "**现象**：漂移的数字\n\n更多说明\n\n**验收判据**：\n\n1. 连续三轮\n2. 没有告警\n");
  await ok(["new", file, "--title", "第一条", "--body-file", body]);
  for (const title of ["第二条", "第三条"]) await ok(["new", file, "--title", title, "--criteria", "c"]);
  for (const [at, round] of ["甲", "乙", "丙"].entries()) {
    writeFileSync(body, `**复核记录（2026-12-1${at}）**：结果 ${round}\n\n细节 ${round}\n`);
    await ok(["narrow", file, "1", "--note-file", body]);
  }
  await apply("body", file, "1", "--to-archive", "--keep-latest", "1");
  expect(read(archiveOf(file))).toContain("kind=evidence key=1 ");
  await ok(["close", file, "1", "--status", "已修", "--note", "复核通过"]);
  await ok(["close", file, "1", "--note", "更正：第二轮为准", "--supersedes", "1.1"]);
  await ok(["close", file, "2", "--status", "撤回", "--criteria", "不需要"]);
  return file;
}
/** What may differ between a closed issue and the same issue with its row in the archive file. */
const content = ({ table: _t, archiveFile: _a, line: _l, end: _e, snapshot: _s, diagnostics: _d, closeNotes, ...rest }: any) => ({
  ...rest, closeNotes: closeNotes.map(({ line: _line, recordPointerLine: _pointer, ...note }: any) => note),
});

test.skipIf(!archiveWrites)("1: show reads the same content; every line names a place that exists", async () => {
  const file = await ledger();
  const before = await show(file, "1");
  const row = read(file).split("\n").find((line) => line.startsWith("| 1 |"))!;
  const views = async () => {
    const out: string[] = [];
    for (const extra of [["--archived"], ["--body-only"], ["--label", "现象"], ["--label", "验收判据"], ["--label", "验收判据", "--archived"]]) out.push((await ok(["show", file, "1", ...extra])).stdout);
    return out;
  };
  const printed = await views();
  await apply("expunge", file, "1");
  const after = await show(file, "1");
  expect(content(after)).toEqual(content(before));
  expect(after).toMatchObject({ table: "closed", archiveFile: "ledger.archive.md" });
  const archived = read(archiveOf(file)).split("\n");
  expect(archived[after.line - 1]).toBe(row);
  expect(after.end).toBe(after.line);
  for (const { recordPointerLine, line } of after.closeNotes) {
    expect(line).toBeUndefined();
    expect(recordPointerLine).toBe(after.line);
  }
  expect(await views()).toEqual(printed);
  expect((await ok(["show", file, "1"])).stdout.split("\n")[1]).toStartWith(`ledger.archive.md L${after.line}-${after.line}; body ledger.archive.md L`);
  // Another issue reads as before, at its own lines.
  const other = await show(file, "2");
  expect(read(file).split("\n")[other.line - 1]).toStartWith("| 2 |");
  const piped = Bun.spawnSync(["bun", "run", fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url)), "show", "-", "1"], { stdin: Buffer.from(read(file)) });
  expect(piped.exitCode).toBe(3);
  expect(piped.stderr.toString()).toContain("pass its path");
});

test.skipIf(!archiveWrites)("2: reopen after expunge gives what a plain reopen gives", async () => {
  const file = await ledger();
  const plain = copy(file, "plain");
  await apply("expunge", file, "1");
  const preview = await ok(["reopen", file, "1", "--dry-run"]);
  expect(preview.stdout).toContain("-<!-- issuemd:archived-rows: ");
  await ok(["reopen", file, "1"]);
  await ok(["reopen", plain, "1"]);
  expect(read(file).replace("<!-- issuemd:high-water: 3 -->\n", "")).toBe(read(plain).replace("<!-- issuemd:high-water: 3 -->\n", ""));
  const report = await check(file);
  expect(report.diagnostics.errors).toEqual([]);
  // The row frame stays as history: no orphan, nothing missing.
  expect(report.diagnostics.warnings.map(({ code }: any) => code)).not.toContain("W279");
  expect(await w278(file)).toBe("");
});

test.skipIf(!archiveWrites)("3, 4: out, back, edited, out again, and back to the first content", async () => {
  const file = await ledger();
  await apply("expunge", file, "1", "2");
  const first = await show(file, "1");
  await ok(["reopen", file, "2"]); // one of several rows: the other stays moved
  expect((await show(file, "1")).archiveFile).toBe("ledger.archive.md");
  await ok(["reopen", file, "1"]);
  await ok(["rename", file, "1", "第一条改"]);
  await ok(["close", file, "1", "--status", "已修"]);
  await apply("expunge", file, "1");
  expect(await show(file, "1")).toMatchObject({ table: "closed", archiveFile: "ledger.archive.md", summary: "第一条改" });
  await ok(["reopen", file, "1"]);
  await ok(["rename", file, "1", "第一条"]);
  await ok(["close", file, "1", "--status", "已修"]);
  await apply("expunge", file, "1");
  const last = await show(file, "1");
  expect(last.summary).toBe(first.summary);
  expect(last.body.content).toBe(first.body.content);
  expect(await w278(file)).toBe("");
  expect((await check(file)).diagnostics.errors).toEqual([]);
});

test.skipIf(!archiveWrites)("5: whatever is missing behind the row is W278; show and reopen say why", async () => {
  const file = await ledger();
  await apply("expunge", file, "1");
  expect(await w278(file)).toBe("");
  for (const [kind, key] of [["row", "1"], ["record", "1"], ["body", "1"], ["close-note", "1.2"], ["evidence", "1"]] as const) {
    const damaged = copy(file, `${kind}`);
    cut(damaged, kind, key);
    expect(await w278(damaged), kind).toContain(`${kind} ${key} sha256`);
    const before = read(damaged);
    if (kind === "row") {
      for (const verb of ["show", "reopen"]) {
        const result = await run([verb, damaged, "1"]);
        expect(result.code).toBe(3);
        expect(result.stderr).toContain("row frame 1 sha256");
      }
    } else if (kind === "record") expect((await run(["reopen", damaged, "1"])).code).toBe(3);
    expect(read(damaged)).toBe(before);
  }
  const gone = copy(file, "gone");
  rmSync(archiveOf(gone));
  expect((await run(["check", gone])).stdout).toContain("warning W294 x1");
  const shown = await run(["show", gone, "1", "--json"]);
  expect(shown.code).toBe(3);
  expect(JSON.parse(shown.stdout)).toMatchObject({ ok: false, code: 3, id: "1", error: expect.stringContaining("is not beside the ledger (W294)") });
});

test.skipIf(!archiveWrites)("every other write names the reopen command", async () => {
  const file = await ledger();
  await apply("expunge", file, "1");
  const before = read(file);
  for (const args of [["close", file, "1", "--note", "x"], ["status", file, "1", "撤回"], ["rename", file, "1", "x"], ["priority", file, "1", "P1"],
    ["criteria", file, "1", "--add-item", "x", "--dry-run"], ["body", file, "1", "--append", "--body-file", archiveOf(file)], ["split", file, "1"], ["limits", file, "--id", "1"], ["prune", file, "1", "--dry-run"]]) {
    const result = await run(args);
    expect(result.code, args[0]).toBe(2);
    expect(result.stderr, args[0]).toContain(`issuemd reopen ${file} 1`);
  }
  const taken = await run(["new", file, "--id", "1", "--title", "x", "--criteria", "c"]);
  expect(taken.code).toBe(2);
  expect(read(file)).toBe(before);
});

test.skipIf(!archiveWrites)("a refused reopen says which text its line numbers count", async () => {
  const file = await ledger();
  await apply("expunge", file, "2");
  await ok(["new", file, "--title", "第二条", "--criteria", "c"]);
  const result = await run(["reopen", file, "2"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("already has this summary");
});

test.skipIf(!archiveWrites)("sync --archive-lost drops the marker, names the ids and keeps them retired", async () => {
  const file = await ledger();
  await apply("expunge", file, "1", "2");
  rmSync(archiveOf(file));
  const preview = await ok(["sync", file, "--archive-lost", "--dry-run", "--json"]);
  expect(JSON.parse(preview.stdout).lost.map(({ kind, id }: any) => `${kind} ${id}`)).toEqual(["row 1", "row 2"]);
  await apply("sync", file, "--archive-lost");
  expect(read(file)).not.toContain("archived-rows");
  expect(read(file)).toContain("<!-- issuemd:expunged: 1-2 -->");
  expect(await w278(file)).toBe("");
  const shown = await run(["show", file, "1"]);
  expect(shown.code).toBe(1);
  expect(shown.stderr).toMatch(/#1 was expunged \(its row was lost with the archive file; recorded at L\d+\)/);
  expect(read(file)).toMatch(/^> 外移内容已丢失：kind=row key=2 sha256=[0-9a-f]{16}（/mu);
  expect((await check(file)).diagnostics.errors).toEqual([]);
  // The id is still taken, and the ledger can start a new archive file.
  expect((await run(["new", file, "--id", "1", "--title", "x", "--criteria", "c"])).code).toBe(2);
  await apply("close", file, "3", "--status", "已修", "--note", "n");
});

/** The trial on the candidate (round 31). */
test.skipIf(!archiveWrites)("a missing archive sends show and reopen to check, which knows about a renamed ledger", async () => {
  const file = await ledger();
  await apply("expunge", file, "1", "2");
  expect((await run(["check", file])).stdout).toContain("2 of the closed rows are in ledger.archive.md");
  renameSync(archiveOf(file), join(dirname(file), "old.archive.md"));
  for (const args of [["show", file, "1"], ["reopen", file, "1"]]) {
    const refused = await run(args);
    expect(refused.code).toBe(3);
    expect(refused.stderr).toContain("looks for a renamed one");
    expect(refused.stderr).not.toContain("--archive-lost");
  }
  const checked = await run(["check", file]);
  expect(checked.stdout).toContain("copy 'old.archive.md' to 'ledger.archive.md'");
  expect(checked.stderr + checked.stdout).not.toContain("of the closed rows");
});

// ---- findings of the implementation review -------------------------------------

/** What a merge that keeps both sides leaves: one marker line per id. */
const splitMarker = (file: string) => {
  const text = read(file);
  const [, one, two] = /<!-- issuemd:archived-rows: ([^,]+),(\S+) -->/u.exec(text)!;
  writeFileSync(file, text.replace(/<!-- issuemd:archived-rows: .*-->/u, `<!-- issuemd:archived-rows: ${two} -->\n<!-- issuemd:archived-rows: ${one} -->`));
};

test.skipIf(!archiveWrites)("a damaged archived-rows marker stops every write that would rewrite it", async () => {
  const file = await ledger();
  await apply("expunge", file, "1", "2");
  splitMarker(file);
  const before = read(file);
  for (const args of [["reopen", file, "2"], ["new", file, "--title", "x", "--criteria", "c"], ["sync", file, "--expunged", "--dry-run"]]) {
    const refused = await run(args);
    expect(refused.code, args.join(" ")).toBe(3);
    expect(refused.stderr).toContain("E133 at L");
  }
  // The id only the second line names: its one row frame still tells, and the note names the bad line.
  const shown = await run(["show", file, "1"]);
  expect(shown.code).toBe(0);
  expect(shown.stderr).toMatch(/E133 L\d+/u);
  rmSync(archiveOf(file));
  const lost = await run(["sync", file, "--archive-lost", "--dry-run"]);
  expect(lost.code).toBe(3);
  expect(lost.stderr).toContain("E133 at L");
  expect(read(file)).toBe(before);
});

test.skipIf(!archiveWrites)("a lost merge target is on record: --archive-lost runs and W210 stays quiet", async () => {
  const file = await ledger();
  await ok(["close", file, "3", "--status", "并入", "--criteria", "并入 #2"]);
  await apply("expunge", file, "2");
  rmSync(archiveOf(file));
  await apply("sync", file, "--archive-lost");
  expect((await check(file)).diagnostics.warnings.map(({ code }: any) => code)).not.toContain("W210");
});

test.skipIf(!archiveWrites)("check names an expunged row whose marker is gone, with the entry that restores it", async () => {
  const file = await ledger();
  await apply("expunge", file, "2");
  const [marker] = /<!-- issuemd:archived-rows: .*-->/u.exec(read(file))!;
  writeFileSync(file, read(file).replace(`${marker}\n`, ""));
  expect(await w278(file)).toContain(marker);
  writeFileSync(file, read(file).replace(/<!-- issuemd:expunged: .*-->/u, `$&\n${marker}`));
  expect(await w278(file)).toBe("");
  expect((await show(file, "2")).archiveFile).toBe("ledger.archive.md");
  // A row brought back and retired without a move is history, once a table has it.
  await ok(["reopen", file, "2"]);
  expect(await w278(file)).toBe("");
});

test.skipIf(!archiveWrites)("an indented row and a moved id get a message that says what to do", async () => {
  const file = await ledger();
  await apply("expunge", file, "1");
  expect((await run(["compact", file, "--closed-records", "--ids", "1", "--dry-run"])).stderr).toContain("issuemd reopen");
  writeFileSync(file, read(file).replace(/^\| 2 \|/mu, " | 2 |"));
  const refused = await run(["expunge", file, "2", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("remove what stands before it (an indent)");
});

test.skipIf(!archiveWrites)("compact --closed-records --ids takes a suffix id", async () => {
  const file = await ledger();
  await ok(["new", file, "--id", "2b", "--title", "b", "--criteria", "c"]);
  await ok(["close", file, "2b", "--status", "已修", "--keep-body"]);
  expect((await ok(["compact", file, "--closed-records", "--ids", "2b", "--dry-run"])).stderr).toContain("next:");
});
