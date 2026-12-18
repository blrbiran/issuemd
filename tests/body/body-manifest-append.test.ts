import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, pinnedDate, skipOnWin32, tempDir, WIN32 } from "../kit.js";

pinnedDate("2026-12-11");
const dir = tempDir("issuemd-batch-append-");
let seq = 0;
const write = (text: string, extension = "md") => {
  const name = join(dir, `${++seq}.${extension}`);
  writeFileSync(name, text);
  return name;
};
const read = (path: string) => readFileSync(path, "utf8");
const manifest = (...items: { id: string; file: string; allowRemove?: string[] }[]) => write(JSON.stringify({ version: 1, items }), "json");
const review = (name: string) => `**复核记录（2026-12-11）**：${name}\n- 独立取证\n`;
const batch = (path: string, m: string) => ["body", path, "--append", "--from-manifest", m];

test.skipIf(skipOnWin32(WIN32.manifest))("batch append writes exactly the serial appends with one preview", async () => {
  for (const input of [canonical, `﻿${canonical.replaceAll("\n", "\r\n")}`, canonical.trimEnd()]) {
    const path = write(input);
    const serial = write(input);
    const files = [{ id: "4", file: write(review("甲")) }, { id: "2", file: write(review("乙")) }];
    const args = batch(path, manifest(...files));
    const preview = await run([...args, "--dry-run", "--json"]);
    expect(preview.code).toBe(0);
    expect(read(path)).toBe(input);
    const plan = JSON.parse(preview.stdout);
    expect(plan.nextCommand).toContain("--if-plan");
    expect((await run([...args, "--if-plan", plan.plan])).code).toBe(0);
    for (const { id, file } of files) expect((await run(["body", serial, id, "--append", "--body-file", file])).code).toBe(0);
    expect(read(path)).toBe(read(serial));
  }
});

test.skipIf(skipOnWin32(WIN32.manifest))("replacement review cannot authorize batch append", async () => {
  const path = write(canonical);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  const m = manifest({ id: "2", file: write(body + "\n" + review("甲")) });
  const preview = await run(["body", path, "--from-manifest", m, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const apply = await run([...batch(path, m), "--if-plan", JSON.parse(preview.stdout).plan]);
  expect(apply.code).toBe(4);
  expect(read(path)).toBe(canonical);
});

test.skipIf(skipOnWin32(WIN32.manifest))("a bad second member refuses the whole batch in preview and apply", async () => {
  const path = write(canonical);
  const one = write(review("甲"));
  const two = write(review("乙"));
  const args = batch(path, manifest({ id: "2", file: one }, { id: "4", file: two }));
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  writeFileSync(two, "**验收判据**：不可加入\n");
  expect((await run([...args, "--if-plan", JSON.parse(preview.stdout).plan])).code).toBe(4);
  expect((await run([...args, "--dry-run"])).code).toBe(2);
  expect(read(path)).toBe(canonical);
});

test.skipIf(skipOnWin32(WIN32.manifest))("append holds the reviewed date and revalidates an item inside the ledger lock", async () => {
  const path = write(canonical);
  const item = write(review("甲"));
  const args = batch(path, manifest({ id: "2", file: item }));
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const plan = JSON.parse(preview.stdout).plan;
  process.env.ISSUEMD_TEST_DATE = "2026-12-12";
  let reached = false;
  const previous = __setTestHook((stage) => {
    if (stage !== "ledger-only-locked") return;
    reached = true;
    writeFileSync(item, review("乙"));
  });
  try {
    const stale = await run([...args, "--if-plan", plan]);
    expect(reached).toBe(true);
    expect(stale.code).toBe(4);
    expect(read(path)).toBe(canonical);
  } finally { __setTestHook(previous); }
  writeFileSync(item, review("甲"));
  expect((await run([...args, "--if-plan", plan])).code).toBe(0);
  expect(read(path)).toContain("issuemd:seq 1 2026-12-11");
  const second = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout).plan;
  expect((await run([...args, "--if-plan", second])).code).toBe(0);
  expect(read(path)).toContain("issuemd:seq 2 2026-12-12");
});

test.skipIf(skipOnWin32(WIN32.manifest))("append refuses ambiguous range owners and HTML that would escape the body", async () => {
  const original = canonical;
  const normal = write(original);
  const html = await run([...batch(normal, manifest({ id: "2", file: write(`${review("甲")}\n<pre>\n`) })), "--dry-run"]);
  // The item's own input is refused first, like any body input (#400).
  expect(html.code).toBe(2);
  expect(html.stderr).toContain("unclosed HTML");
  expect(read(normal)).toBe(original);
  const overlapping = original.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |", "| 2–3 | 决定不改 | | 疑似重复属主 | 无 |");
  expect(overlapping).not.toBe(original);
  const path = write(overlapping);
  const invalid = await run([...batch(path, manifest({ id: "2", file: write(review("乙")) })), "--dry-run"]);
  expect(invalid.code).toBe(2);
  expect(invalid.stderr).toContain("one open singleton row");
  expect(read(path)).toBe(overlapping);
});

test.skipIf(skipOnWin32(WIN32.manifest))("a batch does not sign a blank append, and rejects conflicting reference definitions", async () => {
  const path = write(canonical.replace("## 附录", "## 附录\n\n[guide]: https://example.com/old"));
  const preview = await run([...batch(path, manifest({ id: "2", file: write(" \n\n") })), "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.stdout)).toMatchObject({ noChanges: true });
  expect(JSON.parse(preview.stdout).plan).toBeUndefined();
  for (const definition of ["[guide]: https://example.com/new", "[guide]:\n  https://example.com/new", "> [guide]: https://example.com/new"]) {
    const conflict = await run([...batch(path, manifest({ id: "2", file: write(`${review("甲")}\n${definition}\n`) })), "--dry-run"]);
    expect(conflict.code).toBe(3);
    expect(conflict.stderr).toContain("[guide]");
  }
  const example = await run([...batch(path, manifest({ id: "2", file: write(`${review("甲")}\n<pre>\n[guide]: https://example.com/new\n</pre>\n`) })), "--dry-run"]);
  expect(example.code).toBe(0);
  expect(read(path)).toContain("https://example.com/old");
});
