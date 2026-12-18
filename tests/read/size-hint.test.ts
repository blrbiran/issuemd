import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { tempDir, archiveWrites, printedToken } from "../kit.js";

// Round 41 B2: a big ledger made mostly of open bodies says where the bytes
// are (`size:` line after the compaction line); `--json.size.openBodies`
// carries the same numbers. Small ledgers print exactly what they did.

const dir = tempDir("issuemd-r41-size-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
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

test.skipIf(!archiveWrites)("a big ledger of open bodies gets a size line after the compaction line; json agrees", async () => {
  const path = await ledgerFile([filler(60, "a") + rounds, filler(50, "b"), filler(30, "c")]);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  const { openBodies, bytes } = json.size;
  expect(bytes).toBeGreaterThanOrEqual(131072);
  expect(openBodies.share).toBeGreaterThanOrEqual(0.5);
  expect(openBodies.share).toBe(Math.round(openBodies.share * 100) / 100);
  expect(openBodies.largest.map(({ id }: { id: string }) => id)).toEqual(["1", "2", "3"]);
  expect(openBodies.largest[0].bytes).toBeGreaterThan(openBodies.largest[1].bytes);
  const text = (await run(["check", path])).stdout.trimEnd().split("\n");
  const line = text.at(-2)!;
  expect(text.at(-3)).toMatch(/^compaction: /);
  expect(text.at(-1)).toMatch(/^0 errors, /);
  expect(line.startsWith("size: open bodies hold ")).toBe(true);
  expect(line).toContain(`hold ${(openBodies.bytes / 1024).toFixed(1)} KiB (${Math.round(openBodies.share * 100)}%)`);
  expect(line).toContain(`largest #1 ${(openBodies.largest[0].bytes / 1024).toFixed(1)} KiB, #2 `);
  expect(line).toContain(`closing a finished issue moves its body to ledger.archive.md (issuemd close ${ledgerArgument(path)} ID --dry-run)`);
});

test("without a compaction line the size line still precedes the final summary", async () => {
  const path = await ledgerFile([filler(140, "a")]);
  const text = (await run(["check", path])).stdout.trimEnd().split("\n");
  expect(text.at(-2)).toMatch(/^size: open bodies hold /);
  expect(text.at(-1)).toMatch(/^0 errors, /);
});

test("largest keeps five, bytes descending, ties by id", async () => {
  const path = await ledgerFile(Array.from({ length: 7 }, () => filler(20, "s")));
  const largest = JSON.parse((await run(["check", path, "--json"])).stdout).size.openBodies.largest;
  expect(largest.map(({ id }: { id: string }) => id)).toEqual(["1", "2", "3", "4", "5"]);
});

async function missingArchive(bodies: string[]): Promise<string> {
  const path = await ledgerFile(bodies);
  const preview = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  const snap = printedToken(preview.stderr);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snap])).code).toBe(0);
  const archive = join(path, "..", "ledger.archive.md");
  expect(existsSync(archive)).toBe(true);
  unlinkSync(archive);
  return path;
}

test.skipIf(!archiveWrites)("blocked archive writes: with a compaction line the size line points at it instead of repeating the reason", async () => {
  const path = await missingArchive([filler(70, "a") + rounds, filler(70, "b") + rounds]);
  const text = (await run(["check", path])).stdout.split("\n");
  const compaction = text.find((entry) => entry.startsWith("compaction:"))!;
  expect(compaction).toContain("archive writes are blocked: ");
  expect(compaction).toContain("--archive-lost --dry-run");
  const line = text.find((entry) => entry.startsWith("size:"))!;
  expect(line).toEndWith("; archive writes are blocked (see the compaction line above), so closing issues will not shrink it");
  expect(line).not.toContain("--archive-lost");
  expect(line).not.toContain("issuemd close");
});

test.skipIf(!archiveWrites)("blocked archive writes without a compaction line: the reason once, with the real file", async () => {
  // #1's older rounds moved out, #2 has none: no compaction line.
  const path = await missingArchive([filler(70, "a") + rounds, filler(70, "b")]);
  const text = (await run(["check", path])).stdout.split("\n");
  expect(text.some((entry) => entry.startsWith("compaction:"))).toBe(false);
  const line = text.find((entry) => entry.startsWith("size:"))!;
  expect(line).toContain("; archive writes are blocked (the ledger points to 1 frame(s) in 'ledger.archive.md', but that file is missing; restore it (for example from git)");
  expect(line).toContain(`record the loss with issuemd sync ${ledgerArgument(path)} --archive-lost --dry-run`);
  expect(line.split("--archive-lost").length).toBe(2);
  expect(line.split("restore it").length).toBe(2);
  expect(line).toEndWith(", so closing issues will not shrink it");
  expect(line).not.toContain("moves its body");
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
  const piped = Bun.spawn(["bun", "run", fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url)), "check", "-"], { cwd: tmpdir(), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  piped.stdin.write(readFileSync(path, "utf8"));
  piped.stdin.end();
  const stdout = await new Response(piped.stdout).text();
  await piped.exited;
  const line = stdout.split("\n").find((entry) => entry.startsWith("size:"))!;
  expect(line).toEndWith("closing a finished issue moves its body to <stem>.archive.md");
});
