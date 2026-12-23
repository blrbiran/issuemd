import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-round20-");

function fixture(name: string, text = canonical): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

async function closeWithArchive(name: string): Promise<{ file: string; source: string; archive: string }> {
  const file = fixture(name);
  expect((await run(["close", file, "2", "--keep-body"])).code).toBe(0);
  const source = readFileSync(file, "utf8");
  const archive = source.match(/^### #2 .*（已关闭，正文保留）[\s\S]*?^<!-- issuemd:kept-body:end -->$/m)?.[0];
  expect(archive).toBeDefined();
  return { file, source, archive: archive! };
}

for (const [label, malformed] of [
  ["NBSP after heading marker", "heading"],
  ["NBSP before closing hashes", "closing"],
] as const) {
  test(`archive commands ignore non-ATX Unicode spacing: ${label}`, async () => {
    const { file, source } = await closeWithArchive(`unicode-space-${label}.md`);
    const literal = malformed === "heading"
      ? "### #2 侧栏宽度不可调（已关闭，正文保留）\nnot an archive heading"
      : "### #2 侧栏宽度不可调（已关闭，正文保留） ##\nnot an archive heading";
    writeFileSync(file, `${source.trimEnd()}\n\n${literal}\n`);

    const checked = await run(["check", file, "--json"]);
    expect(checked.code).toBe(0);
    expect(JSON.parse(checked.stdout).diagnostics.warnings.filter(({ code }: { code: string }) => code === "W250")).toHaveLength(1);
    const renamed = await run(["rename", file, "2", "新标题"]);
    expect(renamed.code).toBe(0);
    expect(renamed.stderr.match(/updated #2 archive title:/g)).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toContain(literal);

    const reopened = await run(["reopen", file, "2"]);
    expect(reopened.code).toBe(0);
    const restored = readFileSync(file, "utf8");
    expect(restored).toContain("**根因**：宽度写死在 CSS 变量。");
    expect(restored).toContain(literal);
  });
}

for (const [label, noteLike] of [
  ["tab after quote marker", ">" + String.fromCharCode(9) + "关闭时以 --keep-body 保留了原正文；状态见「已关闭」表。"],
  ["exact generated note", "> 关闭时以 --keep-body 保留了原正文；状态见「已关闭」表。"],
] as const) {
  test(`close/reopen preserves a body quote matching the old note shape: ${label}`, async () => {
    const heading = "### Issue 2: 侧栏宽度不可调";
    const source = canonical.replace(`${heading}\n\n**现象**`, `${heading}\n\n${noteLike}\n**现象**`);
    const file = fixture(`archive-note-body-${label}.md`, source);
    expect((await run(["close", file, "2", "--keep-body"])).code).toBe(0);
    expect((await run(["reopen", file, "2"])).code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(source);
  });
}

