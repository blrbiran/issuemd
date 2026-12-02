import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { relabelLine } from "./ledger-edit.js";

// Round 40 §8 (#216): body --relabel renames one label line.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-relabel-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (body: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  writeFileSync(join(dir, "b.md"), body);
  return { path, body: join(dir, "b.md") };
};
const read = (path: string) => readFileSync(path, "utf8");
const BODY = "**名称**：first <!-- issuemd:seq 3 2026-12-01 -->\n\n**名称**：second text 带冒号：后面\n\n**现象**（补充）：qualified\n\n**备注：**colon inside\n\n**验收判据**：\n- a\n";
async function seeded(body = BODY) {
  const f = fresh(body);
  const created = await run(["new", f.path, "--title", "t relabel", "--body-file", f.body]);
  expect(created.code).toBe(0);
  const id = /#(\d+)/.exec(created.stdout + created.stderr)![1]!;
  return { ...f, id };
}
async function snapshot(path: string) {
  return JSON.parse((await run(["show", path, "--json"].length ? ["list", path, "--json"] : [])).stdout).snapshot as string | undefined;
}

test("relabelLine keeps colon, trailing text and stamp; only the name changes", () => {
  expect(relabelLine("**名称**：first <!-- issuemd:seq 3 2026-12-01 -->", "名称", "标题")).toBe("**标题**：first <!-- issuemd:seq 3 2026-12-01 -->");
  expect(relabelLine("**名称：** x：y", "名称", "标题")).toBe("**标题：** x：y");
  expect(relabelLine("  **名称**", "名称", "标题")).toBe("  **标题**");
  expect(relabelLine("**现象**（补充）：q", "现象（补充）", "现象二")).toBe("**现象二**：q");
  expect(relabelLine("**名称**：x", "别的", "标题")).toBeUndefined();
  expect(relabelLine("plain **名称**：x", "名称", "标题")).toBeUndefined();
});

test("renaming the second duplicate clears W275 and changes only that line", async () => {
  const f = await seeded();
  const before = read(f.path);
  expect(JSON.parse((await run(["check", f.path, "--json"])).stdout).warnings.some((w: { code: string }) => w.code === "W275")).toBe(true);
  const preview = await run(["body", f.path, f.id, "--relabel", "名称", "--to", "名称 2", "--occurrence", "2", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(read(f.path)).toBe(before);
  const snap = /--if-unchanged ([0-9a-f]{16})/.exec(preview.stdout + preview.stderr)?.[1];
  expect(snap).toBeDefined();
  const done = await run(["body", f.path, f.id, "--relabel", "名称", "--to", "名称 2", "--occurrence", "2", "--if-unchanged", snap!]);
  expect(done.code).toBe(0);
  const after = read(f.path);
  const a = before.split("\n"), b = after.split("\n");
  expect(b.length).toBe(a.length);
  const diff = a.map((line, i) => [line, b[i]!]).filter(([x, y]) => x !== y);
  expect(diff).toEqual([["**名称**：second text 带冒号：后面", "**名称 2**：second text 带冒号：后面"]]);
  expect(JSON.parse((await run(["check", f.path, "--json"])).stdout).warnings.some((w: { code: string }) => w.code === "W275")).toBe(false);
});

test("stamped line, qualified label and colon-inside label keep their bytes", async () => {
  const f = await seeded();
  const before = read(f.path);
  for (const [from, to, old, next] of [
    ["名称", "编号", "**名称**：first <!-- issuemd:seq 3 2026-12-01 -->", "**编号**：first <!-- issuemd:seq 3 2026-12-01 -->"],
    ["现象（补充）", "现象二", "**现象**（补充）：qualified", "**现象二**：qualified"],
    ["备注", "说明", "**备注：**colon inside", "**说明：**colon inside"],
  ] as const) {
    const dup = from === "名称" ? ["--occurrence", "1"] : [];
    const r = await run(["body", f.path, f.id, "--relabel", from, "--to", to, ...dup, "--dry-run"]);
    expect(r.code).toBe(0);
    expect(r.stdout + r.stderr).toContain(next === "" ? "" : to);
    expect(read(f.path)).toBe(before);
    void old;
  }
  const p = await run(["body", f.path, f.id, "--relabel", "备注", "--to", "说明", "--dry-run", "--json"]);
  expect(p.code).toBe(0);
  const snap = JSON.parse(p.stdout).snapshot ?? /--if-unchanged ([0-9a-f]{16})/.exec(p.stdout + p.stderr)?.[1];
  const done = await run(["body", f.path, f.id, "--relabel", "备注", "--to", "说明", "--if-unchanged", snap]);
  expect(done.code).toBe(0);
  expect(read(f.path)).toBe(before.replace("**备注：**colon inside", "**说明：**colon inside"));
});

test("refusals write nothing and exit 2", async () => {
  const f = await seeded();
  const before = read(f.path);
  const cases: [string[], RegExp][] = [
    [["--relabel", "不存在", "--to", "X"], /no visible label \*\*不存在\*\*/],
    [["--relabel", "名称", "--to", "X"], /occurs 2 times.*L\d+, L\d+/],
    [["--relabel", "名称", "--to", "X", "--occurrence", "3"], /out of range/],
    [["--relabel", "现象（补充）", "--to", "备注"], /already a label/],
    [["--relabel", "备注", "--to", "复测判据"], /--body-file/],
    [["--relabel", "验收判据", "--to", "结论"], /--body-file/],
    [["--relabel", "备注", "--to", ""], /--to NEW/],
    [["--relabel", "备注", "--to", "a**b"], /--to NEW/],
    [["--relabel", "备注", "--to", "a\nb"], /--to NEW/],
    [["--relabel", "备注"], /go together/],
  ];
  for (const [args, pattern] of cases) {
    const r = await run(["body", f.path, f.id, ...args, "--dry-run"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(pattern);
    expect(read(f.path)).toBe(before);
  }
  // The miss lists labels like --before does.
  const miss = await run(["body", f.path, f.id, "--relabel", "不存在", "--to", "X", "--dry-run"]);
  expect(miss.stderr).toContain("  **名称** (");
  expect(miss.stderr).toContain("×2, add --occurrence N");
  expect(miss.stderr).toContain("(criteria)");
});

test("a closed issue is refused", async () => {
  const f = await seeded();
  expect((await run(["close", f.path, f.id, "--status", "已修", "--drop-body"])).code).toBe(0);
  const before = read(f.path);
  const r = await run(["body", f.path, f.id, "--relabel", "名称", "--to", "X", "--dry-run"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("closed");
  expect(read(f.path)).toBe(before);
});

test("show --label note and W275 name --relabel", async () => {
  const f = await seeded();
  const shown = await run(["show", f.path, f.id, "--label", "名称"]);
  expect(shown.stderr).toContain(`--relabel "名称" --to "NEW" --occurrence N`);
  const w = JSON.parse((await run(["check", f.path, "--json"])).stdout).warnings.find((x: { code: string }) => x.code === "W275");
  expect(w.message).toContain(`or rename one with issuemd body FILE ${f.id} --relabel "名称" --to "NEW" --occurrence N`);
});

test("a write without --dry-run or --if-unchanged is refused", async () => {
  const f = await seeded();
  const before = read(f.path);
  const r = await run(["body", f.path, f.id, "--relabel", "备注", "--to", "说明"]);
  expect(r.code).not.toBe(0);
  expect(read(f.path)).toBe(before);
});
