import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { built } from "../built.js";
import { shellQuote } from "../../src/cli-text.js";
import { run } from "../../src/cli.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-14");
const fixture = writerInDirs(tempDir("issuemd-criteria-prose-"));
const criterion = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。";
const withCandidate = (text: string) => canonical.replace(criterion, `${criterion}\n\n${text}`);

const supplement = "**残留判据**：这是一段背景说明。";

test("check emits the same copyable W264 preview in text and JSON for a named file", async () => {
  const spaced = writerInDirs(tempDirForSpaced, "owner's ledger.md");
  const source = withCandidate(supplement);
  const file = spaced(source);
  const checked = await run(["check", file]);
  const json = await run(["check", file, "--json"]);
  const { message } = JSON.parse(json.stdout).diagnostics.warnings.find(({ code }: { code: string }) => code === "W264");
  const command = /preview: (issuemd .*? --dry-run)(?:\.| \()/.exec(message)?.[1];
  expect(command).toContain(`issuemd body ${shellQuote(file)} 3 --relabel`);
  expect(checked.stdout).toContain(command!);
  if (process.platform !== "win32") {
    const preview = spawnSync("/bin/sh", ["-c", command!.replace(/^issuemd /, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
    expect(preview.status, preview.stderr).toBe(0);
    expect(preview.stdout).toContain("+**Explanation**");
  }
  expect(readFileSync(file, "utf8")).toBe(source);
});

const tempDirForSpaced = tempDir("issuemd-criteria-spaced-");

test("check on stdin leaves a named-file placeholder for W264", () => {
  const checked = spawnSync("node", [built("bin/issuemd.js"), "check", "-", "--json"], { input: withCandidate(supplement), encoding: "utf8" });
  expect(checked.status, checked.stderr).toBe(0);
  const { message } = JSON.parse(checked.stdout).diagnostics.warnings.find(({ code }: { code: string }) => code === "W264");
  expect(message).toContain("issuemd body FILE 3 --relabel");
});

test("W264 points to relabeling explanatory prose without altering any payload bytes", async () => {
  const file = fixture(withCandidate(supplement));
  const before = readFileSync(file, "utf8");
  const check = await run(["check", file]);
  expect(check.stdout).toContain("W264");
  expect(check.stdout).toContain("--relabel");
  expect(check.stdout).toContain("--dry-run");
  const args = ["body", file, "3", "--relabel", "残留判据", "--to", "补充说明"];
  const result = await run([...args, "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect((await run([...args, "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(before.replace(supplement, "**补充说明**：这是一段背景说明。"));
  const checked = await run(["check", file, "--strict"]);
  expect(checked.code).toBe(0);
  expect(checked.stdout).not.toContain("W264");
  expect((await run(["close", file, "3", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  expect((await run(["reopen", file, "3"])).code).toBe(0);
  expect((await run(["show", file, "3", "--body-only"])).stdout).toContain("**补充说明**：这是一段背景说明。");
});

test("ordinary relabel does not hide an inline criterion or a no-change pointer", async () => {
  for (const [label, contents] of [["残留判据", "1. 应当保留这条。"], ["判据（不变）", "同上。"]] as const) {
    const file = fixture(withCandidate(`**${label}**：${contents}`));
    const result = await run(["body", file, "3", "--relabel", label, "--to", "补充说明", "--dry-run"]);
    expect(result.code).toBe(2);
  }
});

test("relabel does not hide a numbered continuation behind explanatory prose", async () => {
  const body = "**验收判据**\n\n1. Primary assertion\n\n" + supplement + "\n\n**其他**\n\n2. Subsequent assertion";
  const file = fixture(canonical.replace(criterion, body));
  const before = readFileSync(file);
  expect((await run(["check", file])).stdout).toContain("W281");
  expect((await run(["body", file, "3", "--relabel", "残留判据", "--to", "Explanation", "--dry-run"])).code).toBe(2);
  expect(readFileSync(file)).toEqual(before);
});

test("relabel protects qualified inline criteria and historical label targets", async () => {
  const cases = [
    ["**残留判据**（前端(复核)）：1. A criterion", "残留判据（前端(复核)）", "Explanation"],
    [supplement, "残留判据", "关闭时判据"],
  ];
  for (const [source, from, to] of cases) {
    const file = fixture(withCandidate(source!));
    const result = await run(["body", file, "3", "--relabel", from!, "--to", to!, "--dry-run"]);
    expect(result.code).toBe(2);
  }
});

test("merge-nearby exposes the skipped issue and source line on preview and no-op apply", async () => {
  const file = fixture(withCandidate(supplement));
  const before = readFileSync(file, "utf8");
  const sourceLine = before.split("\n").indexOf(supplement) + 1;
  for (const flags of [["--dry-run"], []]) {
    const result = await run(["sync", file, "--merge-nearby", ...flags, "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ noChanges: true, skipped: [{ id: "3", line: sourceLine, reason: expect.stringContaining("prose") }] });
    expect(readFileSync(file, "utf8")).toBe(before);
  }
});
