import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-r42-budget-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const criteria = "**验收判据**：重启后保持上次宽度。";
const largeRound = `**第一轮复核（2026-11-01）**：${"字".repeat(300)}`;
const newRound = "**第二轮复核（2026-11-02）**：新证据。";
const argvArchive = ["--to-archive", "--keep-latest", "1"];
const archiveHint = (file: string) => `move older rounds out with: issuemd body '${file}' 2 ${argvArchive.join(" ")} --dry-run`;
const trimHint = (file: string, id: string) => `review a trimmed copy with: issuemd body '${file}' ${id} --body-file REVIEWED.md --dry-run`;

function write(name: string, text: string) {
  const file = join(dir, `${name}.md`);
  writeFileSync(file, text);
  return file;
}
function fixture(name: string, bytes: number, lines: number, body = canonical) {
  return write(name, body.replace("## 怎么用", `<!-- issuemd:limits: body-bytes=${bytes} body-lines=${lines} -->\n\n## 怎么用`));
}
async function warning(file: string, id: string) {
  const { warnings } = JSON.parse((await run(["check", file, "--json"])).stdout);
  return warnings.find((item: { code: string; id: string }) => item.code === "W201" && item.id === id)?.message;
}

test("append before a label previews an over-limit body and names a working archive step", async () => {
  const file = fixture("append before", 750, 300, canonical.replace(criteria, `${largeRound}\n\n${criteria}`));
  const input = write("second", newRound + "\n");
  const args = ["body", file, "2", "--append", "--before", "验收判据", "--body-file", input];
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
  expect(await warning(file, "2")).toContain(archiveHint(file));
  const compact = JSON.parse((await run(["body", file, "2", ...argvArchive, "--dry-run", "--json"])).stdout);
  expect(compact.items[0].runs).toHaveLength(1);
  expect((await run(["body", file, "2", ...argvArchive, "--if-unchanged", compact.ifUnchanged])).code).toBe(0);
  expect(await warning(file, "2")).toBeUndefined();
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
    expect(await warning(file, id)).not.toContain("--to-archive");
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
