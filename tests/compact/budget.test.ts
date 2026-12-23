import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";

const dir = tempDir("issuemd-r42-budget-");
const criteria = "**验收判据**：重启后保持上次宽度。";
const largeRound = `**第一轮复核（2026-11-01）**：${"字".repeat(300)}`;
const newRound = "**第二轮复核（2026-11-02）**：新证据。";
const argvArchive = ["--to-archive", "--keep-latest", "1"];
const archiveHint = (file: string) => `move older rounds out with: issuemd body ${ledgerArgument(file)} 2 ${argvArchive.join(" ")} --dry-run`;
const trimHint = (file: string, id: string) => `review a trimmed copy with: issuemd body ${ledgerArgument(file)} ${id} --body-file REVIEWED.md --dry-run`;

function write(name: string, text: string) {
  const file = join(dir, `${name}.md`);
  writeFileSync(file, text);
  return file;
}
function fixture(name: string, bytes: number, lines: number, body = canonical) {
  return write(name, body.replace("## 怎么用", `<!-- issuemd:limits: body-bytes=${bytes} body-lines=${lines} -->\n\n## 怎么用`));
}
async function warning(file: string, id: string) {
  const { diagnostics: { warnings } } = JSON.parse((await run(["check", file, "--json"])).stdout);
  return warnings.find((item: { code: string; id: string }) => item.code === "W201" && item.id === id)?.message;
}

test.skipIf(!archiveWrites)("append before a label previews an over-limit body and names a working archive step", async () => {
  const file = fixture("append before", 750, 300, canonical.replace(criteria, `${largeRound}\n\n${criteria}`));
  const input = write("second", newRound + "\n");
  // The unclosed <pre> hides **验收判据** (CommonMark, #401), so the new round goes before the first one.
  const args = ["body", file, "2", "--append", "--before", "第一轮复核（2026-11-01）", "--body-file", input];
  const original = readFileSync(file, "utf8");
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toMatch(/W201: #2 .*after \d+ bytes \/ limit 750, over by \d+/);
  expect(preview.stderr).toContain(archiveHint(file));
  expect(readFileSync(file, "utf8")).toBe(original);
  const proposed = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const applied = JSON.parse((await run([...args, "--if-unchanged", proposed.ifUnchanged, "--json"])).stdout);
  expect(applied.ok).toBe(true);
  const { bodyBytes, bodyLines } = JSON.parse((await run(["limits", file, "--id", "2", "--json"])).stdout);
  const budget = { wouldExceed: true, after: { bodyBytes, bodyLines }, limit: { bodyBytes: 750, bodyLines: 300 }, over: { bodyBytes: bodyBytes - 750, bodyLines: 0 } };
  expect(proposed).toMatchObject(budget);
  expect(applied).toMatchObject(budget);
  const checkWarning = await warning(file, "2");
  expect(checkWarning).toContain(archiveHint(file));
  expect(checkWarning).not.toContain(trimHint(file, "2"));
  const compact = JSON.parse((await run(["body", file, "2", ...argvArchive, "--dry-run", "--json"])).stdout);
  expect(compact.items[0].runs).toHaveLength(1);
  expect((await run(["body", file, "2", ...argvArchive, "--if-unchanged", compact.ifUnchanged])).code).toBe(0);
  const remaining = JSON.parse((await run(["limits", file, "--id", "2", "--json"])).stdout);
  const netBytes = remaining.bodyBytes - bodyBytes;
  const netLines = remaining.bodyLines - bodyLines;
  expect(netBytes).toBeLessThan(0);
  expect(-netBytes).toBeLessThan(compact.items[0].runs[0].bytes);
  expect(netLines).toBe(1); // The pointer and following blank line take more space than the moved round.
  const netChange = `net body change: ${netBytes} UTF-8 bytes, +${netLines} line;`;
  for (const message of [preview.stderr, proposed.report, applied.report, checkWarning]) {
    expect(message).toContain(netChange);
  }
  expect(await warning(file, "2")).toBeUndefined();
});

test.skipIf(!archiveWrites)("line-only W201 does not recommend a move whose pointer makes the body longer", async () => {
  const shortRound = "**第一轮复核（2026-11-01）**：旧。";
  const file = fixture("line-only", 20480, 6, canonical.replace(criteria, `${shortRound}\n\n${newRound}\n\n${criteria}`));
  const message = await warning(file, "2");
  expect(message).toMatch(/Issue body exceeds limits: \d+ lines \(limit 6\);/);
  expect(message).not.toContain(archiveHint(file));
  expect(message).toContain(trimHint(file, "2"));
});

test.skipIf(!archiveWrites)("W201 offers a useful partial reduction and states the residual overage", async () => {
  const file = fixture("partial", 100, 300, canonical.replace(criteria, `${largeRound}\n\n${newRound}\n\n${criteria}`));
  const message = await warning(file, "2");
  expect(message).toContain(archiveHint(file));
  expect(message).toMatch(/still over after archiving: \d+ bytes/);
  expect(message).toContain(trimHint(file, "2"));
});

test.skipIf(!archiveWrites)("W201 does not trade an improved byte overage for a worse line overage", async () => {
  const file = fixture("two-dimensions", 750, 6, canonical.replace(criteria, `${largeRound}\n\n${newRound}\n\n${criteria}`));
  const message = await warning(file, "2");
  expect(message).toMatch(/750\), \d+ lines \(limit 6\)/);
  expect(message).not.toContain(archiveHint(file));
  expect(message).toContain(trimHint(file, "2"));
});

for (const verb of ["new", "body"]) {
  test(`${verb} --body-file reports both exceeded dimensions and suggests a reviewed trim`, async () => {
    const file = fixture(`trim-${verb}`, 20, 2);
    const input = write(`replacement-${verb}`, `**现象**：${"字".repeat(15)}\n\n${criteria}\n`);
    const id = verb === "new" ? "21" : "2";
    const args = [verb, file, ...(verb === "new" ? ["--title", "Budget example"] : [id]), "--body-file", input];
    const proposed = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
    expect(proposed.ok).toBe(true);
    expect(proposed.report).toMatch(/after \d+ bytes \/ limit 20, over by \d+.*after \d+ lines \/ limit 2, over by \d+/);
    expect(proposed.report).toContain(trimHint(file, id));
    const applied = JSON.parse((await run([...args, "--if-unchanged", proposed.ifUnchanged, "--json"])).stdout);
    expect(applied.ok).toBe(true);
    expect(applied).toMatchObject({ wouldExceed: true, after: proposed.after, limit: proposed.limit, over: proposed.over });
    expect(applied.report).toContain(trimHint(file, id));
    const checkWarning = await warning(file, id);
    expect(checkWarning).toContain(trimHint(file, id));
    expect(checkWarning).not.toContain("--to-archive");
  });
}

test("append with a blocked archive offers a trim even when the planner finds an old round", async () => {
  const file = fixture("blocked", 750, 300, canonical.replace(criteria, `${largeRound}\n\n${criteria}`));
  write("blocked.archive", "This is not an issuemd archive.\n");
  const input = write("blocked-input", newRound + "\n");
  const result = await run(["body", file, "2", "--append", "--body-file", input, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain(trimHint(file, "2"));
  expect(result.stderr).not.toContain(archiveHint(file));
});

test.skipIf(!archiveWrites)("check withholds the W201 archive command when the preview rejects a bare CR", async () => {
  const body = canonical.replace(criteria, `${largeRound}\n\n${newRound}\n\n${criteria}`)
    .replace("**期望**：可拖拽并记忆。", "**期望**：可拖拽\r并记忆。");
  const file = fixture("bare-cr", 750, 300, body);
  const preview = await run(["body", file, "2", ...argvArchive, "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr).toContain("refusing a candidate containing a bare CR");
  const message = await warning(file, "2");
  expect(message).toContain("Issue body exceeds limits");
  expect(message).toContain(trimHint(file, "2"));
  expect(message).not.toContain(archiveHint(file));
});

test.skipIf(!archiveWrites)("W201 withholds an archive move that would expose a structural error", async () => {
  const body = canonical.replace(criteria, `${largeRound}\n<pre>\n\n${criteria}`) +
    "\n### 关闭判据记录 #1（2026-11-30）\n</pre>\n";
  const file = fixture("structural-error", 750, 300, body);
  const input = write("structural-input", newRound + "\n");
  // The unclosed <pre> hides **验收判据** (CommonMark, #401), so the new round goes before the first one.
  const args = ["body", file, "2", "--append", "--before", "第一轮复核（2026-11-01）", "--body-file", input];
  const proposed = await run([...args, "--dry-run"]);
  expect(proposed.code).toBe(0);
  expect(proposed.stderr).toContain(trimHint(file, "2"));
  const applied = await run(args);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain(trimHint(file, "2"));

  const archive = await run(["body", file, "2", ...argvArchive, "--dry-run"]);
  expect(archive.code).toBe(3);
  expect(archive.stderr).toContain("the change would introduce 1 error(s)");
  expect(archive.stderr).toContain("E131");
  const checkWarning = await warning(file, "2");
  expect(checkWarning).toContain(trimHint(file, "2"));
  expect(checkWarning).not.toContain(archiveHint(file));
});

test.skipIf(!archiveWrites)("check bounds the number of archive proofs for ledgers with many oversized bodies", async () => {
  const ids = Array.from({ length: 8 }, (_, i) => i + 21);
  const rows = ids.map((id) => `| ${id} | 未决 | P2 | Budget ${id} |`).join("\n");
  const bodies = ids.map((id) => `### Issue ${id}: Budget ${id}\n\n${largeRound}\n\n${newRound}\n\n${criteria}\n`).join("\n");
  const file = fixture("many-oversized", 750, 300, canonical.replace("\n## 已关闭", `${rows}\n\n## 已关闭`)
    .replace("## 附录", `${bodies}\n## 附录`));
  const { diagnostics: { warnings } } = JSON.parse((await run(["check", file, "--json"])).stdout);
  const oversized = warnings.filter(({ code }: { code: string }) => code === "W201");
  expect(oversized.map(({ id }: { id: string }) => id)).toEqual(ids.map(String));
  for (const { id, message } of oversized.slice(0, 3)) {
    expect(message).toContain(`issuemd body ${ledgerArgument(file)} ${id} ${argvArchive.join(" ")} --dry-run`);
    expect(message).not.toContain(trimHint(file, id));
  }
  for (const { id, message } of oversized.slice(3)) {
    expect(message).toContain(trimHint(file, id));
    expect(message).not.toContain("--to-archive");
  }
});

test("under-budget append has no budget warning or receipt fields", async () => {
  const file = fixture("under", 1000, 300);
  const input = write("small", newRound + "\n");
  const result = await run(["body", file, "2", "--append", "--body-file", input, "--json"]);
  const receipt = JSON.parse(result.stdout);
  expect(receipt).toMatchObject({ ok: true, code: 0, snapshot: expect.stringMatching(/^[a-f0-9]{16}$/) });
  for (const key of ["wouldExceed", "after", "limit", "over"]) expect(receipt).not.toHaveProperty(key);
  expect(receipt.report ?? "").not.toContain("W201");
});

test("help explains that the budget warning is advisory", async () => {
  for (const command of [[], ["body"], ["new"]]) {
    expect((await run([...command, "--help"])).stdout).toContain("W201 is advisory; the write still applies");
  }
});
