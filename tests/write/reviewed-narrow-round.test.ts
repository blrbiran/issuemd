import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-15");
const fixture = writerInDirs(tempDir("issuemd-reviewed-narrow-round-"));
const criterion = "**验收判据**：重启后保持上次宽度。";
const note = (n: number, text: string) => `**复核记录（第${n}轮 2026-12-14 ${text}）**：${text} findings.`;
const command = (file: string, n: number, text: string) => ["narrow", file, "2", "--note", note(n, text)];
async function preview(args: string[]) {
  const result = await run([...args, "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout).ifUnchanged as string;
}
const apply = (args: string[], token: string) => run([...args, "--if-unchanged", token, "--json"]);

const plainReview = (file: string) => ["narrow", file, "2", "--note", "CLI retest passed"];

test("an ordinary reviewed note survives an unrelated status write without changing either intent", async () => {
  const file = fixture(canonical);
  const args = plainReview(file);
  const token = await preview(args);
  expect((await run(["status", file, "3", "观察"])).code).toBe(0);
  const afterStatus = readFileSync(file, "utf8");
  const landed = await apply(args, token);
  expect(landed.code, landed.stderr).toBe(0);
  const final = afterStatus.replace(criterion, `\n**复核记录（2026-12-15）**：CLI retest passed <!-- issuemd:seq 1 2026-12-15 -->\n\n${criterion}`);
  expect(readFileSync(file, "utf8")).toBe(final);
  expect((await apply(args, token)).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(final);
});

test("a plain note cannot absorb another review on the same issue", async () => {
  const file = fixture(canonical);
  const args = plainReview(file);
  const token = await preview(args);
  expect(token).toContain("-r2-");
  expect((await run(command(file, 7, "Concurrent"))).code).toBe(0);
  const current = readFileSync(file, "utf8");
  expect((await apply(args, token)).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(current);
});

test("an exact-only narrow at the tail cannot make an indented following heading part of the inserted list", async () => {
  const file = fixture(canonical.replace(criterion, "").replace("### Issue 3:", "  ### Issue 3:"));
  const draft = fixture("Checked\n\n- last item\n");
  const args = ["narrow", file, "2", "--note-file", draft];
  expect(await preview(args)).toContain("-r1-");
});

for (const eol of ["\n", "\r\n"]) {
  for (const [a, b] of [[7, 8], [8, 7]] as const) {
    test(`two reviewed narrow notes apply in order ${a}, ${b} with ${JSON.stringify(eol)}`, async () => {
      const bom = eol === "\r\n" ? "﻿" : "";
      const original = bom + canonical.replaceAll("\n", eol);
      const file = fixture(original);
      const args = [command(file, a, "First"), command(file, b, "Second")];
      const tokens = [await preview(args[0]!), await preview(args[1]!)];
      const first = await apply(args[0]!, tokens[0]!);
      expect(first.code).toBe(0);
      const second = await apply(args[1]!, tokens[1]!);
      expect(second.code).toBe(0);
      expect(JSON.parse(first.stdout).roundSeq).toBe(1);
      expect(JSON.parse(second.stdout).roundSeq).toBe(2);
      const expected = original.replace(criterion, ["",
        `${note(a, "First")} <!-- issuemd:seq 1 2026-12-15 -->`, "",
        `${note(b, "Second")} <!-- issuemd:seq 2 2026-12-15 -->`, "", criterion,
      ].join(eol));
      expect(readFileSync(file, "utf8")).toBe(expected);
      expect((await apply(args[1]!, tokens[1]!)).code).toBe(4);
      expect(readFileSync(file, "utf8")).toBe(expected);
    });
  }
}

test("a relocated note token still binds the original note-file bytes", async () => {
  const file = fixture(canonical);
  const draft = fixture(note(7, "Original"));
  const args = ["narrow", file, "2", "--note-file", draft];
  const token = await preview(args);
  expect(token).toContain("-r3-");
  writeFileSync(draft, note(7, "Replacement"));
  const result = await apply(args, token);
  expect(result.code).toBe(4);
  expect(JSON.parse(result.stdout).reason).toBe("inputs-changed");
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

test("a detached stamp source keeps the whole-file narrow token", async () => {
  const file = fixture(canonical.trimEnd() + "\n\n### Evidence from Issue #2\n\n~~~\nPrior review.\n~~~\n");
  expect(await preview(command(file, 7, "Pending"))).toContain("-r1-");
});

test("a changed criteria suffix refuses a reviewed narrow without writing", async () => {
  const file = fixture(canonical);
  const args = command(file, 7, "Pending");
  const token = await preview(args);
  expect(token).toContain("-r3-");
  const changed = canonical.replace(criterion, `${criterion}修订。`);
  writeFileSync(file, changed);
  expect((await apply(args, token)).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(changed);
});

for (const pad of ["\n", "\n\t\n"]) {
  test(`note-file reviews preserve existing separator ${JSON.stringify(pad)}`, async () => {
    const original = canonical.replace(criterion, `${pad}${criterion}`);
    const file = fixture(original);
    const draft = fixture(note(7, "File"));
    const a = ["narrow", file, "2", "--note-file", draft];
    const b = command(file, 8, "Second");
    const [ta, tb] = [await preview(a), await preview(b)];
    expect((await apply(b, tb)).code).toBe(0);
    expect((await apply(a, ta)).code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(original.replace(criterion, [
      `${note(8, "Second")} <!-- issuemd:seq 1 2026-12-15 -->`, "",
      `${note(7, "File")} <!-- issuemd:seq 2 2026-12-15 -->`, "", criterion,
    ].join("\n")));
  });
}

test("an existing suffix stamp sets the baseline even though the new notes precede it", async () => {
  const prior = `${note(6, "Existing")} <!-- issuemd:seq 9 2026-12-14 -->`;
  const file = fixture(canonical.replace(criterion, `${criterion}\n\n${prior}`));
  const a = command(file, 7, "First");
  const b = command(file, 8, "Second");
  const [ta, tb] = [await preview(a), await preview(b)];
  const first = await apply(a, ta);
  const second = await apply(b, tb);
  expect(first.code).toBe(0);
  expect(second.code).toBe(0);
  expect(JSON.parse(first.stdout).roundSeq).toBe(10);
  expect(JSON.parse(second.stdout).roundSeq).toBe(11);
  expect(readFileSync(file, "utf8")).toContain(`${criterion}\n\n${prior}`);
});

for (const [name, changed] of [
  ["changes to the original prefix", canonical.replace("无法拖拽。", "原文被替换。")],
  ["a same-key round", canonical.replace(criterion, `\n${note(7, "Other")} <!-- issuemd:seq 1 2026-12-15 -->\n\n${criterion}`)],
  ["an impossible generated stamp", canonical.replace(criterion, `\n${note(8, "Other")} <!-- issuemd:seq 1 2026-02-31 -->\n\n${criterion}`)],
  ["a stamped heading lacking any review payload", canonical.replace(criterion,
    `\n**复核记录（第8轮 2026-12-14）**： <!-- issuemd:seq 1 2026-12-15 -->\n\n${criterion}`)],
  ["an indented criteria seam", canonical.replace(criterion, `  ${criterion}`)],
  ["an added ambiguous criteria seam", canonical.replace(criterion, `${criterion}\n\n${criterion}`)],
] as const) {
  test(`${name} cannot satisfy the original note effect`, async () => {
    const file = fixture(canonical);
    const args = command(file, 7, "Pending");
    const token = await preview(args);
    writeFileSync(file, changed);
    expect((await apply(args, token)).code).toBe(4);
    expect(readFileSync(file, "utf8")).toBe(changed);
  });
}

test("note-only narrow refuses a criteria label inside a multiline code span", async () => {
  const input = canonical.replace("可拖拽并记忆。", "`可拖拽并记忆。").replace(criterion, `${criterion}\``);
  const file = fixture(input);
  const result = await run([...command(file, 8, "Note"), "--dry-run", "--json"]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).error).toContain("inline code span");
  expect(readFileSync(file, "utf8")).toBe(input);
});

test("a later indented issue heading does not affect a proved insertion before criteria", async () => {
  const file = fixture(canonical.replace("### Issue 3:", " ### Issue 3:"));
  const a = command(file, 7, "First");
  const b = command(file, 8, "Second");
  const [ta, tb] = [await preview(a), await preview(b)];
  expect(tb).toContain("-r3-");
  expect((await apply(a, ta)).code).toBe(0);
  expect((await apply(b, tb)).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`${criterion}\n\n ### Issue 3:`);
});

test("an unsafe indented criteria seam uses the original whole-file review", async () => {
  const file = fixture(canonical.replace(criterion, `  ${criterion}`));
  const draft = fixture(`${note(8, "Tail")}\n\n- ending item`);
  const token = await preview(["narrow", file, "2", "--note-file", draft]);
  expect(token).toContain("-r1-");
});

test("a note-only rebase refuses to exceed the selected body's limit", async () => {
  const file = fixture(canonical);
  expect((await run(["limits", file, "--body-lines", "25"])).code).toBe(0);
  const input = (n: number, text: string) => fixture(note(n, text) + "\n\n" +
    Array.from({ length: 12 }, (_, index) => `Evidence ${index + 1}.`).join("\n"));
  const a = ["narrow", file, "2", "--note-file", input(7, "First")];
  const b = ["narrow", file, "2", "--note-file", input(8, "Second")];
  const [ta, tb] = [await preview(a), await preview(b)];
  expect(tb).toContain("-r3-");
  expect((await apply(a, ta)).code).toBe(0);
  const saved = readFileSync(file);
  expect((await apply(b, tb)).code).toBe(4);
  expect(readFileSync(file)).toEqual(saved);
});

test("note-only narrow uses the shared tail proof when no criteria exist", async () => {
  const original = canonical.replace(`${criterion}\n`, "");
  const file = fixture(original);
  const a = command(file, 7, "First");
  const b = command(file, 8, "Second");
  const [ta, tb] = [await preview(a), await preview(b)];
  expect(tb).toContain("-r3-");
  expect((await apply(a, ta)).code).toBe(0);
  expect((await apply(b, tb)).code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(original.replace("\n\n### Issue 3:",
    `\n\n${note(7, "First")} <!-- issuemd:seq 1 2026-12-15 -->\n\n${note(8, "Second")} <!-- issuemd:seq 2 2026-12-15 -->\n\n### Issue 3:`));
});

for (const change of ["independent review", "criteria edit"] as const) {
  test(`the last source CAS handles a concurrent ${change}`, async () => {
    const file = fixture(canonical);
    const args = command(file, 8, "Pending");
    const token = await preview(args);
    const raced = canonical.replace(criterion, change === "independent review"
      ? `\n${note(7, "Concurrent")} <!-- issuemd:seq 1 2026-12-15 -->\n\n${criterion}`
      : `${criterion}已变更。`);
    const hook = __setTestHook((stage) => {
      if (stage === "reviewed-local-before-write" && readFileSync(file, "utf8") === canonical) writeFileSync(file, raced);
    });
    try {
      const result = await apply(args, token);
      if (change === "independent review") {
        expect(result.code).toBe(0);
        expect(JSON.parse(result.stdout).roundSeq).toBe(2);
        expect(readFileSync(file, "utf8")).toBe(raced.replace(criterion,
          `${note(8, "Pending")} <!-- issuemd:seq 2 2026-12-15 -->\n\n${criterion}`));
      } else {
        expect(result.code).toBe(4);
        expect(readFileSync(file, "utf8")).toBe(raced);
      }
    } finally {
      __setTestHook(hook);
    }
  });
}
