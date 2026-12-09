/**
 * End-to-end tests for the ledger write verbs. Each one starts from a fresh
 * copy of the canonical fixture, runs the command through `run()`, and then
 * asserts both the bytes on disk and that `check` still reports 0 errors —
 * the two invariants every write verb has to keep together.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../src/cli.js";
import { built } from "../tests/built.js";
import { tempDir } from "../tests/kit.js";

const fixture = new URL("../fixtures/canonical-clean.md", import.meta.url);
const TEMPLATE = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const bin = built("bin/issuemd.js");
const dir = tempDir("issuemd-write-");

let counter = 0;
function ledger(): string {
  const path = join(dir, `ledger-${counter++}.md`);
  writeFileSync(path, readFileSync(fixture));
  return path;
}
const text = (path: string) => readFileSync(path, "utf8");
async function clean(path: string) {
  const result = await run(["check", path, "--json"]);
  return { code: result.code, report: JSON.parse(result.stdout) };
}

describe("new", () => {
  test("prints the id it filed, alone on stdout, so callers need not re-list", async () => {
    const path = ledger();
    const first = await run(["new", path, "--title", "缓存未失效"]);
    expect(first.code).toBe(0);
    const filed = first.stdout.trim();
    expect(first.stdout).toBe(`${filed}\n`);
    const shown = JSON.parse((await run(["show", path, filed, "--json"])).stdout);
    expect(shown.summary).toBe("缓存未失效");
    const explicit = await run(["new", path, "--title", "带后缀", "--id", "393b"]);
    expect(explicit.stdout).toBe("393b\n");
    // --dry-run keeps stdout for the diff only.
    const dry = await run(["new", path, "--title", "预演", "--dry-run"]);
    expect(dry.stdout).toStartWith("---");
  });

  test("--dry-run prints a diff and leaves the file byte-identical", async () => {
    const path = ledger();
    const before = readFileSync(path);
    const result = await run(["new", path, "--title", "x", "--dry-run"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("+### Issue 21: x");
    expect(readFileSync(path)).toEqual(before);
  });

  test("a taken --id exits 2 and writes nothing", async () => {
    const path = ledger();
    const before = readFileSync(path);
    expect((await run(["new", path, "--title", "x", "--id", "2"])).code).toBe(2);
    expect(readFileSync(path)).toEqual(before);
  });

  test("closed status, unknown status and a missing title are usage errors", async () => {
    const path = ledger();
    expect((await run(["new", path, "--title", "x", "--status", "已修"])).code).toBe(2);
    expect((await run(["new", path, "--title", "x", "--status", "不存在"])).code).toBe(2);
    expect((await run(["new", path])).code).toBe(2);
  });

  test("--body-file - reads the body from stdin", () => {
    const path = ledger();
    const child = spawnSync("sh", ["-c",
      `printf '**现象**：from-stdin\\n' | "${process.execPath}" "${bin}" new "${path}" --title x --body-file -`],
      { encoding: "utf8" });
    expect(child.status).toBe(0);
    expect(text(path)).toContain("**现象**：from-stdin");
  });

  test("--id rejects a malformed value", async () => {
    const path = ledger();
    for (const bad of ["0", "abc", "1.5", "-3"]) {
      expect((await run(["new", path, "--title", "x", "--id", bad])).code).toBe(2);
    }
  });

  test("--id above the historical max does not warn", async () => {
    const path = ledger();
    const result = await run(["new", path, "--title", "新号", "--id", "21"]);
    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("W211");
  });

  test("a suffixed --id is a distinct issue, not a reused number", async () => {
    const path = join(dir, "suffix.md");
    writeFileSync(path, TEMPLATE);
    await run(["new", path, "--title", "base", "--id", "1"]);
    // `1a` shares a base with `1` but is its own issue; it must not trip W211.
    expect((await run(["new", path, "--title", "child", "--id", "1a"])).stderr).not.toContain("W211");
  });

  test("a non-ledger is refused with exit 3 and no write", async () => {
    const path = join(dir, "plain.md");
    writeFileSync(path, "# Plain\n\ntext\n");
    expect((await run(["new", path, "--title", "x"])).code).toBe(3);
    expect(text(path)).toBe("# Plain\n\ntext\n");
  });
});

describe("close", () => {
  test("moves the row, deletes the body and keeps check clean", async () => {
    const path = ledger();
    const result = await run(["close", path, "3", "--criteria-from-body", "--drop-body"]);
    expect(result.code).toBe(0);
    const after = text(path);
    expect(after).not.toContain("| 3 | 部分解决 |");
    expect(after).not.toContain("### Issue 3:");
    expect(after).toContain("| 3 | 已修 | P2 | 导出 CSV 丢空行 |");
    expect((await clean(path)).code).toBe(0);
  });

  test("--criteria-from-body lifts the 验收判据 paragraph into the column", async () => {
    const path = ledger();
    await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
    expect(text(path)).toContain("重启后保持上次宽度。");
  });

  test("--keep-body moves the body into 附录 and warns", async () => {
    const path = ledger();
    const result = await run(["close", path, "2", "--keep-body"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("W250");
    const after = text(path);
    // 附录 forbids issue headings (E123), so the archive is a plain `###` note.
    expect(after).not.toContain("### Issue 2:");
    expect(after).toContain("### #2 侧栏宽度不可调（已关闭，正文保留）");
    expect(after.indexOf("### #2 侧栏宽度不可调（已关闭，正文保留）"))
      .toBeGreaterThan(after.indexOf("## 附录"));
    expect(after).toContain("**验收判据**：重启后保持上次宽度。");
    expect((await clean(path)).code).toBe(0);
  });

  test("--keep-body creates 附录 when the ledger has none", async () => {
    const path = join(dir, "no-appendix.md");
    const source = readFileSync(fixture, "utf8").replace(/\n## 附录[\s\S]*$/, "\n");
    writeFileSync(path, source);
    const result = await run(["close", path, "2", "--keep-body"]);
    expect(result.code).toBe(0);
    const after = text(path);
    expect(after).toContain("## 附录");
    expect(after.indexOf("### #2 ")).toBeGreaterThan(after.indexOf("## 附录"));
    expect((await clean(path)).code).toBe(0);
  });

  test("closing an id inside a retired range exits 2", async () => {
    const path = ledger();
    const before = readFileSync(path);
    expect((await run(["close", path, "8", "--drop-body"])).code).toBe(2);
    expect(readFileSync(path)).toEqual(before);
  });

  test("closing twice is a no-op; an unknown id exits 1", async () => {
    const path = ledger();
    await run(["close", path, "2", "--drop-body"]);
    // Retrying a close asks for the state the row is already in (dogfood #156).
    const retry = await run(["close", path, "2", "--drop-body"]);
    expect(retry.code).toBe(0);
    expect(retry.stdout.trim()).toBe("(no changes)");
    expect((await run(["close", path, "999", "--drop-body"])).code).toBe(1);
  });

  test("--criteria and --criteria-from-body together are a usage error", async () => {
    const path = ledger();
    expect((await run(["close", path, "2", "--criteria", "x", "--criteria-from-body", "--drop-body"])).code).toBe(2);
  });

  test("a CRLF+BOM ledger stays CRLF+BOM after close", async () => {
    const path = join(dir, "crlf-close.md");
    writeFileSync(path, readFileSync(new URL("../fixtures/crlf-bom.md", import.meta.url)));
    const before = readFileSync(path);
    const result = await run(["close", path, "2", "--drop-body"]);
    expect(result.code).toBe(0);
    const after = readFileSync(path);
    expect([...after.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(after.toString("utf8").replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(after.toString("utf8").endsWith("\n")).toBe(before.toString("utf8").endsWith("\n"));
  });
});

describe("status", () => {

  test("closed-to-closed works too", async () => {
    const path = ledger();
    expect((await run(["status", path, "1", "延后"])).code).toBe(0);
    expect(text(path)).toContain("| 1 | 延后 | P3 | 登录页闪烁 |");
  });

  test("a cross-category move is refused and points at close", async () => {
    const path = ledger();
    const before = readFileSync(path);
    const result = await run(["status", path, "2", "已修"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("issuemd close");
    expect(readFileSync(path)).toEqual(before);
  });

  test("an open-to-closed move points at reopen in the other direction", async () => {
    const path = ledger();
    expect((await run(["status", path, "1", "观察"])).stderr).toContain("issuemd reopen");
  });

  test("an unknown status and a range are usage errors", async () => {
    const path = ledger();
    expect((await run(["status", path, "2", "乱写"])).code).toBe(2);
    expect((await run(["status", path, "8", "撤回"])).code).toBe(2);
  });
});

describe("rename", () => {

  test("a no-op rename leaves the inode untouched", async () => {
    const path = ledger();
    const before = statSync(path).ino;
    const result = await run(["rename", path, "2", "侧栏宽度不可调"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("(no changes)\n");
    expect(statSync(path).ino).toBe(before);
  });

  test("a plain title does not warn", async () => {
    const path = ledger();
    expect((await run(["rename", path, "2", "普通标题"])).stderr).not.toContain("W205");
  });

});

describe("multi-id rows", () => {

});

describe("reopen", () => {

  test("a range fails, an open id is a no-op, and an unknown id is missing", async () => {
    const path = ledger();
    expect((await run(["reopen", path, "8"])).code).toBe(2);
    // #2 is already 未决, the default reopen target: nothing to change.
    const noop = await run(["reopen", path, "2"]);
    expect(noop.code).toBe(0);
    expect(noop.stdout).toBe("(no changes)\n");
    expect((await run(["reopen", path, "999"])).code).toBe(1);
  });
});

describe("sync --guide", () => {

  test("a marker lookalike outside the section does not disable the rewrite", async () => {
    const path = ledger();
    writeFileSync(path, text(path)
      .replace("| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n", "")
      .replace("## 附录", "## 附录\n\n- 标记示例\n\n  <!-- issuemd:guide:begin -->\n  <!-- issuemd:guide:end -->"));
    const result = await run(["sync", path, "--guide"]);
    expect(result.code).toBe(0);
    expect(text(path)).toContain("| 关闭 | `issuemd close FILE ID --criteria-from-body` |");
    // The lookalike stays where it was.
    expect(text(path)).toContain("  <!-- issuemd:guide:begin -->");
  });

  test("a broken marker pair is an error, not a silent no-op", async () => {
    const path = ledger();
    writeFileSync(path, text(path).replace("<!-- issuemd:guide:end -->\n", ""));
    const before = readFileSync(path);
    const result = await run(["sync", path, "--guide"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("exactly one ordered");
    expect(readFileSync(path)).toEqual(before);
  });

  test("a second sync --guide is a no-op", async () => {
    const path = ledger();
    await run(["sync", path, "--guide"]);
    const inode = statSync(path).ino;
    const result = await run(["sync", path, "--guide"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("(no changes)\n");
    expect(statSync(path).ino).toBe(inode);
  });
});

describe("sync --fix-tables", () => {

  test("the canonical fixture is already fixed, so sync is a no-op", async () => {
    const path = ledger();
    const inode = statSync(path).ino;
    expect((await run(["sync", path, "--fix-tables"])).code).toBe(0);
    expect(statSync(path).ino).toBe(inode);
  });
});

describe("sync --titles", () => {

  test("progress text blocks the default direction unless resolved", async () => {
    const path = ledger();
    writeFileSync(path, text(path).replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 宽度问题，仍缺记忆 |"));
    const before = readFileSync(path);
    const blocked = await run(["sync", path, "--titles"]);
    expect(blocked.code).toBe(3);
    expect(blocked.stderr).toContain("#2");
    expect(readFileSync(path)).toEqual(before);
  });

  test("progress flags without --titles, and both flags at once, are usage errors", async () => {
    const path = ledger();
    expect((await run(["sync", path, "--drop-progress"])).code).toBe(2);
    expect((await run(["sync", path, "--guide", "--titles"])).code).toBe(2);
    expect((await run(["sync", path, "--titles", "--move-progress", "--drop-progress"])).code).toBe(2);
    expect((await run(["sync", path])).code).toBe(2);
  });
});
describe("regressions found in review", () => {

  test("close --keep-body keeps the first body line when the heading is tight", async () => {
    const path = ledger();
    writeFileSync(path, text(path).replace("### Issue 2: 侧栏宽度不可调\n\n**现象**", "### Issue 2: 侧栏宽度不可调\n**现象**"));
    expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
    const after = text(path);
    expect(after).toContain("**现象**：侧栏固定 240px，无法拖拽。");
    expect(after).toContain("**验收判据**：重启后保持上次宽度。");
  });

  test("close --criteria-from-body ignores a fenced example label", async () => {
    const path = ledger();
    writeFileSync(path, text(path).replace(
      "### Issue 2: 侧栏宽度不可调\n\n**现象**",
      "### Issue 2: 侧栏宽度不可调\n\n```\n**验收判据**：示例\n```\n\n**现象**",
    ));
    expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
    expect(text(path)).toContain("| 2 | 已修 | P1 | 侧栏宽度不可调 | 重启后保持上次宽度。 |");
  });

  test("sync --titles --move-progress stays inside the issue it belongs to", async () => {
    const path = ledger();
    writeFileSync(path, text(path)
      .replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 宽度，仍缺记忆 |")
      .replace("### Issue 2: 侧栏宽度不可调\n\n**现象**", "### Issue 2: 侧栏宽度不可调\n**现象**"));
    expect((await run(["sync", path, "--titles", "--prefer", "body", "--move-progress"])).code).toBe(0);
    const between = text(path).split("### Issue 3:")[0]!;
    expect(between).toContain("> **进展（来自旧表）**：宽度，仍缺记忆");
  });

  test("`2` and `2a` keep separate bodies", async () => {
    const path = ledger();
    writeFileSync(path, text(path)
      .replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |", "| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 3a | 观察 | P2 | 后缀测试 |")
      .replace("### Issue 3: 导出 CSV 丢空行", "### Issue 3: 导出 CSV 丢空行\n\n**现象**：原三号。\n\n### Issue 3a: 后缀测试\n\n**现象**：三号后缀。"));
    expect((await clean(path)).code).toBe(0);
    expect((await run(["show", path, "3"])).stdout).toContain("原三号");
    expect((await run(["show", path, "3a"])).stdout).toContain("三号后缀");
    expect((await run(["close", path, "3a", "--criteria-from-body", "--drop-body"])).code).toBe(0);
    expect(text(path)).toContain("### Issue 3: 导出 CSV 丢空行");
    expect(text(path)).not.toContain("### Issue 3a:");
  });

  test("an unterminated ledger stays unterminated after new, reopen and close", async () => {
    const base = readFileSync(fixture, "utf8").split("## 附录")[0]!.replace(/\n+$/, "");
    for (const [id, args] of [["new", ["--title", "X"]], ["reopen", ["6"]], ["close", ["4", "--drop-body"]]] as const) {
      const path = join(dir, `unterminated-${id}.md`);
      writeFileSync(path, base);
      expect((await run([id, path, ...args])).code).toBe(0);
      expect(readFileSync(path, "utf8").endsWith("\n")).toBe(false);
    }
  });

  test("new refuses a body file that ends inside a fence", async () => {
    const path = ledger();
    const body = join(dir, "unclosed.md");
    writeFileSync(body, "**现象**：\n\n```\nunclosed\n");
    const before = readFileSync(path);
    expect((await run(["new", path, "--title", "x", "--body-file", body])).code).toBe(2);
    expect(readFileSync(path)).toEqual(before);
  });
});

describe("second review round", () => {

  test("sync --titles keeps 21 and 21a apart", async () => {
    const path = ledger();
    writeFileSync(path, text(path)
      .replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |", "| 4 | 观察 | P3 | 长列表滚动掉帧 |\n| 21 | 未决 | P2 | 表里说二十一 |\n| 21a | 未决 | P2 | 表里说二十一甲 |")
      .replace("### Issue 4: 长列表滚动掉帧", "### Issue 4: 长列表滚动掉帧\n\n**现象**：四。\n\n### Issue 21: 正文说二十一\n\n**现象**：二一。\n\n### Issue 21a: 正文说二十一甲\n\n**现象**：二一甲。"));
    expect((await run(["sync", path, "--titles", "--prefer", "body", "--drop-progress"])).code).toBe(0);
    const after = text(path);
    expect(after).toContain("| 21 | 未决 | P2 | 正文说二十一 |");
    expect(after).toContain("| 21a | 未决 | P2 | 正文说二十一甲 |");
  });

  test("close --keep-body works when 附录 precedes 正文 and the body stays in place", async () => {
    const path = ledger();
    const source = text(path);
    const bodyAt = source.indexOf("## 正文");
    const appendixAt = source.indexOf("## 附录");
    writeFileSync(path, source.slice(0, bodyAt) + source.slice(appendixAt).replace(/\n+$/, "") +
      "\n\n" + source.slice(bodyAt, appendixAt).replace(/\n+$/, "") + "\n");
    expect((await clean(path)).code).toBe(0);
    expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
    const after = text(path);
    expect(after.indexOf("### #2 ")).toBeGreaterThan(after.indexOf("## 附录"));
    expect(after.indexOf("### #2 ")).toBeLessThan(after.indexOf("## 正文"));
    expect((await clean(path)).code).toBe(0);
  });

  test("show --label ignores a label quoted inside a fence", async () => {
    const path = ledger();
    writeFileSync(path, text(path).replace(
      "### Issue 2: 侧栏宽度不可调\n\n**现象**",
      "### Issue 2: 侧栏宽度不可调\n\n```\n**验收判据**：假\n```\n\n**现象**",
    ));
    const result = await run(["show", path, "2", "--label", "验收判据"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("重启后保持上次宽度");
    expect(result.stdout).not.toContain("假");
  });

  test("status still refuses a cross-table move on an undeclared word", async () => {
    const path = ledger();
    writeFileSync(path, text(path).replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |", "| 3 | 未觉 | P2 | 导出 CSV 丢空行 |"));
    expect((await run(["status", path, "3", "已修"])).code).toBe(2);
  });
});

describe("third review round", () => {

  test("close --keep-body works when 附录 precedes 索引", async () => {
    const path = ledger();
    const source = text(path);
    const indexAt = source.indexOf("## 索引");
    const appendixAt = source.indexOf("## 附录");
    writeFileSync(path, source.slice(0, indexAt) + source.slice(appendixAt).replace(/\n+$/, "") +
      "\n\n" + source.slice(indexAt, appendixAt).replace(/\n+$/, "") + "\n");
    expect((await clean(path)).code).toBe(0);
    const result = await run(["close", path, "2", "--keep-body"]);
    expect(result.code).toBe(0);
    const after = text(path);
    expect(after).toContain("### #2 ");
    expect(after).not.toContain("| 2 | 未决");
    expect((await clean(path)).code).toBe(0);
  });

  test("an id too large for a safe integer is a usage error, not a crash", async () => {
    const path = ledger();
    const before = readFileSync(path);
    const result = await run(["new", path, "--title", "big", "--id", "99999999999999999999"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("99999999999999999999");
    expect(readFileSync(path)).toEqual(before);
  });

  test("a BOM at the start of --body-file does not leak into the ledger", async () => {
    const path = ledger();
    const body = join(dir, "bom-body.md");
    writeFileSync(body, "﻿**现象**：来自 Windows。\r\n");
    const result = await run(["new", path, "--title", "bom body", "--body-file", body]);
    expect(result.code).toBe(0);
    expect(text(path).slice(1)).not.toContain("﻿");
    const shown = await run(["show", path, "21", "--label", "现象"]);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain("来自 Windows");
  });

  test("a top-level heading in --body-file is refused instead of splitting the issue", async () => {
    const path = ledger();
    const body = join(dir, "h2-body.md");
    writeFileSync(body, "**现象**：x。\n\n## Design notes\n\nlong text\n");
    const before = readFileSync(path);
    const result = await run(["new", path, "--title", "h2 body", "--body-file", body]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("## Design notes");
    expect(readFileSync(path)).toEqual(before);
  });

  test("a title ending in a hash is refused with an explanation, not E106", async () => {
    const path = ledger();
    const created = await run(["new", path, "--title", "Port to C #"]);
    expect(created.code).toBe(2);
    expect(created.stderr).toContain("ends with '#'");
    const renamed = await run(["rename", path, "2", "Escape #"]);
    expect(renamed.code).toBe(2);
    expect(renamed.stderr).toContain("ends with '#'");
  });

  test("a write refuses mixed line endings instead of rewriting every line", async () => {
    const path = ledger();
    writeFileSync(path, Buffer.concat([
      readFileSync(path),
      Buffer.from("附录补记\r\n第二行\r\n", "utf8"),
    ]));
    const before = readFileSync(path);
    const result = await run(["status", path, "2", "观察"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("line endings");
    expect(readFileSync(path)).toEqual(before);
  });

  test("a write refuses a file that is not valid UTF-8", async () => {
    const path = ledger();
    writeFileSync(path, Buffer.concat([
      readFileSync(path),
      Buffer.from("\nlatin1: caf", "utf8"), Buffer.from([0xe9]), Buffer.from("\n", "utf8"),
    ]));
    const before = readFileSync(path);
    const result = await run(["status", path, "2", "观察"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("UTF-8");
    expect(readFileSync(path)).toEqual(before);
    // Reads still work.
    expect((await run(["check", path])).code).not.toBe(2);
  });
});

describe("fourth review round", () => {
  test("a title made only of hashes is refused with the explanation", async () => {
    const path = ledger();
    for (const title of ["#", "##"]) {
      const result = await run(["new", path, "--title", title]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("ends with '#'");
    }
    const renamed = await run(["rename", path, "2", "#"]);
    expect(renamed.code).toBe(2);
    expect(renamed.stderr).toContain("ends with '#'");
  });
});

describe("keep-body round trip", () => {
  test("close --keep-body then reopen restores the file byte for byte", async () => {
    const path = ledger();
    const before = readFileSync(path);
    for (let cycle = 0; cycle < 3; cycle++) {
      expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
      expect(text(path)).toContain("### #2 侧栏宽度不可调（已关闭，正文保留）");
      expect((await run(["reopen", path, "2"])).code).toBe(0);
    }
    expect(readFileSync(path).toString("utf8")).toBe(before.toString("utf8"));
  });

  test("appendix text added after an archive is not pulled into the reopened body", async () => {
    const path = ledger();
    expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
    writeFileSync(path, text(path).replace(/\n*$/, "\n\nUnrelated appendix note added later.\n"));
    expect((await run(["reopen", path, "2"])).code).toBe(0);
    const shown = await run(["show", path, "2"]);
    expect(shown.stdout).not.toContain("Unrelated appendix note");
    expect(text(path)).toContain("Unrelated appendix note added later.");
    expect((await clean(path)).code).toBe(0);
  });
});

describe("a read that races a concurrent rename is retryable", () => {
  test("io's E130 while reading maps to exit 4, other open failures stay exit 2", async () => {
    const { openFailure } = await import("./cli-token.js");
    const raced = openFailure("l.md", new Error("E130 file changed while being read"));
    expect(raced.code).toBe(4);
    expect(raced.stderr).toContain("retry");
    expect(openFailure("l.md", new Error("EACCES: permission denied")).code).toBe(2);
  });
});
