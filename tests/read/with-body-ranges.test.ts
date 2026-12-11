import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLedger } from "../../src/ledger.js";
import { indexWithBody } from "../../src/ledger-read.js";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-round17-");

// CPU time (user + system, ms) of this process since `start`; immune to load-induced wall-clock stalls.
function cpuMsSince(start: NodeJS.CpuUsage): number {
  const cpu = process.cpuUsage(start);
  return (cpu.user + cpu.system) / 1000;
}

function freshListCpu(file: string): number {
  const cli = new URL("../../src/cli.ts", import.meta.url).href;
  const read = new URL("../../src/commands/read.ts", import.meta.url).href;
  const worker = `
    const { run } = await import(${JSON.stringify(cli)});
    await import(${JSON.stringify(read)});
    const start = process.cpuUsage();
    const result = await run(["list", process.argv.at(-1), "--json", "--with-body", "--fields", "all"]);
    const { user, system } = process.cpuUsage(start);
    if (result.code !== 0) throw new Error(result.stderr);
    console.log((user + system) / 1000);
  `;
  const result = spawnSync(process.execPath, ["-e", worker, "--", file], { encoding: "utf8", timeout: 10_000 });
  if (result.error || result.status !== 0) throw new Error(`cannot measure ${file}: ${result.error ?? result.stderr}`);
  const cpu = Number(result.stdout.trim());
  expect(cpu).toBeGreaterThan(0);
  expect(cpu).toBeLessThan(3_000);
  return cpu;
}

function ledgerFile(name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

test("with-body reuses a sparse range fallback across expanded IDs", async () => {
  const count = 12_800;
  const prefix = canonical.slice(0, canonical.indexOf("## 索引"));
  const bodies = Array.from({ length: count / 2 }, (_, index) => {
    const id = index * 2 + 1;
    return `### Issue ${id}: sparse range\n\n**验收判据**：body ${id} exists.`;
  });
  const source = prefix + [
    "## 索引", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|",
    `| 1–${count} | 未决 | P2 | sparse range |`, "",
    "## 已关闭", "", "| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|", "",
    "## 正文", "", ...bodies, "", "## 附录", "",
  ].join("\n");
  const file = ledgerFile("sparse-expanded-range.md", source);
  const cpuStarted = process.cpuUsage();
  const result = await run(["list", file, "--expand", "--json", "--with-body", "--fields", "all"]);
  const cpuMs = cpuMsSince(cpuStarted);
  expect(result.code).toBe(0);
  console.log(`benchmark with-body expanded sparse range ${count}: ${cpuMs.toFixed(1)} ms CPU`);
  expect(cpuMs).toBeLessThan(3_000);
  const listed = JSON.parse(result.stdout);
  expect(listed.issueCount).toBe(count);
  expect(listed.issues[1]).toMatchObject({ id: "2", bodyFrom: "1", criteria: "body 1 exists." });
}, 60_000);

test("with-body indexes compact ranges without expanding every ID", () => {
  const prefix = canonical.slice(0, canonical.indexOf("## 索引"));
  const source = prefix + [
    "## 索引", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|", "",
    "## 已关闭", "", "| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|",
    "| 1–90000 | 撤回 | | first compact range | retired |",
    "| 100001–190000 | 撤回 | | second compact range | retired |",
    "| 200001–290000 | 撤回 | | third compact range | retired |", "",
    "## 正文", "", "## 附录", "",
  ].join("\n");
  const ledger = parseLedger(source);
  expect(indexWithBody(ledger).rowsById.size).toBe(3);
});

test("with-body batch lookup stays below three CPU seconds for 12,800 rows", async () => {
  const count = 12_800;
  const prefix = canonical.slice(0, canonical.indexOf("## 索引"));
  const openRows = Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    return `| ${id} | 未决 | P2 | Item ${id} |`;
  });
  const bodies = Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    return `### Issue ${id}: Item ${id}\n\n**验收判据**：item ${id} is retained.`;
  });
  const source = prefix + [
    "## 索引", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|", ...openRows, "",
    "## 已关闭", "", "| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|", "",
    "## 正文", "", ...bodies, "", "## 附录", "",
  ].join("\n");
  const file = ledgerFile("large-batch.md", source);
  const cpuStarted = process.cpuUsage();
  const result = await run(["list", file, "--json", "--with-body", "--fields", "all"]);
  const cpuMs = cpuMsSince(cpuStarted);
  expect(result.code).toBe(0);
  console.log(`benchmark with-body 12,800 single-id rows: ${cpuMs.toFixed(1)} ms CPU`);
  expect(cpuMs).toBeLessThan(3_000);
  const listed = JSON.parse(result.stdout);
  expect(listed.issueCount).toBe(count);
  expect(listed.issues[0]).toMatchObject({ id: "1", criteria: "item 1 is retained." });
}, 60_000);

test("with-body batch benchmark covers larger single and paired rows", async () => {
  const prefix = canonical.slice(0, canonical.indexOf("## 索引"));
  const cases = [
    { name: "single/6400", issueCount: 6_400, paired: false, bodyAt: "first" },
    { name: "single/12800", issueCount: 12_800, paired: false, bodyAt: "first" },
    { name: "paired-first/6400", issueCount: 6_400, paired: true, bodyAt: "first" },
    { name: "paired-second/6400", issueCount: 6_400, paired: true, bodyAt: "second" },
    { name: "paired-first/12800", issueCount: 12_800, paired: true, bodyAt: "first" },
    { name: "paired-second/12800", issueCount: 12_800, paired: true, bodyAt: "second" },
  ];
  const cpuByCase = new Map<string, number>();
  const fileByCase = new Map<string, string>();
  for (const { name, issueCount, paired, bodyAt } of cases) {
    const rowCount = paired ? issueCount / 2 : issueCount;
    const openRows = Array.from({ length: rowCount }, (_, index) => {
      const first = paired ? index * 2 + 1 : index + 1;
      const idCell = paired ? `${first}, ${first + 1}` : String(first);
      return `| ${idCell} | 未决 | P2 | Item ${first} |`;
    });
    const bodies = Array.from({ length: issueCount }, (_, index) => {
      const id = paired ? index + 1 + (bodyAt === "second" && index % 2 === 0 ? 1 : 0) : index + 1;
      const rowFirst = paired ? Math.floor(index / 2) * 2 + 1 : id;
      return `### Issue ${id}: Item ${rowFirst}\n\n**验收判据**：item ${id} is retained.`;
    }).filter((_, index) => !paired || (bodyAt === "first" ? index % 2 === 0 : index % 2 === 1));
    const source = prefix + [
      "## 索引", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|", ...openRows, "",
      "## 已关闭", "", "| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|", "",
      "## 正文", "", ...bodies, "", "## 附录", "",
    ].join("\n");
    const file = ledgerFile(`${name.replaceAll("/", "-")}.md`, source);
    fileByCase.set(name, file);
    const cpuStarted = process.cpuUsage();
    const result = await run(["list", file, "--json", "--with-body", "--fields", "all"]);
    const cpuMs = cpuMsSince(cpuStarted);
    expect(result.code).toBe(0);
    expect(cpuMs).toBeLessThan(3_000);
    const listed = JSON.parse(result.stdout);
    expect(listed.issueCount).toBe(issueCount);
    expect(listed.issues[0]).toMatchObject({
      id: paired ? "1, 2" : "1",
      criteria: `item ${paired && bodyAt === "second" ? 2 : 1} is retained.`,
      ...(paired && bodyAt === "second" ? { bodyFrom: "2" } : {}),
    });
    console.log(`benchmark with-body ${name}: ${cpuMs.toFixed(1)} ms CPU`);
    cpuByCase.set(name, cpuMs);
  }
  // Doubling the rows must scale near-linearly (linear ~2x, quadratic ~4x).
  for (const kind of ["single", "paired-first", "paired-second"]) {
    const small = cpuByCase.get(`${kind}/6400`)!;
    const large = cpuByCase.get(`${kind}/12800`)!;
    let ratio = large / small;
    console.log(`benchmark with-body ${kind} scaling 12800/6400: ${ratio.toFixed(2)}x (${small.toFixed(1)} -> ${large.toFixed(1)} ms CPU)`);
    if (small < 50) continue;
    if (ratio >= 3) {
      // The full suite leaves a different heap and GC history for each size.
      // Repeat the pair in fresh processes, timing only run() inside each.
      const smallFile = fileByCase.get(`${kind}/6400`)!;
      const largeFile = fileByCase.get(`${kind}/12800`)!;
      const smalls: number[] = [];
      const larges: number[] = [];
      for (let sample = 0; sample < 3; sample++) {
        smalls.push(freshListCpu(smallFile));
        larges.push(freshListCpu(largeFile));
      }
      ratio = Math.min(...larges) / Math.min(...smalls);
      console.log(`benchmark with-body ${kind} isolated (fastest of 3 each): ${ratio.toFixed(2)}x`);
    }
    expect(ratio).toBeLessThan(3);
  }
}, 60_000);

