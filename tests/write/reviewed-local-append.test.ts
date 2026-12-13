import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { reviewedLedgerToken } from "../../src/cli-token.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, pinnedDate, tempDir } from "../kit.js";

pinnedDate("2026-12-01");
const root = tempDir("issuemd-local-append-");
const sha16 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const checked = (id: string) => `**复核记录（2026-12-01）**：证据 ${id}。`;
const stamp = " <!-- issuemd:seq 1 2026-12-01 -->";
const insert = (source: string, id: string) => source.replace(`\n\n### Issue ${Number(id) + 1}:`, `\n\n${checked(id)}${stamp}\n\n### Issue ${Number(id) + 1}:`);
const editOther = (source: string) => source.replace("**根因**：写入前对行数组做了去空。", "**根因**：另一项增加细节。\n更多细节。");

function fixture(source = canonical) {
  const dir = mkdtempSync(join(root, "case-"));
  const file = join(dir, "ledger.md");
  writeFileSync(file, source);
  return { file, source, args(id: string, input = checked(id)) {
    const path = join(dir, `${id}.review.md`);
    writeFileSync(path, `${input}\n`);
    return ["body", file, id, "--append", "--body-file", path];
  } };
}

async function cli(args: string[]) {
  const result = await run([...args, "--json"]);
  return { ...result, view: JSON.parse(result.stdout) };
}
async function preview(args: string[]) {
  const result = await cli([...args, "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
  return result.view.ifUnchanged as string;
}
const apply = (args: string[], token: string) => cli([...args, "--if-unchanged", token]);

for (const order of [["2", "3"], ["3", "2"]] as const) {
  test(`both reviewed appends apply in order ${order.join(", ")}`, async () => {
    const f = fixture();
    const [a, b] = order.map((id) => f.args(id)) as [string[], string[]];
    const ta = await preview(a);
    const tb = await preview(b);
    expect((await apply(a, ta)).code).toBe(0);
    const current = readFileSync(f.file, "utf8");
    expect(current).toBe(insert(f.source, order[0]));
    const second = await apply(b, tb);
    expect(second.code, second.stderr).toBe(0);
    expect(second.view.snapshotBefore).toBe(sha16(current));
    expect(readFileSync(f.file, "utf8")).toBe(insert(current, order[1]));
    expect((await run(["check", f.file, "--strict"])).code).toBe(0);
  });
}

test("an exact r1 token remains exact for an eligible tail append", async () => {
  const f = fixture();
  const args = f.args("2");
  const token = await preview(args);
  expect(token).toContain("-r2-");
  const exact = reviewedLedgerToken(token.slice(0, 65), "2026-12-01", insert(f.source, "2"));
  const other = editOther(f.source);
  writeFileSync(f.file, other);
  const refused = await apply(args, exact);
  expect(refused.code).toBe(4);
  expect(refused.view.reason).toBe("ledger-changed");
  expect(readFileSync(f.file, "utf8")).toBe(other);
  writeFileSync(f.file, f.source);
  expect((await apply(args, exact)).code).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(insert(f.source, "2"));
});

test("same-target edits and replays require a new preview", async () => {
  const f = fixture();
  const args = f.args("2");
  const token = await preview(args);
  expect((await apply(args, token)).code).toBe(0);
  const after = readFileSync(f.file, "utf8");
  const replayed = await apply(args, token);
  expect(replayed.code).toBe(4);
  expect(replayed.view.reason).toBe("plan-changed");
  expect(readFileSync(f.file, "utf8")).toBe(after);
  const restored = editOther(f.source);
  writeFileSync(f.file, restored);
  expect((await apply(args, token)).code).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(insert(restored, "2"));
});

for (const [name, update] of [
  ["same-issue row", (s: string) => s.replace("| 2 | 未决 | P1 |", "| 2 | 未决 | P2 |")],
  ["same-issue body", (s: string) => s.replace("无法拖拽。", "别人的修改。")],
  ["overlapping closed owner", (s: string) => s.replace("| 6 | 并入", "| 2–6 | 并入")],
  ["missing target", (s: string) => s.replace(/^\| 2 \|.*\n/m, "").replace(/^### Issue 2:[\s\S]*?(?=^### Issue 3:)/m, "")],
] as const) {
  test(`the local preview refuses a changed ${name}`, async () => {
    const f = fixture();
    const args = f.args("2");
    const token = await preview(args);
    const current = update(f.source);
    expect(current).not.toBe(f.source);
    writeFileSync(f.file, current);
    const result = await apply(args, token);
    expect(result.code).toBe(4);
    expect(result.view.reason).toBe("plan-changed");
    expect(readFileSync(f.file, "utf8")).toBe(current);
  });
}

test("an existing title mismatch cannot receive a local token", async () => {
  const f = fixture(canonical.replace("### Issue 2: 侧栏宽度不可调", "### Issue 2: 另一条标题"));
  const token = await preview(f.args("2"));
  expect(token).toContain("-r1-");
});

test("a displaced append keeps BOM, CRLF and no final newline", async () => {
  const encode = (s: string) => "﻿" + s.trimEnd().replaceAll("\n", "\r\n");
  const f = fixture(encode(canonical));
  const args = f.args("3");
  const token = await preview(args);
  const external = canonical.replace("无法拖拽。", "无法拖拽。\n还有一行。");
  writeFileSync(f.file, encode(external));
  const result = await apply(args, token);
  expect(result.code, result.stderr).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(encode(insert(external, "3")));
});

test("a local append cannot absorb the next heading into a Markdown list", async () => {
  const f = fixture();
  const args = f.args("2", `${checked("2")}\n\n- 证据`);
  const token = await preview(args);
  expect(token).toContain("-r2-");
  const changed = f.source.replace("\n### Issue 3:", "\n  ### Issue 3:");
  writeFileSync(f.file, changed);
  const result = await apply(args, token);
  expect(result.code).toBe(4);
  expect(result.view.reason).toBe("plan-changed");
  expect(readFileSync(f.file, "utf8")).toBe(changed);
  expect(await preview(args)).toContain("-r1-");
});

test("a local append at physical EOF introduces no final newline", async () => {
  const f = fixture(canonical.split("\n## 附录")[0]!.trimEnd());
  const args = f.args("4");
  const token = await preview(args);
  const external = editOther(f.source);
  writeFileSync(f.file, external);
  expect((await apply(args, token)).code).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(`${external}\n\n${checked("4")}${stamp}`);
});

for (const multiline of [
  "[手册][ref]", "[ref]: https://example.test", "| # | 摘要 |\n|---|---|\n| 98 | 外部引用 |", "<div>示例</div>", "见 #3。", "```text\n示例\n```",
  "未经格式化的 deadbeef01。",
]) {
  test(`unproven Markdown keeps exact review: ${multiline.split("\n")[0]}`, async () => {
    const f = fixture();
    const args = f.args("2", `${checked("2")}\n\n${multiline}`);
    const token = await preview(args);
    expect(token).toContain("-r1-");
    const external = editOther(f.source);
    writeFileSync(f.file, external);
    const result = await apply(args, token);
    expect(result.code, result.stderr).toBe(4);
    expect(result.view.reason).toBe("ledger-changed");
    expect(readFileSync(f.file, "utf8")).toBe(external);
  });
}

test("one atomic source race is replanned without changing the reviewed insertion", async () => {
  const f = fixture();
  const args = f.args("2");
  const token = await preview(args);
  const external = editOther(f.source);
  const hook = __setTestHook((stage) => {
    if (stage === "reviewed-local-before-write" && readFileSync(f.file, "utf8") === f.source) writeFileSync(f.file, external);
  });
  try {
    const result = await apply(args, token);
    expect(result.code, result.stderr).toBe(0);
    expect(result.view.snapshotBefore).toBe(sha16(external));
    expect(readFileSync(f.file, "utf8")).toBe(insert(external, "2"));
  } finally {
    __setTestHook(hook);
  }
});

test("a continuously moving source stops after three attempts", async () => {
  const f = fixture();
  const args = f.args("2");
  const token = await preview(args);
  let current = f.source;
  let alterations = 0;
  const hook = __setTestHook((stage) => {
    if (stage === "reviewed-local-before-write") {
      current = current.replace("去空。", "去空。\n持续变化。");
      writeFileSync(f.file, current);
      alterations++;
    }
  });
  try {
    const result = await apply(args, token);
    expect(result.code).toBe(4);
    expect(result.view.reason).toBe("ledger-changed");
    expect(alterations).toBe(3);
    expect(readFileSync(f.file, "utf8")).toBe(current);
  } finally {
    __setTestHook(hook);
  }
});
