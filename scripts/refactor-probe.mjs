#!/usr/bin/env node
// Rehearse refactors against two local builds, with original preview tokens.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [baselineArg, candidateArg, mode = "parity"] = process.argv.slice(2);
if (!baselineArg || !candidateArg || !["parity", "bench", "e2e"].includes(mode)) {
  console.error("usage: node scripts/refactor-probe.mjs BASELINE_BUILD CANDIDATE_BUILD [parity|bench|e2e]");
  process.exit(2);
}
const defaultCases = [
  ["5k-check", ["check", "ledger.md", "--json"]],
  ["5k-list", ["list", "ledger.md", "--with-body", "--json"]],
  ["5k-close-preview", ["close", "ledger.md", "2", "--dry-run", "--json"]],
  ["8k-frame-check", ["check", "ledger.md", "--json"]],
];
const archiveTarget = "Probe target";
const archiveNeedle = "archive probe needle";
const largePaddingFrames = 100;
const cases = new Map([
  ...defaultCases,
  ["5k-show", ["show", "ledger.md", "550", "--json"]],
  ["5k-priority-batch", ["priority", "ledger.md", ...Array.from({ length: 550 }, (_, i) => String(550 - i)), "P0", "--dry-run", "--json"]],
  ["small-show", ["show", "ledger.md", "2", "--json"]],
  // Select the heavier workloads explicitly to keep the default suite short.
  ["100mb-archive-check", ["check", "ledger.md", "--json"]],
  ["100mb-archive-check-advice", ["check", "ledger.md"]],
  ["100mb-archive-siblings", ["check", "ledger.md", "--json"]],
  ["100mb-archive-close-patch", ["close", "ledger.md", "2", "--dry-run", "--archive-patch", "--json"]],
  ["100mb-archive-read", ["read", "ledger.md", archiveTarget, "--archived"]],
  ["100mb-archive-find", ["find", "ledger.md", archiveNeedle, "--json"]],
  ["5mb-archive-find-dense", ["find", "ledger.md", archiveNeedle, "--json"]],
  ["68k-similar-frame-check", ["check", "ledger.md", "--json"]],
]);
const selection = process.env.ISSUEMD_PROBE_CASE;
const roundsArg = process.env.ISSUEMD_PROBE_ROUNDS ?? "5";
const rounds = Number(roundsArg);
if (mode === "bench" || mode === "e2e") {
  if (selection !== undefined && !cases.has(selection)) {
    console.error(`ISSUEMD_PROBE_CASE must be one of: ${[...cases.keys()].join(", ")}`);
    process.exit(2);
  }
  if (!/^[1-9]\d*$/.test(roundsArg) || !Number.isSafeInteger(rounds)) {
    console.error("ISSUEMD_PROBE_ROUNDS must be a positive integer");
    process.exit(2);
  }
}
const builds = [baselineArg, candidateArg].map((arg) => resolve(arg));
for (const dir of builds) assert.ok(existsSync(join(dir, "bin/issuemd.js")), `missing build: ${dir}`);
const parent = mode !== "parity" && process.env.ISSUEMD_PROBE_SCRATCH
  ? resolve(process.env.ISSUEMD_PROBE_SCRATCH)
  : join(root, ".superpowers", "sdd");
mkdirSync(parent, { recursive: true });
const cwd = mkdtempSync(join(parent, "refactor-probe-"));
const ledger = join(cwd, "ledger.md");
const archive = join(cwd, "ledger.archive.md");
const destination = join(cwd, "rows.md");
const canonical = readFileSync(join(root, "fixtures/canonical-clean.md"), "utf8");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ISSUEMD_TEST_")));
Object.assign(env, { TZ: "UTC", ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: "2026-12-04" });

function reset(bytes, archived) {
  writeFileSync(ledger, bytes);
  if (archived !== undefined) writeFileSync(archive, archived);
  else if (existsSync(archive)) unlinkSync(archive);
  if (existsSync(destination)) unlinkSync(destination);
}
const timeoutMs = 60_000;
function child(jsArgs, { encoding, input } = {}) {
  const result = spawnSync(process.execPath, jsArgs, { cwd, env, encoding, input, maxBuffer: 32 * 1024 * 1024, timeout: timeoutMs });
  if (result.error || result.signal) throw result.error ?? new Error(`probe killed by ${result.signal}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
function cli(build, args, encoding, input) {
  return child([join(build, "bin/issuemd.js"), ...args], { encoding, input });
}
function measureCli(build, args) {
  return new Promise((resolve, reject) => {
    const begin = performance.now();
    const cliProcess = spawn(process.execPath, [join(build, "bin/issuemd.js"), ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let firstStdoutMs = null;
    let error;
    cliProcess.on("error", (cause) => { error ??= cause; });
    cliProcess.stdout.on("error", (cause) => { error ??= cause; });
    cliProcess.stderr.on("error", (cause) => { error ??= cause; });
    cliProcess.stdout.on("data", (chunk) => {
      if (chunk.length === 0) return;
      firstStdoutMs ??= performance.now() - begin;
      stdoutBytes += chunk.length;
    });
    cliProcess.stderr.on("data", (chunk) => { stderrBytes += chunk.length; });
    const timeout = setTimeout(() => {
      error ??= new Error(`CLI timed out after ${timeoutMs} ms`);
      cliProcess.kill("SIGKILL");
    }, timeoutMs);
    cliProcess.once("close", (status, signal) => {
      const wallMs = performance.now() - begin;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve({ wallMs, firstStdoutMs, stdoutBytes, stderrBytes, status, signal });
    });
  });
}

function measureInProcess(build, args) {
  const code = `const { run } = await import(${JSON.stringify(pathToFileURL(join(build, "src/cli.js")).href)});
    const result = await run(${JSON.stringify(args)});
    const cpu = process.cpuUsage();
    console.log(JSON.stringify({code: result.code, stdoutBytes: Buffer.byteLength(result.stdout), stderrBytes: Buffer.byteLength(result.stderr), cpuMs: (cpu.user + cpu.system) / 1000, maxRssKiB: process.resourceUsage().maxRSS}));`;
  const begin = performance.now();
  const measured = child(["--input-type=module", "-e", code], { encoding: "utf8" });
  const wallMs = performance.now() - begin;
  assert.equal(measured.status, 0, measured.stderr);
  return { wallMs, ...JSON.parse(measured.stdout) };
}

const disk = () => [ledger, archive, destination].map((file) => existsSync(file) ? readFileSync(file) : null);

if (mode === "parity") {
  const readCases = [
    ["check", "ledger.md", "--json"], ["check", "ledger.md", "--strict"], ["check", "-", "--json"],
    ["list", "ledger.md", "--all", "--with-body", "--json"], ["show", "ledger.md", "2", "--json"],
    ["show", "ledger.md", "999", "--json"], ["limits", "ledger.md", "--id", "2", "--json"],
    ["find", "ledger.md", "侧栏", "--json"], ["counts", "ledger.md", "--json"],
    ["read", "ledger.md", "正文"], ["read", "-", "正文"],
  ];
  const writeCases = [
    ["status", "ledger.md", "2", "观察"], ["rename", "ledger.md", "2", "新标题 | 对照"],
    ["priority", "ledger.md", "2", "P0"],
    ["status", "ledger.md", "4", "3", "2", "观察"], ["priority", "ledger.md", "4", "2", "P0"],
    ["close", "ledger.md", "2"], ["close", "ledger.md", "3", "2", "--note", "已验证", "--status", "已修"],
    ["close", "ledger.md", "2", "--keep-body"], ["close", "ledger.md", "2", "--drop-body"],
    ["close", "ledger.md", "2", "--note", "已验证", "--status", "已修"],
    ["reopen", "ledger.md", "1"], ["expunge", "ledger.md", "1", "--to", "rows.md"],
  ];
  const malformed = Buffer.concat([Buffer.from(canonical), Buffer.from([0xc0, 0xaf, 10])]);
  // The public API is gated by its committed declaration snapshot
  // (tests/bin.test.ts), not here: the baseline may predate the 0.2.0 façade.
  let comparisons = 0;
  // Intentional differences are data, scoped by argv like golden-normalize's
  // <OPDIG>. Spec §10 and the 2026-12-09 owner ruling: since 9db94fe the
  // `expunge … --to` token's operation segment binds the target's state, so
  // the two builds print different tokens and each refuses the other's. For
  // that argv only, the token is masked in preview and stderr, each build
  // applies its OWN token, and HEAD refusing the frozen token is pinned.
  const ownTokenOnly = (args) => args[0] === "expunge" && args.includes("--to");
  const maskToken = (text) => String(text)
    .replace(/"(ifUnchanged|plan)":"[^"]*"/g, '"$1":"<TOKEN>"')
    .replace(/--if-(unchanged|plan) [^\s"'\\]+/g, "--if-$1 <TOKEN>");
  const masked = ({ status, stdout, stderr }) => ({ status, stdout: maskToken(stdout), stderr: maskToken(stderr) });
  function replayOwnToken(args, source, afterPreview, archiveBytes) {
    reset(source, archiveBytes);
    const preview = [...args, "--dry-run", "--json"];
    const plans = builds.map((dir) => cli(dir, preview, "utf8"));
    assert.equal(plans[0].status, 0, plans[0].stderr);
    assert.deepEqual(masked(plans[1]), masked(plans[0]), `${preview.join(" ")} (token masked)`);
    comparisons++;
    const tokens = plans.map((plan) => JSON.parse(plan.stdout).ifUnchanged);
    assert.ok(tokens.every((token) => typeof token === "string"), preview.join(" "));
    // Round 75: the frozen base now includes the 2026-12-09 change, so the two
    // builds normally print the same token. A base that predates it still
    // works: each build applies its own token below, and the candidate must
    // refuse the older one.
    const results = builds.map((dir, index) => {
      reset(afterPreview, archiveBytes);
      const result = cli(dir, [...args, "--if-unchanged", tokens[index], "--json"]);
      return { result, written: disk() };
    });
    assert.equal(results[0].result.status, 0, String(results[0].result.stderr));
    assert.deepEqual(masked(results[1].result), masked(results[0].result), `${args.join(" ")} (own tokens)`);
    assert.deepEqual(results[1].written, results[0].written, `published bytes: ${args.join(" ")} (own tokens)`);
    comparisons++;
    // Candidate only: the frozen build's token is refused (E132, exit 4) only
    // when the two builds bind different bytes (a base predating 2026-12-09).
    if (tokens[0] === tokens[1]) return;
    reset(afterPreview, archiveBytes);
    const untouched = disk();
    const refused = cli(builds[1], [...args, "--if-unchanged", tokens[0], "--json"], "utf8");
    assert.equal(refused.status, 4, refused.stderr);
    assert.match(refused.stdout + refused.stderr, /E132/);
    assert.deepEqual(disk(), untouched, `frozen token must write nothing: ${args.join(" ")}`);
    comparisons++;
  }
  function replay(args, source, afterPreview = source, tokenIsValid = () => true, archiveBytes) {
    if (ownTokenOnly(args)) return replayOwnToken(args, source, afterPreview, archiveBytes);
    reset(source, archiveBytes);
    const preview = [...args, "--dry-run", "--json"];
    const plans = builds.map((dir) => cli(dir, preview, "utf8"));
    assert.deepEqual(plans[1], plans[0], preview.join(" "));
    assert.equal(plans[0].status, 0, plans[0].stderr);
    comparisons++;
    // Keep identity equal but never substitute, redact or rebuild the token.
    for (const plan of plans) {
      const data = JSON.parse(plan.stdout);
      const token = data.plan ?? data.ifUnchanged;
      assert.ok(typeof token === "string" && tokenIsValid(token), preview.join(" "));
      const apply = [...args, data.plan ? "--if-plan" : "--if-unchanged", token, "--json"];
      reset(afterPreview, archiveBytes);
      const before = cli(builds[0], apply);
      const expectedDisk = disk();
      assert.equal(before.status, 0, String(before.stderr));
      reset(afterPreview, archiveBytes);
      assert.deepEqual(cli(builds[1], apply), before, apply.join(" "));
      assert.deepEqual(disk(), expectedDisk, `published bytes: ${args.join(" ")}`);
      comparisons++;
    }
  }
  for (const source of [canonical, `﻿${canonical.replaceAll("\n", "\r\n")}`, `﻿﻿${canonical}`, malformed]) {
    reset(source);
    for (const args of readCases) {
      const input = args[1] === "-" ? source : undefined;
      assert.deepEqual(cli(builds[1], args, undefined, input), cli(builds[0], args, undefined, input), args.join(" "));
      comparisons++;
    }
    if (source === malformed) continue;
    for (const args of writeCases) replay(args, source);
  }
  // Preserve reference behavior when all rows already hold the target value,
  // or when the first failed ID and a range error must both be reported.
  reset(canonical.replaceAll("| P1 |", "| P0 |").replaceAll("| P2 |", "| P0 |"));
  for (const options of [[], ["--json"], ["--dry-run"], ["--dry-run", "--json"]]) {
    const args = ["priority", "ledger.md", "2", "3", "P0", ...options];
    assert.deepEqual(cli(builds[1], args), cli(builds[0], args), "skipped cell batch");
    comparisons++;
  }
  reset(canonical);
  for (const verb of ["status", "priority"]) {
    const args = [verb, "ledger.md", "801", "8", verb === "status" ? "观察" : "P0", "--json"];
    assert.deepEqual(cli(builds[1], args), cli(builds[0], args), "refused cell batch");
    comparisons++;
    replay([verb, "ledger.md", "2", "3", verb === "status" ? "观察" : "P0"], `﻿${canonical}`);
  }
  const anchor = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n";
  assert.ok(canonical.includes(anchor));
  const rounds = canonical.replace(anchor, `${anchor}\n**第一轮复核（2026-11-01）**：前次。\n\n**第二轮复核（2026-11-02）**：本次。\n`);
  replay(["compact", "ledger.md", "--bodies", "keep-latest=1"], rounds,
    rounds.replace("**期望**：60fps 稳定。", "**期望**：计划外的新正文。"), (token) => token.startsWith("v3:"));
  const { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame } = await import(pathToFileURL(join(builds[0], "src/archive-file.js")));
  const date = "2026-12-04";
  const payload = ["Archived content 😀", ""];
  const sha16 = payloadSha(payload).slice(0, 16);
  const section = { kind: "section", key: "s-0123456789ab", title: archiveTarget, date, payload };
  const frame = serializeArchiveFrame(section);
  const damaged = serializeArchiveFrame({ kind: "body", key: "8", date, payload: ["before", ...frame, "after"] });
  damaged[3] = "changed";
  const sectionLedger = `${canonical}\n## ${archiveTarget}\n\n**外移记录**：本节 2 行已外移到归档文件\n<!-- issuemd:archived kind=section key=${section.key} sha256=${sha16} -->\n`;
  const sectionArgs = ["read", "ledger.md", archiveTarget, "--archived"];
  const content = (owner, frameLines) => [...ARCHIVE_HEADER(owner), "", ...frameLines].join("\n");
  for (const archiveBytes of [undefined, content("another.md", frame), content("ledger.md", frame), content("ledger.md", damaged), `﻿${content("ledger.md", [...frame, "", ...frame])}`]) {
    reset(sectionLedger, archiveBytes);
    assert.deepEqual(cli(builds[1], sectionArgs), cli(builds[0], sectionArgs), "archived section read");
    comparisons++;
  }
  const sibling = join(cwd, "previous.archive.md");
  writeFileSync(sibling, content("previous.md", damaged));
  reset(sectionLedger);
  for (const args of [["check", "ledger.md"], ["check", "ledger.md", "--json"], ["find", "ledger.md", "Archived", "--json"]]) {
    assert.deepEqual(cli(builds[1], args), cli(builds[0], args), `with sibling archive: ${args.join(" ")}`);
    comparisons++;
  }
  unlinkSync(sibling);
  const evidence = (payload) => ({ kind: "evidence", key: "2", date, label: "复核", blocks: 1, payload });
  const frames = [
    evidence(["shared", "live"]), evidence(["shared", "backup"]), evidence(["shared", "split"]),
    { kind: "body", key: "8", date, payload: ["shared", "backup", "shared"] },
    { kind: "body", key: "9", date, payload: ["split"] },
    ...Array.from({ length: 32 }, (_, i) => evidence(["shared", `missing ${i}`])),
  ];
  const adviceText = canonical.replace("\n### Issue 3:",
    `**复测记录（2026-11-01）** <!-- issuemd:seq 1 ${date} -->\n${"older content\n".repeat(1600)}\n` +
    `**复测记录（2026-11-02）** <!-- issuemd:seq 2 ${date} -->\nRecent record.\n\n### Issue 3:`);
  const reservationFrame = serializeArchiveFrame(evidence(["本台账后续记录如下", "见 #92。"]));
  for (const archiveBytes of [undefined, content("ledger.md", reservationFrame), content("another.md", reservationFrame),
    content("ledger.md", [...reservationFrame, "", ...damaged]), `bad header\n\n${reservationFrame.join("\n")}\n`]) {
    reset(adviceText, archiveBytes);
    const args = ["check", "ledger.md"];
    const prior = cli(builds[0], args, "utf8");
    assert.equal(prior.status, 0, prior.stderr);
    assert.match(prior.stdout, /W201/);
    assert.deepEqual(cli(builds[1], args, "utf8"), prior, "active W201 with reservation fixture");
    comparisons++;
  }
  const moveEvidence = ["body", "ledger.md", "2", "--to-archive", "--keep-latest", "1"];
  const ownedHistory = content("ledger.md", reservationFrame);
  replay(moveEvidence, adviceText, adviceText, undefined, ownedHistory);
  reset(adviceText, ownedHistory);
  const reviewed = cli(builds[0], [...moveEvidence, "--dry-run", "--json"], "utf8");
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const { ifUnchanged } = JSON.parse(reviewed.stdout);
  assert.ok(ifUnchanged);
  for (const archiveBytes of [content("another.md", reservationFrame),
    `bad header\n\n${reservationFrame.join("\n")}\n`, content("ledger.md", [...reservationFrame, "", "### torn"])]) {
    for (const gate of [["--dry-run"], ["--if-unchanged", ifUnchanged]]) {
      reset(adviceText, archiveBytes);
      const before = disk();
      const args = [...moveEvidence, ...gate, "--json"];
      const prior = cli(builds[0], args, "utf8");
      assert.equal(prior.status, 3, "invalid archive must refuse the move");
      assert.deepEqual(disk(), before, "baseline refusal must write nothing");
      assert.deepEqual(cli(builds[1], args, "utf8"), prior, "body archive refusal");
      assert.deepEqual(disk(), before, "candidate refusal must write nothing");
      comparisons++;
    }
  }
  replay(["body", "ledger.md", "2", "--drop-block", "现象"], canonical);
  const replacement = "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n";
  writeFileSync(join(cwd, "replacement.md"), replacement, { flag: "wx" });
  writeFileSync(join(cwd, "append.md"), "**补充说明**：增加可独立核验的事实。\n", { flag: "wx" });
  writeFileSync(join(cwd, "body-plan.json"), JSON.stringify({ version: 1, items: [{
    id: "2", file: "replacement.md", allowRemove: ["根因", "期望"],
  }] }), { flag: "wx" });
  for (const source of [canonical, `﻿${canonical.replaceAll("\n", "\r\n")}`, `﻿﻿${canonical}`]) {
    replay(["body", "ledger.md", "2", "--body-file", "replacement.md"], source);
    replay(["body", "ledger.md", "2", "--body-file", "append.md", "--append", "--before", "验收判据"], source);
    replay(["body", "ledger.md", "2", "--relabel", "根因", "--to", "原因"], source);
    replay(["body", "ledger.md", "--from-manifest", "body-plan.json"], source);
  }
  replay(["section", "ledger.md", "Probe section", "--drop"], canonical + "\n\n## Probe section\n\nStand-alone notes.\n");
  const archived = [ARCHIVE_HEADER("ledger.md"), ...frames.map(serializeArchiveFrame)].map((lines) => lines.join("\n")).join("\n\n") + "\n";
  reset(`${canonical}\n## 标记\n\nshared\nlive\n`, archived);
  for (const args of readCases) {
    if (args[1] === "-") continue;
    assert.deepEqual(cli(builds[1], args), cli(builds[0], args), `with archive: ${args.join(" ")}`);
    comparisons++;
  }
  for (const archiveBytes of [undefined, archived.trimEnd(), archived, archived + "\n"]) {
    replay(["close", "ledger.md", "2", "--archive-patch"], canonical, canonical, undefined, archiveBytes);
  }
  console.log(JSON.stringify({ comparisons, scratch: cwd }));
} else {
  const template = readFileSync(join(root, "TEMPLATE.md"), "utf8");
  const n = 550;
  const rows = Array.from({ length: n }, (_, i) => `| ${i + 1} | 未决 | P2 | Issue ${i + 1} |`).join("\n");
  const bodies = Array.from({ length: n }, (_, i) => `### Issue ${i + 1}: Issue ${i + 1}\n\n**现象**：观察。\n\n**验收判据**\n\n1. 保留结果。\n`).join("\n");
  const tableEnd = "|---|---|---|---|\n\n## 已关闭";
  assert.ok(template.includes(tableEnd));
  const source = template.replace(tableEnd, `|---|---|---|---|\n${rows}\n\n## 已关闭`).replace("## 附录", `${bodies}\n## 附录`);

  async function prepare(name) {
    if (name === "small-show") {
      reset(canonical);
      return;
    }
    if (name.startsWith("5k-")) {
      reset(source);
      return;
    }
    const { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame } = await import(pathToFileURL(join(builds[0], "src/archive-file.js")));
    const date = env.ISSUEMD_TEST_DATE;
    const shared = "repeat payload";
    const dense = name === "5mb-archive-find-dense";
    const large = name.startsWith("100mb-") || dense;
    const targetPayload = [archiveNeedle];
    const targetKey = `s-${payloadSha([`## ${archiveTarget}`, ...targetPayload]).slice(0, 12)}`;
    const target = `\n## ${archiveTarget}\n\n**外移记录**：本节 1 行已外移到归档文件\n<!-- issuemd:archived kind=section key=${targetKey} sha256=${payloadSha(targetPayload).slice(0, 16)} -->\n`;
    const corpus = source + `\n## 载荷\n\n${`${shared}\n`.repeat(12_000)}`;
    const advice = name === "100mb-archive-check-advice";
    const older = advice ? Array.from({ length: 1600 }, (_, i) => `old item ${i} ${"x".repeat(92)}`).join("\n") : "";
    const active = advice ? source.replace("\n### Issue 3:",
      `**复测记录（2026-11-01）** <!-- issuemd:seq 1 ${date} -->\n${older}\n\n` +
      `**复测记录（2026-11-02）** <!-- issuemd:seq 2 ${date} -->\nRecent record.\n\n### Issue 3:`) : source;
    reset(large ? active.replace("## 附录", `${target}\n## 附录`) : corpus);
    if (name === "100mb-archive-siblings") {
      const padding = Array(1000).fill("x".repeat(999));
      for (let sibling = 0; sibling < 4; sibling++) {
        const owner = `previous-${sibling}.md`;
        const fd = openSync(join(cwd, `previous-${sibling}.archive.md`), "wx");
        try {
          writeFileSync(fd, `${ARCHIVE_HEADER(owner).join("\n")}\n`);
          const append = (frame) => writeFileSync(fd, `\n${serializeArchiveFrame({ ...frame, date }).join("\n")}\n`);
          for (let i = 0; i < largePaddingFrames / 4; i++) {
            padding[0] = String(i).padStart(999, "x");
            append({ kind: "body", key: String(i + 1000), payload: padding });
          }
          append({ kind: "section", key: targetKey, title: archiveTarget, payload: targetPayload });
        } finally { closeSync(fd); }
      }
      return;
    }
    const fd = openSync(archive, "wx");
    try {
      writeFileSync(fd, `${ARCHIVE_HEADER("ledger.md").join("\n")}\n`);
      const append = (frame) => writeFileSync(fd, `\n${serializeArchiveFrame({ ...frame, date }).join("\n")}\n`);
      if (dense) {
        // 25,000 matching lines with two code-point positions each; results
        // remain small enough for the separate correctness (unmeasured) pass.
        const line = `😀 ${archiveNeedle} ${archiveNeedle} `.padEnd(195, "x");
        const payload = Array(1000).fill(line);
        for (let i = 0; i < 25; i++) append({ kind: "body", key: String(i + 1000), payload });
      } else if (large) {
        // 100 frames × 1000 lines × 1000 bytes per line including LF,
        // plus frame metadata and one small section at the end.
        const padding = Array(1000).fill("x".repeat(999));
        for (let i = 0; i < largePaddingFrames; i++) {
          padding[0] = String(i).padStart(999, "x");
          append({ kind: "body", key: String(i + 1000), payload: padding });
        }
        append({ kind: "section", key: targetKey, title: "Probe target", payload: targetPayload });
        if (advice) append({ kind: "evidence", key: "2", label: "归档参考", blocks: 1, payload: ["本台账后续记录如下", "见 #922。"] });
      } else {
        const count = name === "68k-similar-frame-check" ? 68_000 : 8_000;
        for (let i = 0; i < count; i++) {
          append({ kind: "evidence", key: "1", label: "旧轮", blocks: 1, payload: [shared, `not present ${i}`] });
        }
      }
    } finally {
      closeSync(fd);
    }
  }

  const selected = selection === undefined ? defaultCases : [[selection, cases.get(selection)]];
  for (const [name, args] of selected) {
    await prepare(name);
    const results = [[], []];
    // Alternate which build goes first, waiting for each child to close.
    for (let i = 0; i < rounds; i++) {
      for (const index of i % 2 ? [1, 0] : [0, 1]) {
        const label = `${name} ${index === 0 ? "baseline" : "candidate"} round ${i + 1}`;
        let metrics;
        try {
          metrics = mode === "e2e" ? await measureCli(builds[index], args) : measureInProcess(builds[index], args);
        } catch (error) {
          throw new Error(`${label}: ${error.message}`, { cause: error });
        }
        const status = mode === "e2e" ? metrics.status : metrics.code;
        const failure = metrics.signal ? `killed by ${metrics.signal}`
          : status !== 0 ? `exited ${status}`
          : metrics.stdoutBytes === 0 ? "empty stdout" : null;
        if (failure) throw new Error(`${label}: ${failure}; ${JSON.stringify(metrics)}`);
        results[index].push(metrics);
      }
    }
    if (name === "5k-priority-batch") {
      const [reference, candidate] = builds.map((build) => cli(build, args, "utf8"));
      assert.equal(reference.status, 0, reference.stderr);
      const preview = JSON.parse(reference.stdout);
      assert.equal(preview.ids.length, 550);
      assert.equal((preview.diff.match(/^\+\| \d+ \| 未决 \| P0 \|/gm) ?? []).length, 550);
      assert.deepEqual(candidate, reference, "550-row batch preview changed");
    }
    if (name === "100mb-archive-siblings") {
      for (const build of builds) {
        const result = cli(build, args, "utf8");
        assert.equal(result.status, 0, result.stderr);
        const report = JSON.parse(result.stdout);
        assert.ok(report.diagnostics.warnings.some(({ code, message }) => code === "W278" && /previous-0\.archive\.md.*… 1 more.*each hold every frame/.test(message)), "sibling archive hints were not verified");
      }
    }
    if (name === "100mb-archive-check-advice") {
      const [reference, candidate] = builds.map((build) => cli(build, args, "utf8"));
      assert.equal(reference.status, 0, reference.stderr);
      assert.match(reference.stdout, /; move older rounds out with: issuemd body 'ledger\.md' 2 /);
      assert.match(reference.stdout, /^compaction: 1 issue\(s\)/m);
      assert.match(reference.stdout, /^size: open bodies hold /m);
      assert.deepEqual(candidate, reference, "active archive advice changed");
    }
    if (name === "5mb-archive-find-dense" || name === "100mb-archive-find") {
      // A skipped archive can still produce successful JSON. Check coverage
      // and byte parity separately, leaving the timed pipes unbuffered.
      const reference = cli(builds[0], args, "utf8");
      for (const [index, build] of builds.entries()) {
        const label = `${name} ${index === 0 ? "baseline" : "candidate"} archive validation`;
        const result = index === 0 ? reference : cli(build, args, "utf8");
        assert.deepEqual(result, reference, `${label}: output differs`);
        assert.equal(result.status, 0, `${label}: ${result.stderr}`);
        const { scope, matches } = JSON.parse(result.stdout);
        if (name === "5mb-archive-find-dense") {
          assert.equal(scope.archiveFrames, 25, label);
          assert.equal(matches.length, 25_000, label);
          assert.ok(matches.every(({ file, columns }) => file === "ledger.archive.md" && columns.length === 2 && columns[0] === 3), label);
        } else {
          assert.equal(scope.archiveFrames, largePaddingFrames + 1, label);
          assert.ok(matches.some((hit) => hit.file === "ledger.archive.md" && hit.text === archiveNeedle), `${label}: archived needle missing`);
        }
      }
    }
    console.log(JSON.stringify({ name, baseline: results[0], candidate: results[1] }));
  }
  console.log(JSON.stringify({ scratch: cwd, node: process.version, platform: process.platform }));
}
