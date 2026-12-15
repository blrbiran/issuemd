#!/usr/bin/env node
/** Compare equal legacy inputs and measure active slot growth on isolated fixtures. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

const [oldArg, newArg, ...options] = process.argv.slice(2);
if (!oldArg || !newArg) throw new Error("usage: section-retirement-bench.mjs BASELINE CANDIDATE [--rounds N]");
const roundsFlag = options.indexOf("--rounds");
const rounds = roundsFlag === -1 ? 5 : Number(options[roundsFlag + 1]);
if (!Number.isSafeInteger(rounds) || rounds <= 0 || rounds > 20) throw new Error("rounds must be an integer from 1 to 20");
const baseline = resolve(oldArg), candidate = resolve(newArg);
const imported = (build, name) => pathToFileURL(join(build, "src", `${name}.js`)).href;
const { ARCHIVE_HEADER, serializeArchiveFrame, payloadSha } = await import(imported(candidate, "archive-file"));
const { encodeRetirementProof } = await import(imported(candidate, "section-retirement-proof"));
const { retirementSlot } = await import(imported(candidate, "section-retirement-layout"));
const template = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8").trimEnd();
const start = mkdtempSync(join(tmpdir(), "issuemd-retirement-bench-"));
const file = join(start, "Ledger.md");
const archive = join(start, "Ledger.archive.md");
const date = "2026-12-15";
const worker = `const [mod, io, counters, raw] = process.argv.slice(1);
  const { run } = await import(mod);
  const { __setTestHook } = await import(io);
  const { projectionStats } = await import(counters);
  let scans = 0;
  __setTestHook((stage) => { if (stage === 'archive-manifest-read') scans++; });
  const result = await run(JSON.parse(raw));
  process.stdout.write(JSON.stringify({ code: result.code, stdout: result.stdout, stderr: result.stderr,
    rssKiB: process.resourceUsage().maxRSS, scans, projections: projectionStats() }));`;
const digest = (text) => createHash("sha256").update(text).digest("hex");

function probe(build, argv) {
  const now = performance.now();
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", worker, imported(build, "cli"), imported(build, "io"),
    imported(build, "ledger-facts"), JSON.stringify(argv)], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
    env: { ...process.env, ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: date, TZ: "UTC" } });
  const wallMs = performance.now() - now;
  if (child.error || child.status !== 0) throw new Error(child.error?.message ?? child.stderr);
  const { code, stdout, stderr, ...sample } = JSON.parse(child.stdout);
  if (code !== 0) throw new Error(`${argv.join(" ")} exited ${code}: ${(stderr || stdout).slice(0, 1600)}`);
  return { wallMs, ...sample, output: digest(`${stdout}\0${stderr}`) };
}

function makeInput(n) {
  const frameLines = [ARCHIVE_HEADER("Ledger.md").join("\n")];
  const proofLines = [], ordinary = [], retired = [];
  let first;
  for (let at = 1; at <= n; at++) {
    const key = `s-${at.toString(16).padStart(12, "0")}`;
    const title = `Appendix witness ${at}`;
    const payload = [`Original witness ${at}.`, "Evidence survives an offloaded index line. ".repeat(22)];
    const sha256 = payloadSha(payload);
    const lines = [`### ${title}`, "", "**外移记录**：本节原样外移，恢复时须保留标题、指针顺序和每一个原始空白。", `<!-- issuemd:archived kind=section key=${key} sha256=${sha256.slice(0, 16)} -->`, ""];
    const proof = encodeRetirementProof({ level: 3, occurrence: 1, title, eol: "\n", terminated: true, lines, references: [{ key, sha256 }] });
    if ("problem" in proof) throw new Error(proof.problem);
    first ??= proof.identity;
    ordinary.push(lines.join("\n"));
    retired.push(retirementSlot(proof.identity) + "\n");
    frameLines.push(serializeArchiveFrame({ kind: "section", key, date, title, payload }).join("\n"));
    proofLines.push(serializeArchiveFrame({ kind: "section", key: proof.identity.key, date, title: "退休小节布局 v1", payload: [proof.line] }).join("\n"));
  }
  const orphan = { key: "s-ff0000000000", sha256: payloadSha(["Unclaimed archive sample."]) };
  frameLines.push(serializeArchiveFrame({ kind: "section", key: orphan.key, date, title: "Unclaimed archive sample", payload: ["Unclaimed archive sample."] }).join("\n"));
  return { first, orphan, ordinary: `${template}\n\n${ordinary.join("\n")}\n`, retired: `${template}\n\n${retired.join("\n")}\n`,
    commonArchive: frameLines.join("\n\n") + "\n", activeArchive: [...frameLines, ...proofLines].join("\n\n") + "\n" };
}
const median = (samples, key) => samples.map((sample) => sample[key]).sort((a, b) => a - b)[Math.floor(samples.length / 2)];
function summary(samples) {
  return { wallMs: Math.round(median(samples, "wallMs") * 10) / 10, rssMiB: Math.round(median(samples, "rssKiB") / 102.4) / 10,
    archiveScans: [...new Set(samples.map(({ scans }) => scans))], sectionPositions: [...new Set(samples.map(({ projections }) => projections.sectionPositions ?? 0))],
    sectionClaims: [...new Set(samples.map(({ projections }) => projections.sectionClaims ?? 0))] };
}
const results = [];
for (const n of [512, 1024, 2048]) {
  const f = makeInput(n);
  const check = ["check", file, "--strict", "--json"];
  const priority = ["priority", file, "2", "P0", "--dry-run", "--json"];
  writeFileSync(file, f.ordinary);
  writeFileSync(archive, f.commonArchive);
  for (const [name, argv] of [["check", check], ["priority-dry", priority]]) {
    const samples = { baseline: [], candidate: [] };
    for (const build of [baseline, candidate]) probe(build, argv);
    for (let i = 0; i < rounds; i++) for (const [label, build] of (i % 2 ? [["candidate", candidate], ["baseline", baseline]] : [["baseline", baseline], ["candidate", candidate]])) {
      samples[label].push(probe(build, argv));
    }
    if (samples.baseline.some((sample) => sample.output !== samples.candidate[0].output) || samples.candidate.some((sample) => sample.output !== samples.candidate[0].output)) throw new Error(`${n} ${name}: legacy output differs`);
    if (name === "priority-dry" && samples.candidate.some((sample) => sample.scans !== 0)) throw new Error("ordinary priority opened the companion archive");
    results.push({ n, name, layout: "ordinary", baseline: summary(samples.baseline), candidate: summary(samples.candidate) });
  }
  writeFileSync(file, f.retired);
  writeFileSync(archive, f.activeArchive);
  for (const [name, argv] of [["check", check], ["priority-dry", priority],
    ["orphan-read", ["read", file, "--orphan-section", f.orphan.key, f.orphan.sha256, "--json"]],
    ["restore-dry", ["section", file, f.first.key, f.first.sha256, "--restore-retired", "--dry-run", "--json"]]]) {
    probe(candidate, argv);
    const samples = Array.from({ length: rounds }, () => probe(candidate, argv));
    if (samples.some(({ scans }) => scans !== 1)) throw new Error(`${n} ${name}: active retirement needed more than one planning scan`);
    results.push({ n, name, layout: "retired", ledgerBytes: Buffer.byteLength(f.retired), archiveBytes: Buffer.byteLength(f.activeArchive), candidate: summary(samples) });
  }
}
console.log(JSON.stringify({ rounds, fixtureDir: start, results }, null, 2));
