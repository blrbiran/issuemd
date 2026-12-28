// Round 36: a companion that is not here is not a broken one. A ledger alone
// reads and takes new text; only what needs the moved text says where it is.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { parseLedger } from "../../src/ledger.js";
import { setArchivedPointer } from "../../src/ledger-edit.js";
import { archiveWrites, pinnedDate, tempDir } from "../kit.js";

pinnedDate("2026-12-26");
const root = tempDir("issuemd-absent-");
let seq = 0;
const needsArchive = test.skipIf(!archiveWrites);

const body = (name: string, items: string[]) =>
  `**现象**：${name} 点击后报 500。\n\n**根因**：会话过期未处理。\n\n**验收判据**：${items.length === 1 ? items[0] : `\n${items.map((item, at) => `${at + 1}. ${item}`).join("\n")}`}\n`;
const MANY = ["登录成功", "有回归测试"], ONE = ["登录成功"];

const ok = async (argv: string[]) => {
  const result = await run(argv);
  if (result.code !== 0) throw new Error(`${argv.join(" ")}: ${result.stderr}`);
  return result;
};
/** #1–#3 closed into the companion (#2's row too), #4 and #5 open with several criteria, #6 open with one. */
async function ledgerWithCompanion() {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "L.md"), companion = join(dir, "L.archive.md"), away = join(dir, "away.txt"), input = join(dir, "b.txt");
  for (const [at, items] of [MANY, MANY, MANY, MANY, MANY, ONE].entries()) {
    writeFileSync(input, body(`第${at + 1}条`, items));
    await ok(["new", path, "--title", `问题 ${at + 1}`, "--body-file", input, ...(at === 0 ? ["--create"] : [])]);
  }
  for (const id of ["1", "2", "3"]) await ok(["close", path, id, "--status", "已修", "--note", `复测 ${id}`]);
  await apply(["expunge", path, "2"]);
  copyFileSync(companion, away);
  return { dir, path, companion, away, text: () => readFileSync(path, "utf8"), leave: () => rmSync(companion), comeBack: () => copyFileSync(away, companion) };
}
async function apply(argv: string[]) {
  const preview = JSON.parse((await ok([...argv, "--dry-run", "--json"])).stdout);
  return ok([...argv, ...(preview.ifPlan ?? preview.plan ? ["--if-plan", preview.ifPlan ?? preview.plan] : ["--if-unchanged", preview.ifUnchanged])]);
}
const codes = async (path: string) => {
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  return { strict: report.strict.ok as boolean, warnings: report.diagnostics.warnings as { code: string; file?: string; ids?: string[]; line: number; message: string }[],
    named: report.diagnostics.warnings.map(({ code }: { code: string }) => code) as string[], compaction: report.compaction };
};

for (const id of ["4", "6"]) for (const flags of [[], ["--keep-body"], ["--drop-body"], ["--status", "已修", "--note", "好"], ["--status", "已修", "--drop-body", "--note", "好"]]) {
  needsArchive(`without its companion, close ${id} ${flags.join(" ")} works and makes no new companion`, async () => {
    const at = await ledgerWithCompanion();
    at.leave();
    const before = await run(["show", at.path, id, "--body-only"]);
    const closed = await run(["close", at.path, id, ...flags]);
    expect(closed.stderr).not.toContain("cannot");
    expect(closed.code).toBe(0);
    expect(existsSync(at.companion)).toBe(false);
    expect((await codes(at.path)).strict).toBe(true);
    if (!flags.includes("--drop-body")) {
      expect((await run(["show", at.path, id, "--body-only"])).stdout).toBe(before.stdout);
      at.comeBack();
      await apply(["compact", at.path, "--closed-records"]);
      const back = await codes(at.path);
      expect(back.named).toEqual([]);
      await ok(["reopen", at.path, id]);
      expect((await run(["show", at.path, id, "--body-only"])).stdout).toBe(before.stdout);
    }
  });
}

needsArchive("a batch closes without the companion, and says where the bodies are", async () => {
  const at = await ledgerWithCompanion();
  at.leave();
  const result = await apply(["close", at.path, "4", "5", "6"]);
  expect(result.stderr).toContain("L.archive.md is not here");
  expect(result.stderr).not.toContain("platform");
  expect(existsSync(at.companion)).toBe(false);
  at.comeBack();
  await apply(["compact", at.path, "--closed-records"]);
  expect((await codes(at.path)).named).toEqual([]);
});

needsArchive("a reopened issue's moved notes keep their numbers when it closes again without the companion", async () => {
  const at = await ledgerWithCompanion();
  await ok(["reopen", at.path, "1"]);
  at.leave();
  await ok(["close", at.path, "1", "--status", "已修", "--note", "再测"]);
  await ok(["close", at.path, "1", "--note", "三测"]);
  at.comeBack();
  await apply(["compact", at.path, "--closed-records"]);
  const { closeNotes } = JSON.parse((await run(["show", at.path, "1", "--json"])).stdout);
  expect(closeNotes.map(({ key }: { key: string }) => key).sort()).toEqual(["1.1", "1.2", "1.3"]);
  expect((await codes(at.path)).named).toEqual([]);
});

needsArchive("a preview holds only while the companion stays away, or stays", async () => {
  for (const flags of [[], ["--status", "已修", "--note", "好"]]) for (const start of ["away", "here"] as const) {
    const at = await ledgerWithCompanion();
    if (start === "away") at.leave();
    const argv = ["close", at.path, "4", ...flags];
    const preview = JSON.parse((await ok([...argv, "--dry-run", "--json"])).stdout);
    const token = preview.nextCommand.match(/--if-(?:plan|unchanged) \S+/u)[0].split(" ");
    if (start === "away") at.comeBack(); else at.leave();
    const before = at.text();
    expect((await run([...argv, ...token])).code).toBe(4);
    expect(at.text()).toBe(before);
    if (start === "away") at.leave(); else at.comeBack();
    expect((await run([...argv, ...token])).code).toBe(0);
  }
});

needsArchive("what needs the moved text refuses and says where it is", async () => {
  const at = await ledgerWithCompanion();
  at.leave();
  const before = at.text();
  for (const argv of [["reopen", at.path, "1"], ["reopen", at.path, "2"], ["close", at.path, "1", "--note", "x"], ["show", at.path, "2"],
    ["expunge", at.path, "3", "--dry-run"], ["sync", at.path, "--expunged", "--ids", "1", "--dry-run"]]) {
    const result = await run(argv);
    expect([argv.slice(0, 3).join(" "), result.code === 0]).toEqual([argv.slice(0, 3).join(" "), false]);
    expect(result.stderr).not.toContain("--archive-lost");
    expect(result.stderr).not.toContain("git");
  }
  expect(at.text()).toBe(before);
});

needsArchive("check: one advisory W294 for a companion that is simply not here", async () => {
  const at = await ledgerWithCompanion();
  at.leave();
  const { strict, warnings, compaction } = await codes(at.path);
  expect(strict).toBe(true);
  expect(warnings.map(({ code }) => code)).toEqual(["W294"]);
  expect(warnings[0]).toMatchObject({ file: "L.archive.md", ids: ["2", "1", "3"] });
  expect(warnings[0]!.message).toContain("If only the ledger was copied here, nothing is wrong");
  expect(JSON.stringify(compaction)).not.toContain("--archive-lost");
  expect((await run(["check", at.path, "--strict"])).code).toBe(0);
});

needsArchive("check: a matching sibling or a damaged companion is still W278/W277", async () => {
  const at = await ledgerWithCompanion();
  at.leave();
  copyFileSync(at.away, join(at.dir, "old.archive.md"));
  const renamed = await codes(at.path);
  expect(renamed).toMatchObject({ strict: false, named: ["W278"] });
  expect(renamed.warnings[0]!.message).toContain("copy 'old.archive.md' to 'L.archive.md'");
  rmSync(join(at.dir, "old.archive.md"));
  writeFileSync(at.companion, readFileSync(at.away, "utf8").replaceAll("会话过期", "会话"));
  expect((await codes(at.path)).strict).toBe(false);
  rmSync(at.companion);
  symlinkSync("nowhere", at.companion);
  expect((await codes(at.path)).strict).toBe(false);
  expect((await run(["close", at.path, "4"])).code).not.toBe(0);
});

const git = (dir: string, ...args: string[]) => {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
};
for (const [state, code] of [["never tracked", "W294"], ["deleted in the work tree", "W278"], ["deletion committed", "W294"], ["sparse", "W294"]] as const) {
  needsArchive(`check in git, companion ${state}: ${code}`, async () => {
    const at = await ledgerWithCompanion();
    rmSync(at.away);
    git(at.dir, "init", "-q");
    git(at.dir, "add", "L.md", ...(state === "never tracked" ? [] : ["L.archive.md"]));
    git(at.dir, "commit", "-qm", "x");
    if (state === "sparse") git(at.dir, "update-index", "--skip-worktree", "L.archive.md");
    at.leave();
    if (state === "deletion committed") git(at.dir, "commit", "-qam", "rm");
    const report = await codes(at.path);
    expect(report.named).toEqual([code]);
    if (code === "W278") {
      const command = /git -C \S+ --literal-pathspecs checkout -- (\S+)/u.exec(report.warnings[0]!.message)!;
      git(dirname(at.path), "checkout", "--", command[1]!.replaceAll("'", ""));
      expect((await codes(at.path)).named).toEqual([]);
    }
  });
}

needsArchive("no output recommends --archive-lost", async () => {
  const at = await ledgerWithCompanion();
  at.leave();
  for (const argv of [["check", at.path], ["list", at.path, "--closed"], ["list", at.path, "--closed", "--json", "--with-body"], ["show", at.path, "1"], ["show", at.path, "1", "--json"],
    ["show", at.path, "2"], ["find", at.path, "会话"], ["find", at.path, "会话", "--json"], ["counts", at.path, "--json"], ["compact", at.path, "--closed-records", "--dry-run"],
    ["new", at.path, "--title", "新", "--criteria", "x"], ["close", at.path, "4"], ["check", at.path, "--json"], ["compact", at.path, "--closed-records", "--dry-run"]]) {
    const result = await run(argv);
    expect([argv[0], (result.stdout + result.stderr).includes("--archive-lost")]).toEqual([argv[0], false]);
    expect([argv[0], /for example from git/u.test(result.stdout + result.stderr)]).toEqual([argv[0], false]);
  }
});

needsArchive("a damaged companion: every choice the refusal offers works", async () => {
  for (const [id, before] of [["4", "open"], ["6", "open"], ["6", "reopened"]] as const) {
    const at = await ledgerWithCompanion();
    if (before === "reopened") {
      // Its old note is filed again with it, whatever its body does.
      await ok(["close", at.path, id, "--status", "已修", "--note", "旧"]);
      await ok(["reopen", at.path, id]);
      copyFileSync(at.companion, at.away);
    }
    writeFileSync(at.companion, `${readFileSync(at.away, "utf8")}\n### torn\n<!-- issuemd:archive v1 kind=body key=9 lines=3 sha256=00 -->\n`);
    const refused = await run(["close", at.path, id]);
    expect(refused.code).toBe(3);
    const offered = refused.stderr.match(/--(?:keep|drop)-body/gu) ?? [];
    expect(offered.length > 0).toBe(id === "6" && before === "open");
    const source = at.text();
    for (const flag of offered) {
      writeFileSync(at.path, source);
      expect([flag, (await run(["close", at.path, id, flag])).code]).toEqual([flag, 0]);
    }
  }
});

/** #4 is open and an older client left the pointer to its old backup. */
const withStalePointer = (at: { path: string; text: () => string }) => {
  const lines = at.text().replace(/\n$/u, "").split("\n");
  writeFileSync(at.path, `${setArchivedPointer(lines, parseLedger(at.text()), "4", "0123456789abcdef").join("\n")}\n`);
};

needsArchive("an open issue's own stale pointer is part of the one W294, and a close that drops it says so", async () => {
  const at = await ledgerWithCompanion();
  withStalePointer(at);
  expect((await codes(at.path)).named).toEqual(["W278"]);
  at.leave();
  const away = await codes(at.path);
  expect(away).toMatchObject({ strict: true, named: ["W294"] });
  expect(away.warnings[0]!.ids).toContain("4");
  for (const flags of [[], ["--keep-body"], ["--drop-body"]]) {
    const source = at.text();
    const closed = await ok(["close", at.path, "4", ...flags]);
    expect(closed.stderr).toContain("note: #4's pointer to an older backup, body frame sha256 0123456789abcdef in L.archive.md, is removed");
    expect((await codes(at.path)).strict).toBe(true);
    writeFileSync(at.path, source);
  }
});

needsArchive("a legacy backup whose file is away is W294 for migration and expunge", async () => {
  const dir = join(root, `${++seq}`); mkdirSync(dir);
  const path = join(dir, "L.md"), companion = join(dir, "L.archive.md"), input = join(dir, "b.txt");
  writeFileSync(input, body("旧", MANY));
  await ok(["new", path, "--title", "旧版", "--body-file", input, "--create"]);
  const previous = process.env.ISSUEMD_TEST_CLOSED_RECORDS;
  process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try { await ok(["close", path, "1"]); }
  finally { if (previous === undefined) delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; else process.env.ISSUEMD_TEST_CLOSED_RECORDS = previous; }
  expect(readFileSync(path, "utf8")).toContain("kind=body key=1");
  rmSync(companion);
  const compact = JSON.parse((await ok(["compact", path, "--closed-records", "--dry-run", "--json"])).stdout);
  expect(compact.skipped[0].reason).toContain("is not beside the ledger (W294)");
  const expunge = await run(["expunge", path, "1", "--dry-run"]);
  expect(expunge.code).toBe(3);
  expect(expunge.stderr).toContain("is not beside the ledger (W294)");
});

needsArchive("when a real evidence move needs an absent companion, both verbs name it", async () => {
  const at = await ledgerWithCompanion();
  const input = join(at.dir, "rounds.txt");
  for (const day of ["01", "02", "03"]) {
    writeFileSync(input, `**复测记录（2026-12-${day}）**：复测 ${day}\n`);
    await ok(["body", at.path, "4", "--append", "--body-file", input]);
  }
  await apply(["body", at.path, "4", "--to-archive", "--keep-latest", "2"]);
  at.leave();
  const before = at.text();
  for (const argv of [["compact", at.path, "--bodies", "keep-latest=1"], ["body", at.path, "4", "--to-archive", "--block", "复测记录（2026-12-03）"]]) {
    const result = await run([...argv, "--dry-run"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("is not beside the ledger (W294)");
    expect(result.stderr).not.toContain("no archive frame");
  }
  expect((await run(["body", at.path, "4", "--to-archive", "--keep-latest", "5", "--dry-run"])).code).toBe(0);
  expect(at.text()).toBe(before);
  expect(existsSync(at.companion)).toBe(false);
});

test("batch evidence N=0 refuses even when there are no open issues", async () => {
  const dir = join(root, `${++seq}`); mkdirSync(dir);
  const path = join(dir, "L.md");
  await ok(["new", path, "--title", "唯一", "--criteria", "有回归", "--create"]);
  await ok(["close", path, "1"]);
  const result = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "0", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--keep-latest must be at least 1");
  expect(result.stderr).not.toContain("--block");
});

needsArchive("reopen: criteria that only the absent companion holds point at the file, not at --archive-lost", async () => {
  const at = await ledgerWithCompanion();
  at.leave();
  await ok(["close", at.path, "4", "--drop-body"]);
  const lines = at.text().replace(/\n$/u, "").split("\n");
  const from = lines.findIndex((line) => line.includes("criteria-items:") && line.includes("4"));
  const to = lines.findIndex((line, index) => index > from && line.includes("criteria-items:end"));
  expect(from).toBeGreaterThan(0);
  let heading = from;
  while (!lines[heading]!.startsWith("### ")) heading--;
  lines.splice(heading, to - heading + 1);
  writeFileSync(at.path, `${setArchivedPointer(lines, parseLedger(`${lines.join("\n")}\n`), "4", "0123456789abcdef", "criteria").join("\n")}\n`);
  const refused = await run(["reopen", at.path, "4"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("Put that file beside the ledger");
  expect(refused.stderr).not.toContain("--archive-lost");
});

needsArchive("a batch the damaged companion refuses names no body when none was to be backed up", async () => {
  const at = await ledgerWithCompanion();
  writeFileSync(at.companion, `${readFileSync(at.away, "utf8")}\n### torn\n`);
  const kept = await run(["close", at.path, "4", "5", "--keep-body", "--dry-run"]);
  expect(kept.code).toBe(3);
  expect(kept.stderr).toStartWith("issuemd: ");
  expect(kept.stderr).not.toContain("the bodies of");
  const plain = await run(["close", at.path, "4", "6", "--dry-run"]);
  expect(plain.stderr).toContain("the bodies of #4, #6 cannot be backed up");
  expect(plain.stderr).not.toContain("Choose:");
});
