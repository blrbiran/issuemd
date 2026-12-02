import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 38 batch 1: #214 criterion 2 (a bare title naming an H2 and an 附录
// H3), #228 edge (body writes next to an unclosed fence), and round 37's
// parked "same-content second move" for sections.

const root = mkdtempSync(join(tmpdir(), "issuemd-round38-batch1-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
const checkCodes = async (path: string, ...args: string[]) => {
  const json = JSON.parse((await run(["check", path, "--json", ...args])).stdout);
  return [...json.errors, ...json.warnings].map((diagnostic: { code: string }) => diagnostic.code);
};

// ---- #214 criterion 2 ----

/** `## 同名节` in the custom area and `### 同名节` under `## 附录`. */
const twins = canonical
  .replace("## 附录\n", "## 同名节\n\n自定义内容\n\n### 子节\n\n子内容\n\n## 附录\n")
  .replace("### 2026-11-20 复核记录\n", "### 同名节\n\n历史快照\n\n### 2026-11-20 复核记录\n");

for (const mode of ["--drop", "--to-archive", "--from-archive"]) {
  test(`#214 bare title matching an H2 and an 附录 H3 is ambiguous (${mode})`, async () => {
    const f = fresh(twins);
    const lines = twins.split("\n");
    const h2 = lines.indexOf("## 同名节") + 1;
    const h3 = lines.indexOf("### 同名节") + 1;
    const result = await run(["section", f.path, "同名节", mode, "--dry-run"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`L${h2} (## 同名节)`);
    expect(result.stderr).toContain(`L${h3} (### 同名节)`);
    expect(result.stderr).toContain(`"## 同名节"`);
    expect(result.stderr).toContain(`"### 同名节"`);
    expect(result.stderr).toContain("nothing written");
    expect(result.stderr).not.toContain("W203");
    expect(read(f.path)).toBe(twins);
  });
}

test("#214 spelled levels still pick each twin; no false W203 note", async () => {
  const f = fresh(twins);
  const h2 = await run(["section", f.path, "## 同名节", "--drop", "--dry-run"]);
  expect(h2.code).toBe(0);
  expect(h2.stderr).not.toContain("W203");
  expect(h2.stderr).not.toContain("refer to");
  const h3 = await run(["section", f.path, "### 同名节", "--drop", "--dry-run"]);
  expect(h3.code).toBe(0);
  expect(h3.stderr).not.toContain("W203");
});

test("#214 the W203 note names only real guide references", async () => {
  const text = twins.replace("## 怎么用\n", "## 怎么用\n\n见 `## 同名节` 一节。\n");
  const f = fresh(text);
  const guideLine = text.split("\n").indexOf("见 `## 同名节` 一节。") + 1;
  const dry = await run(["section", f.path, "## 同名节", "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain(`note: L${guideLine} refer`);
  expect(dry.stderr).toContain("W203");
  const h3Line = text.split("\n").indexOf("### 同名节") + 1;
  expect(dry.stderr).not.toContain(`L${h3Line}`);
  const applied = await run(["section", f.path, "## 同名节", "--drop", "--if-unchanged", snapshot(dry.stderr)]);
  expect(applied.code).toBe(0);
  expect(await checkCodes(f.path)).toContain("W203");
});

// ---- #228 edge: body writes next to a hand-written unclosed fence ----

const templateText = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
async function twoIssues(): Promise<string> {
  const f = fresh(templateText);
  for (const [title, body] of [["t1", "**现象**：a\n"], ["t2", "**现象**：b\n"]] as const) {
    const bodyFile = join(f.dir, `${title}.md`);
    writeFileSync(bodyFile, body);
    expect((await run(["new", f.path, "--title", title, "--body-file", bodyFile])).code).toBe(0);
  }
  return f.path;
}
const addition = (path: string, text = "**补充**：x\n") => {
  const file = `${path}.${++seq}.add.md`;
  writeFileSync(file, text);
  return file;
};

for (const [name, args] of [
  ["append", ["--append"]],
  ["replace", []],
] as const) {
  test(`#228 body ${name} refuses when the issue's own body has an unclosed fence`, async () => {
    const path = await twoIssues();
    writeFileSync(path, read(path).replace("**现象**：b\n", "**现象**：b\n\n```\n未闭合\n"));
    const before = read(path);
    const fenceLine = before.split("\n").indexOf("```") + 1;
    for (const id of ["2"]) {
      const result = await run(["body", path, id, ...args, "--body-file", addition(path, "**现象**：b2\n")]);
      expect(result.code).toBe(3);
      expect(result.stderr).toContain(`L${fenceLine}`);
      expect(result.stderr).toContain("unclosed");
      expect(result.stderr).toContain("nothing written");
      expect(read(path)).toBe(before);
    }
  });
}

test("#228 an unclosed fence in an earlier body blocks a write it would swallow (create path)", async () => {
  const path = await twoIssues();
  writeFileSync(path, read(path).replace("**现象**：a\n", "**现象**：a\n\n```\n未闭合\n"));
  const before = read(path);
  const fenceLine = before.split("\n").indexOf("```") + 1;
  // #2's heading is hidden by #1's fence: without the guard this created a
  // second `### Issue 2:` heading each time.
  const result = await run(["body", path, "2", "--append", "--body-file", addition(path)]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`L${fenceLine}`);
  expect(read(path)).toBe(before);
  const own = await run(["body", path, "1", "--append", "--body-file", addition(path)]);
  expect(own.code).toBe(3);
  expect(read(path)).toBe(before);
});

test("#228 an unclosed fence in 附录 after 正文 does not block body writes", async () => {
  const path = await twoIssues();
  const text = read(path);
  // 附录 after 正文 (the template order): the bodies are not affected.
  writeFileSync(path, `${text.trimEnd()}\n\n\`\`\`\n未闭合\n`);
  const after = await run(["body", path, "1", "--append", "--body-file", addition(path)]);
  expect(after.code).toBe(0);
  expect(read(path)).toContain("**现象**：a\n\n**补充**：x\n\n### Issue 2");
});

test("#228 a closed fence quoting `### Issue 900:` still appends normally", async () => {
  const path = await twoIssues();
  const result = await run(["body", path, "1", "--append", "--body-file", addition(path, "**示例**：\n\n```md\n### Issue 900: 示例\n```\n")]);
  expect(result.code).toBe(0);
  // The appended label carries its round stamp (round 38 Task 4).
  expect(read(path)).toMatch(/\*\*现象\*\*：a\n\n\*\*示例\*\*： <!-- issuemd:seq 1 \d{4}-\d{2}-\d{2} -->\n\n```md\n### Issue 900: 示例\n```\n\n### Issue 2/u);
  expect(await checkCodes(path)).not.toContain("W270");
});

test("#228 body --from-manifest refuses a body an unclosed fence runs on from", async () => {
  const path = await twoIssues();
  writeFileSync(path, read(path).replace("**现象**：b\n", "**现象**：b\n\n```\n未闭合\n"));
  const before = read(path);
  const bodyFile = `${path}.m.md`;
  writeFileSync(bodyFile, "**现象**：b2\n");
  const manifest = `${path}.m.json`;
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ id: "2", file: bodyFile }] }));
  const result = await run(["body", path, "--from-manifest", manifest, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("unclosed code fence");
  expect(read(path)).toBe(before);
});

// ---- round 37 parked: same-content second section move ----

test("section --to-archive skips text identical to a run it already moved", async () => {
  const payload = ["第一段。", "", "- a"];
  const original = canonical.replace("## 附录\n", `## 复核记录\n\n${payload.join("\n")}\n\n## 附录\n`);
  const f = fresh(original);
  const preview = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect((await run(["section", f.path, "复核记录", "--to-archive", "--if-unchanged", snapshot(preview.stderr)])).code).toBe(0);
  const moved = read(f.path);
  const marker = /<!-- issuemd:archived kind=section [^\n]*-->\n/.exec(moved)![0];
  const markerLine = moved.split("\n").indexOf(marker.trimEnd()) + 1;
  // Someone pastes the moved text back under the pointer.
  const pasted = moved.replace(marker, `${marker}\n${payload.join("\n")}\n`);
  writeFileSync(f.path, pasted);
  const archiveBefore = read(f.archive);

  const again = await run(["section", f.path, "复核记录", "--to-archive", "--dry-run"]);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  expect(again.stderr).toContain(`identical to the run already moved at L${markerLine}`);
  expect(read(f.path)).toBe(pasted);
  expect(read(f.archive)).toBe(archiveBefore);
  expect((await run(["check", f.path, "--strict"])).code).toBe(0);

  // compact takes the same path: nothing planned for that section.
  const compact = await run(["compact", f.path, "--section", "复核记录", "--dry-run"]);
  expect(compact.code).toBe(0);
  expect(compact.stderr + compact.stdout).toContain("identical to the run already moved");
  expect(read(f.path)).toBe(pasted);
});
