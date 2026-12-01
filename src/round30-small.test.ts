import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-round30-small-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(content = template): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, `${content}\n`);
  return path;
}

// W250 used to claim prune only accepted verified v2/v3 archives, which
// contradicted the safe-legacy gate shipped in round 29 (dogfood #158).
test("W250 and close --keep-body point at prune without the v2/v3-only claim", async () => {
  const path = ledger();
  const body = join(dir, "body.txt");
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n\n1. A\n");
  expect((await run(["new", path, "--title", "w250", "--body-file", body])).code).toBe(0);
  const closed = await run(["close", path, "1", "--status", "已修", "--criteria", "ok", "--keep-body"]);
  expect(closed.code).toBe(0);
  expect(closed.stderr).not.toContain("verified v2/v3");
  const checked = (await run(["check", path])).stdout;
  expect(checked).toContain("W250");
  expect(checked).not.toContain("verified v2/v3");
});

test("--strict help lists every advisory code", async () => {
  const help = (await run(["--help"])).stdout;
  for (const code of ["W201", "W202", "W250", "W264", "W271", "W272"]) expect(help).toContain(code);
});

test("sync --guide reports unresolved outside references even when nothing changes", async () => {
  const path = ledger(template.replace("## 怎么用\n", "## 怎么用\n\n见 `## 已移除` 一节。\n"));
  const before = readFileSync(path);
  const inode = statSync(path).ino;
  const preview = await run(["sync", path, "--guide", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("W203");
  expect(preview.stderr).toContain("已移除");
  const result = await run(["sync", path, "--guide"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("(no changes)");
  expect(result.stderr).toContain("W203");
  expect(result.stderr).toContain("by hand");
  expect(statSync(path).ino).toBe(inode);
  expect(readFileSync(path)).toEqual(before);
  // W203 became advisory (#160, round 34): a deleted section is a legal edit
  // and only a hand edit of the prose fixes it, so it warns without failing.
  expect((await run(["check", path, "--strict"])).code).toBe(0);
  expect((await run(["sync", ledger(), "--guide"])).stderr).not.toContain("W203");
});

test("sync --guide reports final candidate warnings with shifted line numbers", async () => {
  const input = template.replace("| 关闭 | `issuemd close FILE ID --criteria-from-body --keep-body` |\n", "")
    .replace("| 校验 | `issuemd check FILE` |", "| 复核 | 见 `## 块内缺失` |")
    .replace("<!-- issuemd:guide:end -->", "<!-- issuemd:guide:end -->\n\n参见 `## 缺一` 与 `## 缺二`。");
  const path = ledger(input);
  const before = readFileSync(path);
  const preview = await run(["sync", path, "--guide", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("candidate");
  expect(preview.stderr).not.toContain("块内缺失");
  expect(preview.stderr).toContain("缺一");
  expect(preview.stderr).toContain("缺二");
  expect(readFileSync(path)).toEqual(before);
  const applied = await run(["sync", path, "--guide"]);
  expect(applied.code).toBe(0);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  const warnings = checked.warnings.filter((w: {code: string}) => w.code === "W203");
  expect(warnings).toHaveLength(2);
  for (const warning of warnings) {
    expect(preview.stderr).toContain(`L${warning.line}`);
    expect(applied.stderr).toContain(`L${warning.line}`);
    expect(applied.stderr).toContain(warning.message);
  }
});

test("sync --guide detects a reference newly orphaned by its own rewrite", async () => {
  const input = template.replace("<!-- issuemd:guide:end -->", "### 临时说明\n<!-- issuemd:guide:end -->\n\n见 `### 临时说明`。");
  const path = ledger(input);
  expect((await run(["check", path])).stdout).not.toContain("W203");
  const preview = await run(["sync", path, "--guide", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("W203");
  expect(preview.stderr).toContain("临时说明");
});

test("sync --guide does not report success hints if its write is locked", async () => {
  const input = template.replace("| 校验 | `issuemd check FILE` |", "| 复核 | 见 `## 块内缺失` |")
    .replace("<!-- issuemd:guide:end -->", "<!-- issuemd:guide:end -->\n\n见 `## 块外缺失`。");
  const path = ledger(input);
  const before = readFileSync(path);
  writeFileSync(join(dir, `.${basename(path)}.issuemd-lock`), `${process.pid}\n`);
  const result = await run(["sync", path, "--guide"]);
  expect(result.code).toBe(4);
  expect(result.stderr).not.toContain("W203 references need manual review");
  expect(readFileSync(path)).toEqual(before);
}, 10_000);

test("W203 names a hand edit outside the controlled block and sync --guide inside it", async () => {
  const outside = ledger(template.replace("## 怎么用\n", "## 怎么用\n\n约定：见 `## 复核记录` 一节。\n"));
  const out = (await run(["check", outside])).stdout;
  expect(out).toContain("W203");
  expect(out).toContain("outside the controlled guide block");
  expect(out).toContain("by hand");
  expect(out).not.toContain("run 'issuemd sync");

  const inside = ledger(template.replace("| 校验 | `issuemd check FILE` |", "| 复核 | 见 `## 复核记录` |"));
  const within = (await run(["check", inside])).stdout;
  expect(within).toContain("W203");
  expect(within).toContain("inside the controlled guide block");
  expect(within).toContain("--guide");
  expect(within).not.toContain("by hand");
});
