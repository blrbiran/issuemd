import { afterEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { parseArchive, payloadSha } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { archiveWrites, canonical, tempDir, printedToken, skipOnWin32, WIN32 } from "../kit.js";
import { built } from "../built.js";
import { legacyCloseForm } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const root = tempDir("issuemd-archive-adopt-");
let sequence = 0;

async function copiedLedger() {
  const dir = join(root, String(++sequence));
  mkdirSync(dir);
  const original = join(dir, "old.md");
  const ledger = join(dir, "copied ledger.md");
  const source = join(dir, "old.archive.md");
  const destination = join(dir, "copied ledger.archive.md");
  writeFileSync(original, canonical);
  expect((await run(["close", original, "2"])).code).toBe(0);
  renameSync(original, ledger);
  const argv = ["archive", ledger, "--adopt", source];
  const preview = async () => {
    const result = await run([...argv, "--dry-run", "--json"]);
    expect(result.code).toBe(0);
    const receipt = JSON.parse(result.stdout);
    expect(receipt.nextCommand).toContain("--if-plan");
    return [...argv, "--if-plan", receipt.plan];
  };
  return { ledger, source, destination, argv, preview };
}

afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});

test.skipIf(!archiveWrites)("adopts a renamed ledger's archive and rewrites only the owner header", async () => {
  const { ledger, source, destination, preview, argv } = await copiedLedger();
  const ledgerBytes = readFileSync(ledger);
  const sourceBytes = readFileSync(source);
  const suffix = sourceBytes.subarray(sourceBytes.indexOf(10, sourceBytes.indexOf(10) + 1));
  expect((await run(argv)).code).toBe(2);
  const apply = await preview();
  expect(existsSync(destination)).toBe(false);
  expect((await run(apply)).code).toBe(0);
  expect(readFileSync(destination)).toEqual(Buffer.concat([Buffer.from(ARCHIVE_HEADER("copied ledger.md").join("\n")), suffix]));
  expect(readFileSync(ledger)).toEqual(ledgerBytes);
  expect(readFileSync(source)).toEqual(sourceBytes);
  expect((await run(["check", ledger, "--strict"])).code).toBe(0);
  expect((await run([...argv, "--dry-run"])).code).toBe(3);
});

test.skipIf(!archiveWrites || skipOnWin32(WIN32.binSh))("missing companion advice runs from a different directory through a quoted symlink", async () => {
  const dir = join(root, "owner's dir");
  mkdirSync(dir);
  const original = join(dir, "author's ledger.md");
  const ledger = join(dir, "copied ledger.md");
  const source = join(dir, "author's ledger.archive.md");
  const destination = join(dir, "copied ledger.archive.md");
  const alias = join(root, "ledger alias.md");
  writeFileSync(original, canonical);
  expect((await run(["close", original, "2"])).code).toBe(0);
  renameSync(original, ledger);
  symlinkSync(ledger, alias);
  const originalBytes = readFileSync(ledger);
  const sourceBytes = readFileSync(source);
  for (const input of [alias, relative(process.cwd(), ledger)]) {
    const check = await run(["check", input, "--strict"]);
    expect(check.code).toBe(3);
    const command = /preview recovery: (issuemd archive .*? --dry-run)(?=;|$)/mu.exec(check.stdout)?.[1];
    expect(command).toBeDefined();
    const shell = spawnSync("/bin/sh", ["-c", `bin=$1; issuemd() { node "$bin" "$@"; }; ${command!}`, "advice", built("bin/issuemd.js")], { cwd: root, encoding: "utf8" });
    expect(shell.status).toBe(0);
  }
  expect(existsSync(destination)).toBe(false);
  const preview = await run(["archive", ledger, "--adopt", source, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect((await run(["archive", ledger, "--adopt", source, "--if-plan", JSON.parse(preview.stdout).plan])).code).toBe(0);
  expect((await run(["check", alias, "--strict"])).code).toBe(0);
  expect(readFileSync(ledger)).toEqual(originalBytes);
  expect(readFileSync(source)).toEqual(sourceBytes);
  expect(readFileSync(destination, "utf8").split("\n").slice(2)).toEqual(sourceBytes.toString("utf8").split("\n").slice(2));
});

test.skipIf(!archiveWrites)("a BOM companion blocks loss but is not offered as a runnable adoption preview", async () => {
  const { ledger, source } = await copiedLedger();
  writeFileSync(source, "﻿" + readFileSync(source, "utf8"));
  const check = await run(["check", ledger, "--strict"]);
  expect(check.code).toBe(3);
  expect(check.stdout).toContain("'old.archive.md' beside it holds every frame");
  expect(check.stdout).not.toContain("preview recovery:");
  expect((await run(["sync", ledger, "--archive-lost", "--dry-run"])).code).toBe(2);
});

test.skipIf(!archiveWrites)("recording loss refuses a companion published after planning", async () => {
  const { ledger, source, destination } = await copiedLedger();
  const companion = readFileSync(source, "utf8").replaceAll("old.md", "copied ledger.md");
  renameSync(source, join(dirname(source), "saved.md"));
  const argv = ["sync", ledger, "--archive-lost"];
  const baseline = readFileSync(ledger);
  const preview = await run([...argv, "--dry-run"]);
  expect(preview.code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "ledger-only-before-replace") writeFileSync(destination, companion, { flag: "wx" });
  });
  const applied = await run([...argv, "--if-unchanged", printedToken(preview.stderr), "--json"]);
  expect(applied.code).toBe(4);
  expect(JSON.parse(applied.stdout).reason).toBe("plan-changed");
  expect(readFileSync(ledger)).toEqual(baseline);
  expect(readFileSync(destination, "utf8")).toBe(companion);
});

test.skipIf(!archiveWrites)("refuses an unverifiable owner, missing frame, damaged tail, and duplicate frame", async () => {
  const { source, destination, argv } = await copiedLedger();
  const valid = readFileSync(source, "utf8");
  const header = ARCHIVE_HEADER("old.md").join("\n");
  const unrelated = serializeArchiveFrame({ kind: "body", key: "2", date: "2026-12-01", payload: ["unrelated"] });
  const badKey = serializeArchiveFrame({ kind: "criteria", key: "2", date: "2026-12-01", payload: ["criteria"] }).join("\n").replace("key=2", "key=invalid");
  const badNote = serializeArchiveFrame({ kind: "close-note", key: "2.1", date: "2026-12-01", payload: ["not a close note"] }).join("\n");
  for (const bad of [
    valid.replace("ledger=old.md", "ledger=other.md"),
    `${header}\n\n${unrelated.join("\n")}\n`,
    `${valid}\n### torn\n`,
    valid + valid.slice(header.length),
    `${valid}\n${badKey}\n`,
    `${valid}\n${badNote}\n`,
  ]) {
    writeFileSync(source, bad);
    expect((await run([...argv, "--dry-run"])).code).toBe(3);
    expect(existsSync(destination)).toBe(false);
  }
});

test.skipIf(!archiveWrites)("verifies a nested evidence pointer and preserves inter-frame spacing and EOF", async () => {
  const { ledger, source, destination, argv, preview } = await copiedLedger();
  const evidence = ["历史证据"];
  const evidenceSha = payloadSha(evidence).slice(0, 16);
  const body = [
    "**外移记录**：旧复核", `<!-- issuemd:archived kind=evidence key=2 sha256=${evidenceSha} -->`,
    "```md", "<!-- issuemd:archived kind=evidence key=2 sha256=0000000000000000 -->", "```",
    "",
    "<!-- issuemd:archived kind=body key=99 sha256=aaaaaaaaaaaaaaaa -->",
  ];
  const bodySha = payloadSha(body).slice(0, 16);
  const oldSha = parseArchive(readFileSync(source)).frames[0]!.sha256.slice(0, 16);
  const ledgerText = readFileSync(ledger, "utf8");
  expect(ledgerText).toContain(oldSha);
  writeFileSync(ledger, ledgerText.replace(oldSha, bodySha));
  const header = ARCHIVE_HEADER("old.md").join("\n");
  const bodyFrame = serializeArchiveFrame({ kind: "body", key: "2", date: "2026-12-01", payload: body }).join("\n");
  writeFileSync(source, `${header}\n\n${bodyFrame}`);
  const missing = await run([...argv, "--dry-run"]);
  expect(missing.code).toBe(3);
  expect(missing.stderr).toContain(`evidence 2 sha256 ${evidenceSha} has no matching frame`);
  const evidenceFrame = serializeArchiveFrame({ kind: "evidence", key: "2", date: "2026-12-01", payload: evidence, label: "复核", blocks: 1 }).join("\n");
  const suffix = `\n\n${bodyFrame}\n\n\n${evidenceFrame}`;
  writeFileSync(source, header + suffix);
  expect((await run(await preview())).code).toBe(0);
  expect(readFileSync(destination, "utf8")).toBe(ARCHIVE_HEADER("copied ledger.md").join("\n") + suffix);
});

test.skipIf(!archiveWrites)("refuses an identical source or ledger replacement after preview", async () => {
  const { ledger, source, destination, preview } = await copiedLedger();
  for (const input of [source, ledger]) {
    const apply = await preview();
    renameSync(input, `${input}.before`);
    copyFileSync(`${input}.before`, input);
    expect((await run(apply)).code).toBe(4);
    expect(existsSync(destination)).toBe(false);
  }
});

test.skipIf(!archiveWrites)("checks the source again at publication and never replaces a competing destination", async () => {
  const { source, destination, preview } = await copiedLedger();
  const sourceBytes = readFileSync(source);
  const apply = await preview();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "archive-link") writeFileSync(source, Buffer.concat([sourceBytes, Buffer.from("\n")]));
  });
  expect((await run(apply)).code).toBe(4);
  expect(existsSync(destination)).toBe(false);
  const afterSourceChange = await preview();
  __setTestHook((stage) => { if (stage === "archive-link") writeFileSync(destination, "competing bytes"); });
  expect((await run(afterSourceChange)).code).toBe(4);
  expect(readFileSync(destination, "utf8")).toBe("competing bytes");
});

test.skipIf(!archiveWrites)("a replaced staging entry is neither published nor removed", async () => {
  const { destination, preview } = await copiedLedger();
  const apply = await preview();
  const dir = dirname(destination);
  let replacement: string | undefined;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage !== "archive-link") return;
    replacement = join(dir, readdirSync(dir).find((name) => /^\.issuemd-.*\.tmp$/.test(name))!);
    renameSync(replacement, `${replacement}.original`);
    writeFileSync(replacement, "unreviewed bytes");
  });
  expect((await run(apply)).code).toBe(4);
  expect(existsSync(destination)).toBe(false);
  expect(readFileSync(replacement!, "utf8")).toBe("unreviewed bytes");
});

test.skipIf(!archiveWrites)("directory fsync failure reports the published archive and uncertain durability", async () => {
  const { destination, preview } = await copiedLedger();
  const apply = await preview();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "fsync-dir") throw Object.assign(new Error("directory fsync denied"), { code: "EPERM" });
  });
  const result = await run(apply);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("durability not confirmed");
  expect(existsSync(destination)).toBe(true);
});

test("archive adoption refuses writes under the Windows policy", async () => {
  const previous = process.env.ISSUEMD_TEST_PLATFORM;
  process.env.ISSUEMD_TEST_PLATFORM = "win32";
  try {
    const result = await run(["archive", "ledger.md", "--adopt", "old.archive.md", "--dry-run"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Windows");
  } finally {
    if (previous === undefined) delete process.env.ISSUEMD_TEST_PLATFORM;
    else process.env.ISSUEMD_TEST_PLATFORM = previous;
  }
});
