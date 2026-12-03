import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 A1 + E1: a `## 附录`-shaped line hidden by a fence / comment / raw
// HTML block is only an archive hazard when that block does not open and
// close inside one visible unit (an issue body, a kept-body payload, a note
// frame, or the stretch between two visible headings). A diff context line
// quoted in an issue body must not block every close on the ledger.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-hidden-appendix-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const w266 = async (path: string) =>
  JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter(({ code }: { code: string }) => code === "W266");

const issue2Criteria = "**验收判据**：重启后保持上次宽度。\n";
const issue4Criteria = "**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n";
const fencedInIssue2 = canonical.replace(issue2Criteria, `${issue2Criteria}\n\`\`\`text\n ## 附录\n## 附录\n\`\`\`\n`);

test("a closed fence quoting ## 附录 in an issue body does not block close, batch close, or a closed-row note", async () => {
  expect(fencedInIssue2).not.toBe(canonical);
  const path = fresh(fencedInIssue2);
  const before = sha(path);
  const one = await run(["close", path, "3", "--status", "已修", "--dry-run"]);
  expect(one.stderr).not.toContain("附录");
  expect(one.code).toBe(0);
  const self = await run(["close", path, "2", "--status", "已修", "--dry-run"]);
  expect(self.code).toBe(0);
  const many = await run(["close", path, "3", "4", "--status", "已修", "--dry-run"]);
  expect(many.code).toBe(0);
  const note = await run(["close", path, "1", "--note", "补记一条", "--dry-run"]);
  expect(note.code).toBe(0);
  expect(sha(path)).toBe(before);
  expect(await w266(path)).toEqual([]);
});

test("a fenced ## 附录 inside a kept-body payload does not block later closes or move-evidence", async () => {
  const path = fresh(fencedInIssue2);
  const kept = await run(["close", path, "2", "--status", "已修", "--keep-body"]);
  expect(kept.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("### #2 侧栏宽度不可调（已关闭，正文保留）");
  const before = sha(path);
  const next = await run(["close", path, "3", "--status", "已修", "--dry-run"]);
  expect(next.stderr).not.toContain("hidden inside");
  expect(next.code).toBe(0);
  const keptToo = await run(["close", path, "3", "--status", "已修", "--keep-body", "--dry-run"]);
  expect(keptToo.code).toBe(0);
  const moved = await run(["body", path, "4", "--move-evidence", "现象", "--dry-run"]);
  expect(moved.stderr).not.toContain("masked");
  expect(moved.code).toBe(0);
  expect(sha(path)).toBe(before);
  expect(await w266(path)).toEqual([]);
});

test("a closed fence example under ## 怎么用 is not reported as W266", async () => {
  const path = fresh(canonical.replace("<!-- issuemd:guide:end -->\n", "<!-- issuemd:guide:end -->\n\n```markdown\n## 附录\n```\n"));
  expect(await w266(path)).toEqual([]);
  const closed = await run(["close", path, "2", "--status", "已修", "--dry-run"]);
  expect(closed.code).toBe(0);
});

test("an unclosed fence at the end of the last issue that swallows the real ## 附录 is refused and reported", async () => {
  const path = fresh(canonical.replace(issue4Criteria, `${issue4Criteria}\n\`\`\`text\nlog tail\n`));
  const before = sha(path);
  const lines = readFileSync(path, "utf8").split("\n");
  const appendixLine = lines.indexOf("## 附录") + 1;
  expect(appendixLine).toBeGreaterThan(0);
  for (const args of [["2", "--status", "已修"], ["2", "--status", "已修", "--keep-body"], ["1", "--note", "补记一条"]]) {
    const closed = await run(["close", path, ...args, "--dry-run"]);
    expect(closed.code).toBe(3);
    expect(closed.stderr).toContain(`## 附录 at L${appendixLine}`);
    expect(closed.stderr).toContain("hidden inside a fence/comment/HTML block");
    expect(closed.stderr).not.toContain("adding a note");
  }
  const moved = await run(["body", path, "3", "--move-evidence", "现象", "--dry-run"]);
  expect(moved.code).not.toBe(0);
  expect(moved.stderr).toContain(`L${appendixLine}`);
  expect(sha(path)).toBe(before);
  const warnings = await w266(path);
  expect(warnings).toHaveLength(1);
  expect(warnings[0].line).toBe(appendixLine);
  expect(warnings[0].message).toContain("hidden inside a fence/comment/HTML block");
});

test("a visible duplicate ## 附录 gets the W266 refusal from both note-writing close guards", async () => {
  const path = fresh(`${canonical.trimEnd()}\n\n## 附录\n\nSecond appendix.\n`);
  const before = sha(path);
  for (const args of [["2", "--status", "已修"], ["1", "--note", "补记一条"]]) {
    const closed = await run(["close", path, ...args, "--dry-run"]);
    expect(closed.code).not.toBe(0);
    expect(closed.stderr).toMatch(/W266.*L\d+.*L\d+/);
    expect(closed.stderr).not.toContain("adding a note");
  }
  expect(sha(path)).toBe(before);
});

test("with no visible ## 附录, a fenced ## 附录 still refuses: it may be the real heading wrapped in a closed block", async () => {
  const noAppendix = canonical.slice(0, canonical.indexOf("## 附录"));
  const path = fresh(noAppendix.replace(issue2Criteria, `${issue2Criteria}\n\`\`\`text\n## 附录\n\`\`\`\n`));
  const before = sha(path);
  const line = readFileSync(path, "utf8").split("\n").indexOf("## 附录") + 1;
  const closed = await run(["close", path, "3", "--status", "已修", "--note", "补记一条", "--dry-run"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toContain(`## 附录 at L${line} is hidden inside a fence/comment/HTML block and the ledger has no visible ## 附录`);
  expect(sha(path)).toBe(before);
  const warnings = await w266(path);
  expect(warnings.map(({ line: at }: { line: number }) => at)).toEqual([line]);
});
