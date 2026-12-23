import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { shellQuote } from "../../src/cli-text.js";
import { built } from "../built.js";
import { joinClauses } from "../../src/ledger-edit.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-scoped-criteria-"), "owner's ledger.md");
const anchor2 = "**验收判据**：重启后保持上次宽度。";
const anchor3 = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。";
const supplement = (text: string) => `\n\n**补充判据**\n\n1. ${text}`;
const two = canonical.replace(anchor2, anchor2 + supplement("Other issue criterion")).replace(anchor3, anchor3 + supplement("Selected criterion"));
const merged3 = two.replace(anchor3 + supplement("Selected criterion"), `${anchor3}\n\n1. Selected criterion`);
const scope = (file: string, ids = "3") => ["sync", file, "--merge-nearby", "--ids", ids];
const json = async (args: string[]) => {
  const r = await run([...args, "--json"]);
  return { code: r.code, body: JSON.parse(r.stdout) };
};

test("the criteria projection keeps existing punctuation and whitespace across empty clauses", () => {
  expect(joinClauses(["A； ", "", "B;\t", "\u00a0", "C", "", "D"])).toBe("A； B;\t\u00a0C；D");
});

test("a scoped merge reviews and applies only that issue", async () => {
  const file = fixture(two);
  const args = scope(file);
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.body.diff).toContain("Selected criterion");
  expect(preview.body.diff).not.toContain("Other issue criterion");
  expect(preview.body.nextCommand).toContain("--if-unchanged");
  expect(readFileSync(file, "utf8")).toBe(two);
  if (process.platform === "win32") {
    expect((await json([...args, "--if-unchanged", preview.body.ifUnchanged])).code).toBe(0);
  } else {
    const apply = spawnSync("/bin/sh", ["-c", preview.body.nextCommand.replace(/^issuemd /, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
    expect(apply.status, apply.stderr).toBe(0);
  }
  expect(readFileSync(file, "utf8")).toBe(merged3);
  expect((await json(["check", file])).body.diagnostics.warnings.filter((w: { code: string }) => w.code === "W264").map((w: { id: string }) => w.id)).toEqual(["2"]);
  const noOp = await json([...args, "--dry-run"]);
  expect(noOp.body.noChanges).toBe(true);
  expect(noOp.body.nextCommand).toBeUndefined();
});

test("explicit multi-issue repair is all-or-nothing when one body cannot merge", async () => {
  const source = two.replace("1. Selected criterion", "An explanation, not an item.");
  const file = fixture(source);
  const out = await json([...scope(file, "2,3"), "--dry-run"]);
  expect(out.code).toBe(2);
  expect(out.body.error).toContain("#3");
  expect(out.body.error).toContain("prose");
  expect(out.body.nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(source);
  expect(existsSync(file.replace(/\.md$/, ".archive.md"))).toBe(false);
});

test.each(["2. May be a hidden criterion", "3. May become a hidden criterion"])("scoped merge cannot move the apparent criteria boundary: %s", async (hanging) => {
  const source = canonical.replace(anchor3, `**验收判据**\n\n1. Current\n\n**背景**\n\n${hanging}${supplement("Selected criterion")}`);
  const file = fixture(source);
  const refused = await json([...scope(file), "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.body.error).toMatch(/boundary|continuation|outside/i);
  expect(refused.body.nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("a selected body with unresolved W264 is not silently skipped as no work", async () => {
  const source = two.replace(anchor3 + supplement("Selected criterion"),
    `**验收判据**${supplement("Earlier unresolved criterion")}\n\n${anchor3}`);
  const file = fixture(source);
  expect((await json(["check", file])).body.diagnostics.warnings.some((w: { code: string; id: string }) => w.code === "W264" && w.id === "3")).toBe(true);
  const refused = await json([...scope(file, "2,3"), "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.body.nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("suffix IDs and reordered equivalent selectors share one exact operation", async () => {
  const source = two.replace("| 3 |", "| 3a |").replace("### Issue 3:", "### Issue 3a:");
  const file = fixture(source);
  const pre = await json([...scope(file, "2-2,3a"), "--dry-run"]);
  expect(pre.code).toBe(0);
  expect((await json([...scope(file, "3a,2"), "--if-unchanged", pre.body.ifUnchanged])).code).toBe(0);
  const warnings = (await json(["check", file])).body.diagnostics.warnings;
  expect(warnings.every((w: { code: string }) => w.code !== "W264")).toBe(true);
});

test.each(["1", "99"])("a closed or absent selected ID does not let another issue write: %s", async (id) => {
  const file = fixture(two);
  const refused = await json([...scope(file, `2,${id}`), "--dry-run"]);
  // A closed id is in the wrong state (2); an absent one is a missing target (1, #393).
  expect(refused.code).toBe(id === "99" ? 1 : 2);
  expect(refused.body.error).toContain(`#${id}`);
  expect(refused.body.nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(two);
});

test("both read and close diagnostics preview a scoped command in a shell", async () => {
  const file = fixture(two);
  const warning = (await json(["check", file])).body.diagnostics.warnings.find((w: { id: string; code: string }) => w.id === "3" && w.code === "W264");
  const close = await json(["close", file, "3", "--criteria-from-body", "--dry-run"]);
  const preview = `issuemd sync ${shellQuote(file)} --merge-nearby --ids 3 --dry-run`;
  expect(warning.message).toContain(preview);
  expect(close.body.error).toContain(preview);
  if (process.platform !== "win32") {
    const printed = /issuemd sync .*? --merge-nearby --ids 3 --dry-run/.exec(warning.message)![0];
    const result = spawnSync("/bin/sh", ["-c", printed.replace(/^issuemd /, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("#3");
    expect(result.stderr).not.toContain("#2");
  }
  expect(readFileSync(file, "utf8")).toBe(two);
});

test("the prose preview uses the precise occurrence and avoids an occupied name", async () => {
  const first = "**补充判据**：Existing pre-criteria note.";
  const later = "**补充判据**：This explains why.";
  const source = canonical.replace(anchor3, `${first}\n\n${anchor3}\n\n**Explanation**：Used label.\n\n${later}`);
  const file = fixture(source);
  const warnings = (await json(["check", file])).body.diagnostics.warnings;
  const prose = warnings.find((w: { code: string }) => w.code === "W264").message;
  const preview = `issuemd body ${shellQuote(file)} 3 --relabel '补充判据' --to 'Explanation 2' --occurrence 2 --dry-run`;
  expect(prose).toContain(preview);
  if (process.platform !== "win32") {
    const result = spawnSync("/bin/sh", ["-c", preview.replace(/^issuemd /, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("+**Explanation 2**：This explains why.");
    expect(result.stdout).not.toContain(`-${first}`);
  }
  expect(readFileSync(file, "utf8")).toBe(source);
});

test.each(["**附加判据**：An explanation.", "**附加判据**（仅 Windows）：An explanation."])("mixed criteria do not advertise an unsafe action: %s", async (prose) => {
  const file = fixture(two.replace("1. Selected criterion", `1. Selected criterion\n\n${prose}`));
  const warnings = (await json(["check", file])).body.diagnostics.warnings.filter((w: { id: string; code: string }) => w.id === "3" && w.code === "W264");
  expect(warnings).toHaveLength(2);
  for (const { message } of warnings) {
    expect(message).not.toContain("--merge-nearby --ids");
    if (prose.includes("Windows")) expect(message).not.toContain(" --relabel ");
  }
});

test("a criterion-shaped block inside a raw HTML example stays in the example", async () => {
  const source = canonical.replace(anchor3, `${anchor3}\n\n**示例**\n\n<pre>\n**补充判据**\n\n1. Example only\n\n**末尾**\n</pre>`);
  const file = fixture(source);
  // 2026-12-19 (#401): the label inside <pre> is no label, so there is no
  // supplement block to warn about or merge.
  const warning = (await json(["check", file])).body.diagnostics.warnings.find((w: { id: string; code: string }) => w.id === "3" && w.code === "W264");
  expect(warning).toBeUndefined();
  const merge = await json([...scope(file), "--dry-run"]);
  expect(merge.code).toBe(0);
  expect(merge.body.noChanges).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("a label starting with a hyphen still has an executable prose repair", async () => {
  const source = canonical.replace(anchor3, `${anchor3}\n\n**-补充判据**：Explanation of the preceding criterion.`);
  const file = fixture(source);
  const warning = (await json(["check", file])).body.diagnostics.warnings.find((w: { code: string }) => w.code === "W264");
  const command = /issuemd body .*? --dry-run/.exec(warning.message)![0];
  expect(command).toContain("--relabel='-补充判据'");
  if (process.platform !== "win32") {
    const preview = spawnSync("/bin/sh", ["-c", command.replace(/^issuemd /, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
    expect(preview.status, preview.stderr).toBe(0);
  }
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("pointer-only repair verifies the non-empty canonical, even after an empty one", async () => {
  const source = canonical.replace(anchor3, "**验收判据**\n\n**验收判据**\n\n1. Main\n\n**判据（不变）**：同上。");
  const file = fixture(source);
  const preview = await json([...scope(file), "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.body.diff).toContain("-**判据（不变）**：同上。");
  expect(preview.body.diff).not.toContain("-1. Main");
  expect((await json([...scope(file), "--if-unchanged", preview.body.ifUnchanged])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain("1. Main");
});

test("a nearby prose block does not mask the continuation blocker", async () => {
  const source = canonical.replace(anchor3, "**验收判据**\n\n1. Main\n\n**背景**\n\n2. Continuation\n\n**补充判据**：An explanation.");
  const file = fixture(source);
  const preview = await json([...scope(file), "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.body.error).toContain("criteria boundary");
  expect(preview.body.error).not.toContain("--keep-body");
});

test("selected merge rejects bare, different-scope and stale gates", async () => {
  const file = fixture(two);
  const pre = await json([...scope(file), "--dry-run"]);
  expect(pre.code).toBe(0);
  expect((await json([...scope(file), "--if-unchanged", pre.body.snapshot])).code).toBe(4);
  expect((await json([...scope(file, "2"), "--if-unchanged", pre.body.ifUnchanged])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(two);
  expect((await run(["priority", file, "4", "P0"])).code).toBe(0);
  const newer = readFileSync(file, "utf8");
  expect((await json([...scope(file), "--if-unchanged", pre.body.ifUnchanged])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(newer);
});
