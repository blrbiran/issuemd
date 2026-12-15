import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs, pinnedDate } from "../kit.js";

pinnedDate("2026-12-15");
const make = writerInDirs(tempDir("issuemd-narrow-review-"));
const criterion = "**验收判据**：重启后保持上次宽度。";
const topic = "复核记录（2026-12-10 CLI 配对与默认字节对照）";
const header = (name: string, text: string, seq: number, date = "2026-12-15") => `**${name}**：${text} <!-- issuemd:seq ${seq} ${date} -->`;

async function apply(file: string, draft: string) {
  const args = ["narrow", file, "2", "--note-file", make(draft), "--json"];
  const source = readFileSync(file);
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(file)).toEqual(source);
  const token = JSON.parse(preview.stdout).ifUnchanged;
  expect((await run([...args, "--if-unchanged", token])).code).toBe(0);
}

test("narrow preserves the topic and keeps neighboring bytes and criteria", async () => {
  const file = make(canonical);
  await apply(file, `**${topic}**\n\n本轮结论。\n`);
  expect(readFileSync(file, "utf8")).toBe(canonical.replace(criterion, `\n${header(topic, "", 1)}\n\n本轮结论。\n\n${criterion}`));
  const show = JSON.parse((await run(["show", file, "2", "--json"])).stdout);
  expect(show.status).toBe("未决");
  expect(show.criteriaItems).toEqual(["重启后保持上次宽度。"]);
});

test("a copied generated stamp cannot import sequence or date, and duplicate labels stay in the same family", async () => {
  const already = [header(topic, "先前。", 1), header(`${topic} 2`, "第二份。", 2)].join("\n\n");
  const src = canonical.replace(criterion, `${already}\n\n${criterion}`);
  const file = make(src);
  await apply(file, header(`${topic} 2`, "这次。", 999999999, "2000-01-01") + "\n");
  expect(readFileSync(file, "utf8")).toBe(src.replace(criterion, `${header(`${topic} 3`, "这次。", 3)}\n\n${criterion}`));
});

test("a copied stamp and replacement criteria share one reviewed effect", async () => {
  const file = make(canonical);
  const note = make(header(topic, "和判据同次提交。", 42, "2000-01-01") + "\n");
  const args = ["narrow", file, "2", "--note-file", note, "--criteria", "新判据。", "--json"];
  const pre = await run([...args, "--dry-run"]);
  expect(pre.code).toBe(0);
  const { ifUnchanged } = JSON.parse(pre.stdout);
  expect(ifUnchanged).toContain("-r1-");
  expect((await run([...args, "--if-unchanged", ifUnchanged])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`${header(topic, "和判据同次提交。", 1)}\n\n**验收判据**：新判据。`);
});

test("copying a stamp refuses unverified relevant history or a second comment", async () => {
  const src = canonical.replace(criterion, "**外移记录**：1 块\n<!-- issuemd:archived kind=evidence key=2 sha256=1234567890123456 -->\n\n" + criterion);
  const file = make(src);
  const draft = make(header(topic, "新结果。", 42) + "\n");
  const missing = await run(["narrow", file, "2", "--note-file", draft, "--dry-run", "--json"]);
  expect(JSON.parse(missing.stdout).error).toMatch(/archive|stamp|sequence/);
  expect(missing.code).not.toBe(0);
  expect(readFileSync(file, "utf8")).toBe(src);
  const recordedLoss = make(src.replace("**外移记录**：1 块\n<!-- issuemd:archived kind=evidence key=2 sha256=1234567890123456 -->", "> 外移内容已丢失：kind=evidence key=2 sha256=1234567890123456（原伴档缺失）"));
  expect((await run(["narrow", recordedLoss, "2", "--note-file", draft, "--dry-run"])).code).toBe(3);
  const clean = make(canonical);
  const twice = make(header(topic, "新结果。 <!-- unknown -->", 42) + "\n");
  expect((await run(["narrow", clean, "2", "--note-file", twice, "--dry-run"])).code).toBe(2);
  expect(readFileSync(clean, "utf8")).toBe(canonical);
});
