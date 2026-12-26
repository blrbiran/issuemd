import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __commitWithArchiveForTest } from "../commit-seam.js";
import { parseArchive } from "../../src/archive-file.js";
import { canonical, tempDir, archiveWrites, printedToken } from "../kit.js";
import { ledgerArgument, renderLedgerArgument } from "../../src/cli-text.js";

// Round 37 C, Task 8 (spec §4.2, §6.1, §15.7): `section --to-archive`,
// `section --from-archive` and `read --archived`.

const root = tempDir("issuemd-round37-section-archive-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = (stderr: string) => printedToken(stderr);
const frames = (path: string) => parseArchive(Buffer.from(read(path))).frames;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

const PAYLOAD = [
  "第一段，提到 #3。",
  "",
  "### 2026-11-01",
  "",
  "- a",
  "",
  "#### 细节",
  "",
  "b",
];
/** canonical + a guide reference + `## 复核记录` (with H3/H4) before 附录. */
const withSection = (payload = PAYLOAD, title = "复核记录", text = canonical) =>
  text
    .replace("## 怎么用\n", `## 怎么用\n\n见 \`## ${title}\` 一节。\n`)
    .replace("## 附录\n", `## ${title}\n\n${payload.join("\n")}\n\n## 附录\n`);

async function section(path: string, title: string, ...args: string[]) {
  const preview = await run(["section", path, title, ...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  return run(["section", path, title, ...args, "--if-unchanged", snapshot(preview.stderr)]);
}
const checkCodes = async (path: string) => {
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  return [...json.diagnostics.errors, ...json.diagnostics.warnings].map((diagnostic: { code: string }) => diagnostic.code);
};

test.skipIf(!archiveWrites)("a later section move shares its label across an empty line", async () => {
  const f = fresh(withSection(["First payload"]));
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  writeFileSync(f.path, read(f.path).replace("\n## 附录\n", "\nSecond payload\n\n## 附录\n"));
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  expect(read(f.path).match(/^\*\*外移记录(?: \d+)?\*\*/gm)).toHaveLength(1);
  expect(await checkCodes(f.path)).not.toContain("W278");
  expect((await section(f.path, "复核记录", "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(withSection(["First payload", "", "Second payload"]));
});

test.skipIf(!archiveWrites)("compact rejects a change from an empty gap to a whitespace-only gap", async () => {
  const f = fresh(withSection(["First payload"]));
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const grown = read(f.path).replace("\n## 附录\n", "\nSecond payload\n\n## 附录\n");
  writeFileSync(f.path, grown);
  const args = ["compact", f.path, "--section", "复核记录"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const reviewed = JSON.parse(preview.stdout);
  expect(reviewed.diff).toContain("2 帧内容已外移");
  const gap = " \t";
  const changed = grown.replace("-->\n\nSecond payload", `-->\n${gap}\nSecond payload`);
  writeFileSync(f.path, changed);
  const archiveBefore = read(f.archive);
  expect((await run([...args, "--if-plan", reviewed.plan])).code).toBe(4);
  expect(read(f.path)).toBe(changed);
  expect(read(f.archive)).toBe(archiveBefore);
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  expect(read(f.path)).toContain("**外移记录 2**");
  expect((await section(f.path, "复核记录", "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(withSection(["First payload", gap, "Second payload"]));
});

test.skipIf(!archiveWrites)("H2 moves with its H3s, heading stays, no W203", async () => {
  const original = withSection();
  const f = fresh(original);
  const dry = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toMatch(/section "复核记录": move L\d+–L\d+ \(9 lines, [\d,]+ bytes\) as \*\*外移记录\*\*/);
  expect(dry.stderr).toContain("#3");
  expect(dry.stderr).toMatch(/guide references: L\d+/);
  // The archive part of the preview names the frame, not its payload.
  expect(dry.stdout).toContain("外移的小节「复核记录」");
  expect(read(f.path)).toBe(original);

  const applied = await section(f.path, "复核记录", "--to-archive");
  expect(applied.code).toBe(0);
  const key = `s-${sha(`## 复核记录\n${PAYLOAD.join("\n")}`).slice(0, 12)}`;
  const sha16 = sha(PAYLOAD.join("\n")).slice(0, 16);
  const bytes = Buffer.byteLength(PAYLOAD.join("\n")).toLocaleString("en-US");
  expect(read(f.path)).toContain(
    "## 复核记录\n\n" +
    `**外移记录**：本节 9 行（${bytes} 字节）已外移到归档文件（逐字保留；\`issuemd read FILE "复核记录" --archived\` 可读）\n` +
    `<!-- issuemd:archived kind=section key=${key} sha256=${sha16} -->\n\n## 附录\n`,
  );
  const [frame] = frames(f.archive);
  expect(frame).toMatchObject({ kind: "section", key, payload: PAYLOAD });
  const codes = await checkCodes(f.path);
  for (const code of ["W203", "W278", "W279"]) expect(codes).not.toContain(code);

  // read --archived prints the frame; plain read prints the ledger text.
  expect((await run(["read", f.path, "复核记录", "--archived"])).stdout.trimEnd()).toBe(PAYLOAD.join("\n"));
  expect((await run(["read", f.path, "复核记录"])).stdout).toContain("**外移记录**");

  // find: a section-frame hit names the title and carries no table.
  const hits = JSON.parse((await run(["find", f.path, "细节", "--json"])).stdout).matches;
  const hit = hits.find((match: { kind?: string }) => match.kind === "section");
  expect(hit).toMatchObject({ id: null, section: "复核记录" });
  expect(hit).not.toHaveProperty("table");

  const back = await section(f.path, "复核记录", "--from-archive");
  expect(back.code).toBe(0);
  expect(read(f.path)).toBe(original);
});

test.skipIf(!archiveWrites)("appendix H3 moves", async () => {
  const f = fresh(canonical);
  const title = "### 2026-11-20 复核记录";
  const moved = await section(f.path, title, "--to-archive");
  expect(moved.code).toBe(0);
  const text = read(f.path);
  expect(text).toContain(`### 2026-11-20 复核记录\n\n**外移记录**：本节 3 行`);
  expect(text).toContain(`\`issuemd read FILE "### 2026-11-20 复核记录" --archived\``);
  expect(text).not.toContain("128/128");
  expect(frames(f.archive)[0]).toMatchObject({ kind: "section" });
  const codes = await checkCodes(f.path);
  for (const code of ["W278", "W279"]) expect(codes).not.toContain(code);
  expect((await run(["read", f.path, title, "--archived"])).stdout).toContain("128/128");
  expect((await section(f.path, title, "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(canonical);
});

test.skipIf(!archiveWrites)("second move takes only content after the last pointer block", async () => {
  const f = fresh(withSection());
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const afterFirst = read(f.path);
  const firstMarker = /<!-- issuemd:archived kind=section key=(s-[0-9a-f]{12}) [^\n]*-->\n/.exec(afterFirst)!;
  const grown = afterFirst.replace(firstMarker[0], `${firstMarker[0]}\n新的一段\n\n- 新的一行\n`);
  writeFileSync(f.path, grown);

  const dry = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect(dry.stderr).toMatch(/\(3 lines, [\d,]+ bytes\) as \*\*外移记录\*\*/);
  expect(dry.stderr).toContain("extend the existing pointer block");
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const text = read(f.path);
  expect(text).toContain(`${firstMarker[0]}<!-- issuemd:archived kind=section `);
  expect(text).not.toContain("**外移记录 2**");
  expect(text).not.toContain("新的一段");
  // The key is the first move's: one section, one key.
  expect(text.match(new RegExp(`key=${firstMarker[1]}`, "g"))).toHaveLength(2);
  expect(frames(f.archive)).toHaveLength(2);
  const codes = await checkCodes(f.path);
  for (const code of ["W278", "W279"]) expect(codes).not.toContain(code);

  // read --archived joins the frames in marker order.
  const archived = await run(["read", f.path, "复核记录", "--archived"]);
  expect(archived.code).toBe(0);
  expect(archived.stdout.trimEnd()).toBe(`${PAYLOAD.join("\n")}\n\n新的一段\n\n- 新的一行`);

  expect((await section(f.path, "复核记录", "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(withSection([...PAYLOAD, "", "新的一段", "", "- 新的一行"]));
});

test.skipIf(!archiveWrites)("--from-archive after two moves restores the original byte for byte", async () => {
  const original = withSection();
  const f = fresh(original);
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const moved = read(f.path);
  const marker = /<!-- issuemd:archived kind=section [^\n]*-->\n/.exec(moved)![0];
  const grown = moved.replace(marker, `${marker}\n新的一段\n`);
  writeFileSync(f.path, grown);
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  expect((await section(f.path, "复核记录", "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(withSection([...PAYLOAD, "", "新的一段"]));
});

test.skipIf(!archiveWrites)("pointer-only section is (no changes)", async () => {
  const f = fresh(withSection());
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const before = read(f.path);
  const dry = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stdout).toBe("(no changes)\n");
  const again = await run(["section", f.path, "复核记录", "--to-archive", "--if-unchanged", snapshot(dry.stderr)]);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  expect(read(f.path)).toBe(before);
  expect(frames(f.archive)).toHaveLength(1);
  // An empty section has nothing to move either; --from-archive with no pointer is a no-op.
  const empty = fresh(canonical.replace("## 附录\n", "## 空节\n\n## 附录\n"));
  expect((await run(["section", empty.path, "空节", "--to-archive", "--dry-run"])).stdout).toBe("(no changes)\n");
  expect((await run(["section", empty.path, "空节", "--from-archive", "--dry-run"])).stdout).toBe("(no changes)\n");
});

test.skipIf(!archiveWrites)("duplicate titles: --occurrence 2 moves the second", async () => {
  const twice = withSection(["甲"]).replace("## 附录\n", "## 复核记录\n\n乙\n\n## 附录\n");
  const f = fresh(twice);
  const ambiguous = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect(ambiguous.code).toBe(2);
  expect(ambiguous.stderr).toContain("--occurrence N");
  expect((await section(f.path, "复核记录", "--to-archive", "--occurrence", "2")).code).toBe(0);
  let text = read(f.path);
  expect(text).toContain("## 复核记录\n\n甲\n");
  expect(text).not.toContain("乙");
  expect((await section(f.path, "复核记录", "--to-archive", "--occurrence", "1")).code).toBe(0);
  text = read(f.path);
  const keys = [...text.matchAll(/kind=section key=(s-[0-9a-f]{12})/g)].map((match) => match[1]);
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);
  expect((await run(["read", f.path, "复核记录", "--archived", "--occurrence", "2"])).stdout.trimEnd()).toBe("乙");
  expect((await section(f.path, "复核记录", "--from-archive", "--occurrence", "2")).code).toBe(0);
  expect(read(f.path)).toContain("## 复核记录\n\n乙\n");
  expect(read(f.path)).not.toContain("甲");
  expect((await section(f.path, "复核记录", "--from-archive", "--occurrence", "1")).code).toBe(0);
  expect(read(f.path)).toBe(twice);
});

test("--drop refusals carry over: core sections, ### Issue, unclosed fence, managed frames", async () => {
  const f = fresh(withSection());
  for (const title of ["索引", "附录", "正文"]) {
    const refused = await run(["section", f.path, title, "--to-archive", "--dry-run"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("is a ledger section");
  }
  const issue = fresh(withSection(["### Issue 9: 藏在这里", "", "x"]));
  expect((await run(["section", issue.path, "复核记录", "--to-archive", "--dry-run"])).code).toBe(2);
  const fence = fresh(canonical.replace("## 附录\n", "## 复核记录\n\n```\n## 附录\n"));
  expect((await run(["section", fence.path, "复核记录", "--to-archive", "--dry-run"])).code).toBe(3);
  const managed = fresh(withSection(["x", "<!-- issuemd:archived kind=evidence key=2 sha256=0123456789abcdef -->"]));
  const refused = await run(["section", managed.path, "复核记录", "--to-archive", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(read(f.path)).toBe(withSection());
});

test.skipIf(!archiveWrites)("a section marker under the wrong heading is W278", async () => {
  const f = fresh(withSection(PAYLOAD, "复核记录", canonical.replace("## 附录\n", "## 其他\n\n别的内容\n\n## 附录\n")));
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const text = read(f.path);
  const block = /\*\*外移记录\*\*[^\n]*\n<!-- issuemd:archived kind=section [^\n]*-->\n/.exec(text)![0];
  // Moved by hand under another custom section: the frame says 「复核记录」.
  const misplaced = text.replace(block, "").replace("别的内容\n", `别的内容\n\n${block}`);
  writeFileSync(f.path, misplaced);
  const json = JSON.parse((await run(["check", f.path, "--json"])).stdout);
  const w278 = json.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W278");
  expect(w278.length).toBeGreaterThan(0);
  expect(w278[0].message).toContain("复核记录");
  // Under ## 正文 (inside an issue body) it is misplaced without reading frames.
  const inBody = text.replace(block, "").replace("**验收判据**：重启后保持上次宽度。\n", `**验收判据**：重启后保持上次宽度。\n\n${block}`);
  writeFileSync(f.path, inBody);
  const codes = await checkCodes(f.path);
  expect(codes).toContain("W278");
});

test.skipIf(!archiveWrites)("a write that drops a section marker names section --from-archive with the title", async () => {
  const f = fresh(withSection());
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  const { result } = await __commitWithArchiveForTest(f.path, (_ledger, lines) => ({
    candidate: lines.filter((line) => !line.startsWith("<!-- issuemd:archived kind=section") && !line.startsWith("**外移记录**")),
    frames: [],
  }), true);
  expect(result.code).toBe(2);
  // The commit layer leaves the ledger placeholder; run() renders it with the caller's argument.
  expect(renderLedgerArgument(result.stderr, f.path, false)).toContain(`issuemd section ${ledgerArgument(f.path)} "复核记录" --from-archive`);
});

test.skipIf(!archiveWrites)("ids cited only in the moved section stay reserved", async () => {
  const f = fresh(withSection(["后续见 #42。"]));
  const moved = await section(f.path, "复核记录", "--to-archive");
  expect(moved.code).toBe(0);
  const created = await run(["new", f.path, "--title", "新问题", "--json"]);
  expect(JSON.parse(created.stdout).id).not.toBe("42");
});

test.skipIf(!archiveWrites)("--to-archive needs a gate and is exclusive with --drop / --from-archive", async () => {
  const f = fresh(withSection());
  expect((await run(["section", f.path, "复核记录", "--to-archive"])).code).toBe(2);
  expect((await run(["section", f.path, "复核记录", "--to-archive", "--drop", "--dry-run"])).code).toBe(2);
  expect((await run(["section", f.path, "复核记录", "--to-archive", "--from-archive", "--dry-run"])).code).toBe(2);
  const json = JSON.parse((await run(["section", f.path, "复核记录", "--to-archive", "--dry-run", "--json"])).stdout);
  expect(json.section).toMatchObject({ title: "复核记录", lines: 9, k: 1, refs: { issues: ["3"] } });
});

// ---- Task 8 review fixes ----

const FENCED = ["复跑命令：", "", "```sh", "# comment in fence", "npm test", "```", "", "结果 12/12"];

test.skipIf(!archiveWrites)("a closed fence holding '# x' moves and round-trips (H2), and --drop accepts it", async () => {
  const original = withSection(FENCED);
  const f = fresh(original);
  const moved = await section(f.path, "复核记录", "--to-archive");
  expect(moved.code).toBe(0);
  expect(read(f.path)).not.toContain("# comment in fence");
  expect((await section(f.path, "复核记录", "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(original);
  expect((await section(f.path, "复核记录", "--drop")).code).toBe(0);
  expect(read(f.path)).not.toContain("# comment in fence");
});

test("an unclosed fence still refuses (H2)", async () => {
  const f = fresh(withSection(["```sh", "# comment in fence", "npm test"]));
  for (const mode of ["--to-archive", "--drop"]) {
    const refused = await run(["section", f.path, "复核记录", mode, "--dry-run"]);
    expect(refused.code).toBe(3);
    expect(refused.stderr).toContain("unclosed");
  }
});

test.skipIf(!archiveWrites)("a closed fence holding '## x' in a 附录 H3 moves and drops; an unclosed one refuses", async () => {
  const title = "### 2026-11-21 复核";
  const original = canonical.trimEnd() + `\n\n${title}\n\n\`\`\`\n## 不是标题\n\`\`\`\n\n尾巴\n`;
  const f = fresh(original);
  expect((await section(f.path, title, "--to-archive")).code).toBe(0);
  expect(read(f.path)).not.toContain("## 不是标题");
  expect((await section(f.path, title, "--from-archive")).code).toBe(0);
  expect(read(f.path)).toBe(original);
  expect((await section(f.path, title, "--drop")).code).toBe(0);
  expect(read(f.path)).not.toContain("不是标题");

  const open = fresh(canonical.trimEnd() + `\n\n${title}\n\n\`\`\`\n## 不是标题\n尾巴\n`);
  for (const mode of ["--to-archive", "--drop"]) {
    expect((await run(["section", open.path, title, mode, "--dry-run"])).code).toBe(3);
  }
});

test.skipIf(!archiveWrites)("read --archived names a missing archive file", async () => {
  const f = fresh(withSection());
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  rmSync(f.archive);
  const result = await run(["read", f.path, "复核记录", "--archived"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("x.archive.md");
  expect(result.stderr).toContain("not beside the ledger");
});

// The manifest path rewrites issue bodies only, so the section marker it can lose sits under ## 正文:
// the hint must not name that ledger section as if it were the moved one.
test.skipIf(!archiveWrites)("a manifest write that drops a misplaced section marker does not name ## 正文", async () => {
  const f = fresh(withSection());
  expect((await section(f.path, "复核记录", "--to-archive")).code).toBe(0);
  // Put a section's pointer block inside #2's body by hand, then rewrite #2 from a manifest without it.
  const text = read(f.path);
  const block = /\*\*外移记录\*\*[^\n]*\n<!-- issuemd:archived kind=section [^\n]*-->\n/.exec(text)![0];
  writeFileSync(f.path, text.replace("**验收判据**：重启后保持上次宽度。\n", `**验收判据**：重启后保持上次宽度。\n\n${block}`).replace(`\n${block}\n## 附录`, "\n## 附录").replace(`## 复核记录\n\n${block}`, "## 复核记录\n\n"));
  const body = join(f.dir, "b.md");
  writeFileSync(body, "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n");
  const manifest = join(f.dir, "m.json");
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "2", file: body }] }));
  const result = await run(["body", f.path, "--from-manifest", manifest, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain('"正文"');
  expect(result.stderr).toContain('"TITLE" --from-archive');
});

test.skipIf(!archiveWrites)("a 附录 H3 ending with its own section marker: moving again is (no changes), --drop refuses", async () => {
  const f = fresh(canonical);
  const title = "### 2026-11-20 复核记录";
  expect((await section(f.path, title, "--to-archive")).code).toBe(0);
  expect(read(f.path).trimEnd().endsWith("-->")).toBe(true);
  const again = await run(["section", f.path, title, "--to-archive", "--dry-run"]);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  const before = read(f.path);
  const dropped = await run(["section", f.path, title, "--drop", "--dry-run"]);
  expect(dropped.code).toBe(3);
  expect(dropped.stderr).toContain("--from-archive");
  expect(read(f.path)).toBe(before);
});
