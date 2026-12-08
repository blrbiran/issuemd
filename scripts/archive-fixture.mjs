#!/usr/bin/env node
/**
 * Build a ledger whose archive file holds COUNT body frames of about KB KiB
 * each, by filing and closing one large issue at a time with the given build
 * (each `close --criteria-from-body` publishes its body as a frame and, with
 * the index on, refreshes `<archive>.idx`). Used to re-measure the archive
 * index; nothing outside DIR is written.
 *
 *   node scripts/archive-fixture.mjs BUILD DIR [COUNT=95] [KB=1000]
 *
 * Then, for example (index on vs off, same build):
 *   node scripts/paired-bench.mjs BUILD BUILD --cand-env ISSUEMD_ARCHIVE_INDEX=off \
 *     -- show DIR/big.md 150 --json -- list DIR/big.md -- find DIR/big.md 复现消失 --json
 *
 * The archived ids are 100 … 100+COUNT-1. Exit 0 on success, 1 if a close
 * fails, 2 on usage errors or when DIR already holds big.md.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const [buildArg, dirArg, countArg = "95", kbArg = "1000"] = process.argv.slice(2);
const count = Number(countArg), kb = Number(kbArg);
if (!buildArg || !dirArg || !(count > 0) || !(kb > 0)) {
  process.stderr.write("usage: archive-fixture.mjs BUILD DIR [COUNT=95] [KB=1000]\n");
  process.exit(2);
}
const build = resolve(buildArg), file = join(resolve(dirArg), "big.md");
if (existsSync(file)) {
  process.stderr.write(`archive-fixture: ${file} exists; use an empty directory\n`);
  process.exit(2);
}
writeFileSync(file, readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8"));
const filler = (id) => Array.from({ length: Math.ceil(kb * 1024 / 80) },
  (_, n) => `第 ${id} 条记录的第 ${n} 行：重放日志 abcdefghijklmnopqrstuvwxyz 0123456789 ……`).join("\n");
for (let i = 0; i < count; i++) {
  const id = 100 + i;
  const text = readFileSync(file, "utf8")
    .replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", `| 4 | 观察 | P3 | 长列表滚动掉帧 |\n| ${id} | 未决 | P2 | 大正文 ${id} |\n`)
    .replace("## 附录", `### Issue ${id}: 大正文 ${id}\n\n**现象**：大量日志。\n\n${filler(id)}\n\n**验收判据**：第 ${id} 条复现消失。\n\n## 附录`);
  writeFileSync(file, text);
  const closed = spawnSync(process.execPath, [join(build, "bin/issuemd.js"), "close", file, String(id), "--criteria-from-body"], { encoding: "utf8" });
  if (closed.status !== 0) {
    process.stderr.write(closed.stderr);
    process.exit(1);
  }
}
process.stdout.write(`${file}: ${count} archived bodies (#100–#${99 + count})\n`);
