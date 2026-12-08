import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLedger } from "./ledger.js";
import { indexWithBody } from "./ledger-read.js";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-round17-");

// CPU time (user + system, ms) of this process since `start`; immune to load-induced wall-clock stalls.
function cpuMsSince(start: NodeJS.CpuUsage): number {
  const cpu = process.cpuUsage(start);
  return (cpu.user + cpu.system) / 1000;
}

function ledgerFile(name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

test("rename with the closed summary repairs a drifted kept-body archive", async () => {
  const file = ledgerFile("rename-archive.md", canonical);
  expect((await run(["close", file, "3", "--keep-body"])).code).toBe(0);
  const archived = readFileSync(file, "utf8").replace(
    "### #3 导出 CSV 丢空行（已关闭，正文保留）",
    "### #3 旧摘要（已关闭，正文保留）",
  );
  writeFileSync(file, archived);
  expect((await run(["check", file, "--json"])).stdout).toContain("W251");

  const renamed = await run(["rename", file, "3", "导出 CSV 丢空行"]);
  expect(renamed.code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain("### #3 导出 CSV 丢空行（已关闭，正文保留）");
  expect((await run(["check", file])).code).toBe(0);
});

test("check treats escaped archive pipes as the same summary", async () => {
  const file = ledgerFile("rename-escaped-archive.md", canonical);
  expect((await run(["rename", file, "3", "导出 CSV | 丢空行"])).code).toBe(0);
  expect((await run(["close", file, "3", "--keep-body"])).code).toBe(0);
  const escaped = readFileSync(file, "utf8").replace(
    "### #3 导出 CSV | 丢空行（已关闭，正文保留）",
    "### #3 导出 CSV \\| 丢空行（已关闭，正文保留）",
  );
  writeFileSync(file, escaped);
  const check = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(check.warnings.some(({ code, id }: { code: string; id?: string }) => code === "W251" && id === "3")).toBe(false);
});

test("close --keep-body does not release IDs from a body table into the appendix", async () => {
  const file = ledgerFile("archive-table.md", canonical);
  const bodyFile = join(dir, "body-table.txt");
  writeFileSync(bodyFile, [
    "**现象**：引用列表如下。", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|",
    "| 21 | 未决 | P2 | 正文归档引用 |", "", "**验收判据**：编号 21 不会被重新分配。", "",
  ].join("\n"));
  expect((await run(["body", file, "2", "--body-file", bodyFile])).code).toBe(0);
  expect((await run(["close", file, "2", "--keep-body"])).code).toBe(0);
  const listed = JSON.parse((await run(["list", file, "--json"])).stdout);
  expect(listed.citedRows).toEqual([expect.objectContaining({ ids: ["21"] })]);
  expect((await run(["new", file, "--id", "21", "--title", "撞号"])).code).toBe(2);
  const next = await run(["new", ledgerFile("archive-next.md", readFileSync(file, "utf8")), "--title", "默认取号"]);
  expect(next.stdout.trim()).toBe("22");
});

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
  const measureByCase = new Map<string, () => Promise<number>>();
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
    const measure = async () => {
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
      return cpuMs;
    };
    measureByCase.set(name, measure);
    cpuByCase.set(name, await measure());
  }
  // Doubling the rows must scale near-linearly (linear ~2x, quadratic ~4x).
  for (const kind of ["single", "paired-first", "paired-second"]) {
    const small = cpuByCase.get(`${kind}/6400`)!;
    const large = cpuByCase.get(`${kind}/12800`)!;
    let ratio = large / small;
    console.log(`benchmark with-body ${kind} scaling 12800/6400: ${ratio.toFixed(2)}x (${small.toFixed(1)} -> ${large.toFixed(1)} ms CPU)`);
    if (small < 50) continue;
    if (ratio >= 3) {
      // One unusually slow sample cannot establish a growth rate. Repeat only
      // this pair, order alternated, and compare the fastest run of each size:
      // load and GC only ever add time, so the minimum is the least noisy
      // estimate of the work, and quadratic work still shows ~4x (round 68:
      // the median of three ratios failed at 3.16x under load, then passed
      // at 1.55x alone).
      const measureSmall = measureByCase.get(`${kind}/6400`)!;
      const measureLarge = measureByCase.get(`${kind}/12800`)!;
      const larges = [large, await measureLarge()];
      const smalls = [small, await measureSmall(), await measureSmall()];
      larges.push(await measureLarge());
      ratio = Math.min(...larges) / Math.min(...smalls);
      console.log(`benchmark with-body ${kind} resampled (fastest of 3 each): ${ratio.toFixed(2)}x`);
    }
    expect(ratio).toBeLessThan(3);
  }
}, 60_000);

