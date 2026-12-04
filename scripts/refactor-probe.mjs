#!/usr/bin/env node
// Rehearse refactors against two local builds, with original preview tokens.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [baselineArg, candidateArg, mode = "parity"] = process.argv.slice(2);
if (!baselineArg || !candidateArg || !["parity", "bench"].includes(mode)) {
  console.error("usage: node scripts/refactor-probe.mjs BASELINE_BUILD CANDIDATE_BUILD [parity|bench]");
  process.exit(2);
}
const builds = [baselineArg, candidateArg].map((arg) => resolve(arg));
for (const dir of builds) assert.ok(existsSync(join(dir, "bin/issuemd.js")), `missing build: ${dir}`);
const parent = join(root, ".superpowers", "sdd");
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
function child(jsArgs, { encoding, input } = {}) {
  const result = spawnSync(process.execPath, jsArgs, { cwd, env, encoding, input, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  if (result.error || result.signal) throw result.error ?? new Error(`probe killed by ${result.signal}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
function cli(build, args, encoding, input) {
  return child([join(build, "bin/issuemd.js"), ...args], { encoding, input });
}
const disk = () => [ledger, archive, destination].map((file) => existsSync(file) ? readFileSync(file) : null);

if (mode === "parity") {
  const readCases = [
    ["check", "ledger.md", "--json"], ["check", "ledger.md", "--strict"], ["check", "-", "--json"],
    ["list", "ledger.md", "--all", "--with-body", "--json"], ["show", "ledger.md", "2", "--json"],
    ["show", "ledger.md", "999", "--json"], ["limits", "ledger.md", "--id", "2", "--json"],
    ["find", "ledger.md", "侧栏", "--json"],
  ];
  const writeCases = [
    ["status", "ledger.md", "2", "观察"], ["rename", "ledger.md", "2", "新标题"],
    ["close", "ledger.md", "2"], ["close", "ledger.md", "3", "2", "--note", "已验证", "--status", "已修"],
    ["close", "ledger.md", "2", "--keep-body"], ["expunge", "ledger.md", "1", "--to", "rows.md"],
  ];
  const malformed = Buffer.concat([Buffer.from(canonical), Buffer.from([0xc0, 0xaf, 10])]);
  const packageExports = [];
  for (const build of builds) {
    packageExports.push(Object.keys(await import(pathToFileURL(join(build, "src/index.js")).href)).sort());
  }
  assert.deepEqual(packageExports[1], packageExports[0], "public runtime exports");
  assert.deepEqual(readFileSync(join(builds[1], "src/index.d.ts")), readFileSync(join(builds[0], "src/index.d.ts")), "declaration entry");
  let comparisons = 2;
  function replay(args, source, afterPreview = source, tokenIsValid = () => true) {
    reset(source);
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
      reset(afterPreview);
      const before = cli(builds[0], apply);
      const expectedDisk = disk();
      assert.equal(before.status, 0, String(before.stderr));
      reset(afterPreview);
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
  const anchor = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n";
  assert.ok(canonical.includes(anchor));
  const rounds = canonical.replace(anchor, `${anchor}\n**第一轮复核（2026-11-01）**：前次。\n\n**第二轮复核（2026-11-02）**：本次。\n`);
  replay(["compact", "ledger.md", "--bodies", "keep-latest=1"], rounds,
    rounds.replace("**期望**：60fps 稳定。", "**期望**：计划外的新正文。"), (token) => token.startsWith("v3:"));
  const { ARCHIVE_HEADER, serializeArchiveFrame } = await import(pathToFileURL(join(builds[0], "src/archive-file.js")));
  const date = "2026-12-04";
  const evidence = (payload) => ({ kind: "evidence", key: "2", date, label: "复核", blocks: 1, payload });
  const frames = [
    evidence(["shared", "live"]), evidence(["shared", "backup"]), evidence(["shared", "split"]),
    { kind: "body", key: "8", date, payload: ["shared", "backup", "shared"] },
    { kind: "body", key: "9", date, payload: ["split"] },
    ...Array.from({ length: 32 }, (_, i) => evidence(["shared", `missing ${i}`])),
  ];
  const archived = [ARCHIVE_HEADER("ledger.md"), ...frames.map(serializeArchiveFrame)].map((lines) => lines.join("\n")).join("\n\n") + "\n";
  reset(`${canonical}\n## 标记\n\nshared\nlive\n`, archived);
  for (const args of readCases) {
    if (args[1] === "-") continue;
    assert.deepEqual(cli(builds[1], args), cli(builds[0], args), `with archive: ${args.join(" ")}`);
    comparisons++;
  }
  console.log(JSON.stringify({ comparisons, scratch: cwd }));
} else {
  const { ARCHIVE_HEADER, serializeArchiveFrame } = await import(pathToFileURL(join(builds[0], "src/archive-file.js")));
  const template = readFileSync(join(root, "TEMPLATE.md"), "utf8");
  const n = 550;
  const rows = Array.from({ length: n }, (_, i) => `| ${i + 1} | 未决 | P2 | Issue ${i + 1} |`).join("\n");
  const bodies = Array.from({ length: n }, (_, i) => `### Issue ${i + 1}: Issue ${i + 1}\n\n**现象**：观察。\n\n**验收判据**\n\n1. 保留结果。\n`).join("\n");
  const tableEnd = "|---|---|---|---|\n\n## 已关闭";
  assert.ok(template.includes(tableEnd));
  const source = template.replace(tableEnd, `|---|---|---|---|\n${rows}\n\n## 已关闭`).replace("## 附录", `${bodies}\n## 附录`);
  const shared = "repeat payload";
  const corpus = source + `\n## 载荷\n\n${`${shared}\n`.repeat(12_000)}`;
  const frames = Array.from({ length: 8000 }, (_, i) => serializeArchiveFrame({ kind: "evidence", key: "1", date: "2026-12-04", label: "旧轮", blocks: 1, payload: [shared, `not present ${i}`] }).join("\n"));
  const archived = `${ARCHIVE_HEADER("ledger.md").join("\n")}\n\n${frames.join("\n\n")}\n`;
  const cases = [
    ["5k-check", source, undefined, ["check", "ledger.md", "--json"]],
    ["5k-list", source, undefined, ["list", "ledger.md", "--with-body", "--json"]],
    ["5k-close-preview", source, undefined, ["close", "ledger.md", "2", "--dry-run", "--json"]],
    ["8k-frame-check", corpus, archived, ["check", "ledger.md", "--json"]],
  ];
  for (const [name, body, frames, args] of cases) {
    reset(body, frames);
    const results = [[], []];
    // Alternate which build goes first so a background load change is less
    // likely to favor one build. Run each child to exit before the next one.
    for (let i = 0; i < 5; i++) {
      for (const index of i % 2 ? [1, 0] : [0, 1]) {
        const build = builds[index];
        const begin = performance.now();
        const code = `const { run } = await import(${JSON.stringify(pathToFileURL(join(build, "src/cli.js")).href)});
          const result = await run(${JSON.stringify(args)});
          const cpu = process.cpuUsage();
          console.log(JSON.stringify({code: result.code, stdoutBytes: Buffer.byteLength(result.stdout), cpuMs: (cpu.user + cpu.system) / 1000, maxRssKiB: process.resourceUsage().maxRSS}));`;
        const measured = child(["--input-type=module", "-e", code], { encoding: "utf8" });
        const wallMs = performance.now() - begin;
        assert.equal(measured.status, 0, measured.stderr);
        const metrics = JSON.parse(measured.stdout);
        assert.equal(metrics.code, 0, `${name}: command exited ${metrics.code}`);
        results[index].push({ wallMs, ...metrics });
      }
    }
    console.log(JSON.stringify({ name, baseline: results[0], candidate: results[1] }));
  }
  console.log(JSON.stringify({ scratch: cwd, node: process.version, platform: process.platform }));
}
