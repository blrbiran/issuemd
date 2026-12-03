import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./cli.js";

// Round 41 B2: a big ledger made mostly of open bodies says where the bytes
// are (`size:` line after the compaction line); `--json.size.openBodies`
// carries the same numbers. Small ledgers print exactly what they did.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r41-size-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;
const rounds = [1, 2, 3].map((n) => `**复测记录（2026-11-0${n}）**${stamp(n)}\n第${n}轮\n`).join("\n");

let files = 0;
async function ledgerFile(bodies: string[]): Promise<string> {
  const sub = join(dir, `d${++files}`);
  mkdirSync(sub);
  const path = join(sub, "ledger.md");
  writeFileSync(path, template);
  for (let index = 0; index < bodies.length; index++) {
    const bodyFile = join(sub, `b${index}.md`);
    writeFileSync(bodyFile, `PLACEHOLDER-${index}\n\n**验收判据**\n- 甲\n`);
    expect((await run(["new", path, "--title", `t${index + 1}`, "--body-file", bodyFile])).code).toBe(0);
  }
  let text = readFileSync(path, "utf8");
  bodies.forEach((body, index) => { text = text.replace(`PLACEHOLDER-${index}\n`, body); });
  writeFileSync(path, text);
  return path;
}
const filler = (kib: number, tag: string) => Array.from({ length: kib * 16 }, (_, i) => `${tag} line ${i} ${"x".repeat(50)}`).join("\n") + "\n";

test("a big ledger of open bodies gets a size line after the compaction line; json agrees", async () => {
  const path = await ledgerFile([filler(60, "a") + rounds, filler(50, "b"), filler(30, "c")]);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  const { openBodies, bytes } = json.size;
  expect(bytes).toBeGreaterThanOrEqual(131072);
  expect(openBodies.share).toBeGreaterThanOrEqual(0.5);
  expect(openBodies.share).toBe(Math.round(openBodies.share * 100) / 100);
  expect(openBodies.largest.map(({ id }: { id: string }) => id)).toEqual(["1", "2", "3"]);
  expect(openBodies.largest[0].bytes).toBeGreaterThan(openBodies.largest[1].bytes);
  const text = (await run(["check", path])).stdout.trimEnd().split("\n");
  const line = text.at(-1)!;
  expect(text.at(-2)).toMatch(/^compaction: /);
  expect(line.startsWith("size: open bodies hold ")).toBe(true);
  expect(line).toContain(`hold ${(openBodies.bytes / 1024).toFixed(1)} KiB (${Math.round(openBodies.share * 100)}%)`);
  expect(line).toContain(`largest #1 ${(openBodies.largest[0].bytes / 1024).toFixed(1)} KiB, #2 `);
  expect(line).toContain(`closing a finished issue moves its body to ledger.archive.md (issuemd close '${path}' ID --dry-run)`);
});

test("without a compaction line the size line follows the summary", async () => {
  const path = await ledgerFile([filler(140, "a")]);
  const text = (await run(["check", path])).stdout.trimEnd().split("\n");
  expect(text.at(-2)).toMatch(/^0 errors, /);
  expect(text.at(-1)).toMatch(/^size: open bodies hold /);
});

test("largest keeps five, bytes descending, ties by id", async () => {
  const path = await ledgerFile(Array.from({ length: 7 }, () => filler(20, "s")));
  const largest = JSON.parse((await run(["check", path, "--json"])).stdout).size.openBodies.largest;
  expect(largest.map(({ id }: { id: string }) => id)).toEqual(["1", "2", "3", "4", "5"]);
});

test("blocked archive writes point at sync --archive-lost", async () => {
  const path = await ledgerFile([filler(70, "a") + rounds, filler(70, "b") + rounds]);
  const preview = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  const snap = /snapshot: ([0-9a-f]{16})/.exec(preview.stderr)![1]!;
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snap])).code).toBe(0);
  const archive = join(path, "..", "ledger.archive.md");
  expect(existsSync(archive)).toBe(true);
  unlinkSync(archive);
  const line = (await run(["check", path])).stdout.split("\n").find((entry) => entry.startsWith("size:"))!;
  expect(line).toContain("; archive writes are blocked (");
  expect(line).toContain("is missing");
  expect(line).toContain(", so closing issues will not shrink it; restore it (for example from git) or record the loss with issuemd sync '" + path + "' --archive-lost --dry-run");
  expect(line).not.toContain("issuemd close");
  expect(line).not.toContain("moves its body");
  const compaction = (await run(["check", path])).stdout.split("\n").find((entry) => entry.startsWith("compaction:"))!;
  const reason = /archive writes are blocked \((.*)\), so closing/.exec(line)![1]!;
  expect(compaction).toContain(reason);
});

test("a small ledger prints no size line and keeps its json size fields", async () => {
  const path = await ledgerFile([filler(2, "a")]);
  expect((await run(["check", path])).stdout).not.toContain("size:");
  const { openBodies } = JSON.parse((await run(["check", path, "--json"])).stdout).size;
  expect(openBodies.largest).toHaveLength(1);
  const big = await ledgerFile([filler(2, "a")]);
  writeFileSync(big, readFileSync(big, "utf8") + "\n" + "z".repeat(200000) + "\n");
  const json = JSON.parse((await run(["check", big, "--json"])).stdout);
  expect(json.size.openBodies.share).toBeLessThan(0.5);
  expect((await run(["check", big])).stdout).not.toContain("size:");
});

test("stdin: real-name fallback and no command in the size line", async () => {
  const path = await ledgerFile([filler(140, "a")]);
  const piped = Bun.spawn(["bun", "run", fileURLToPath(new URL("../bin/issuemd.ts", import.meta.url)), "check", "-"], { cwd: tmpdir(), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  piped.stdin.write(readFileSync(path, "utf8"));
  piped.stdin.end();
  const stdout = await new Response(piped.stdout).text();
  await piped.exited;
  const line = stdout.split("\n").find((entry) => entry.startsWith("size:"))!;
  expect(line).toEndWith("closing a finished issue moves its body to <stem>.archive.md");
});
