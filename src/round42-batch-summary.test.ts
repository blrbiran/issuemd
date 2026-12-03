import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-r42-batch-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const old = "**第一轮复核（2026-11-01）**：旧证据。";
const latest = "**第二轮复核（2026-11-02）**：新证据。";
const bytes = Buffer.byteLength(old);
const batchArgs = ["--all-open", "--to-archive", "--keep-latest", "1"];

function fixture(name: string, third = latest) {
  const file = join(dir, `${name}.md`);
  writeFileSync(file, canonical.replace("\n### Issue 3:", `${old}\n\n${latest}\n\n### Issue 3:`)
    .replace("\n### Issue 4:", `${third}\n\n### Issue 4:`)
    .replace("\n## 附录", "**复测记录**：未标日期。\n\n## 附录"));
  return file;
}

const batchLine = (stderr: string) => stderr.split("\n").find((line) => line.startsWith("batch:"));

test("batch preview and apply report matching totals before the final next line", async () => {
  const file = fixture("apply", `${old}\n\n${latest}`);
  const args = ["body", file, ...batchArgs];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const summary = `batch: move ${2 * bytes} bytes in 2 runs from #2, #3; kept 0 ids unchanged; skipped 1`;
  const lines = preview.stderr.trimEnd().split("\n");
  expect(lines.at(-1)).toStartWith("next: ");
  expect(lines.at(-2)).toBe(summary);
  expect(preview.stderr.indexOf(summary)).toBeGreaterThan(preview.stderr.indexOf("#4 total:"));
  expect(preview.stderr.indexOf("snapshot: ")).toBeLessThan(preview.stderr.indexOf(summary));

  const json = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  expect(json.batch).toEqual({ ids: ["2", "3"], runs: 2, bytes: 2 * bytes, skipped: 1 });
  expect(json.nextCommand).toBeDefined();
  expect(json.items.flatMap((item: { runs: { bytes: number }[] }) => item.runs).map((run: { bytes: number }) => run.bytes)).toEqual([bytes, bytes]);
  const applied = await run([...args, "--if-unchanged", json.ifUnchanged]);
  expect(applied.code).toBe(0);
  // The apply prints no `next:` line, so the summary ends stderr.
  expect(applied.stderr.trimEnd().split("\n").at(-1)).toBe(summary);
});

test("a single issue preview keeps its per-issue output", async () => {
  const file = fixture("single");
  const args = ["body", file, "2", "--to-archive", "--keep-latest", "1", "--dry-run"];
  expect((await run(args)).stderr).toContain("#2 total:");
  expect(batchLine((await run(args)).stderr)).toBeUndefined();
  expect(JSON.parse((await run([...args, "--json"])).stdout)).not.toHaveProperty("batch");
});

const jq = Bun.which("jq");
test(jq ? "the documented jq example finds moving ids and bytes" : "the JSON mirror of the documented jq path finds moving ids and bytes", async () => {
  const docs = readFileSync(new URL("../skills/issuemd/references/compaction.md", import.meta.url), "utf8");
  const example = docs.split("\n").find((line) => line.startsWith(`issuemd body FILE ${batchArgs.join(" ")} --dry-run --json | jq -c `));
  expect(example).toBeDefined();
  const filter = /\| jq -c '([^']+)'$/.exec(example!)?.[1];
  expect(filter).toBe(`.items[] | select(.runs | length > 0) | {id, bytes: ([.runs[].bytes] | add)}`);
  expect(docs).toContain("`runs` is empty = this id does not move");
  const file = fixture("jq");
  const result = await run(["body", file, ...batchArgs, "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  const { items, report } = JSON.parse(result.stdout);
  if (jq) {
    const filtered = Bun.spawnSync([jq, "-c", filter!], { stdin: Buffer.from(result.stdout) });
    expect(filtered.exitCode, filtered.stderr.toString()).toBe(0);
    expect(filtered.stdout.toString().trimEnd().split("\n").map((line) => JSON.parse(line))).toEqual([{ id: "2", bytes }]);
  } else {
    const extracted = items.filter(({ runs }: { runs: unknown[] }) => runs.length > 0)
      .map(({ id, runs }: { id: string; runs: { bytes: number }[] }) => ({ id, bytes: runs.reduce((sum, run) => sum + run.bytes, 0) }));
    expect(extracted).toEqual([{ id: "2", bytes }]);
  }
  expect(report).toContain("kept 1 ids unchanged; skipped 1");
});
