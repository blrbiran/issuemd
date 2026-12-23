/**
 * Round 12 §3 (#426 criterion 3): one role, one section. adopt merges every
 * later H2 of a role into the first, in either spelling, on the early path
 * and through a full conversion alike; the status section stays a refusal.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir } from "../kit.js";

async function ledger(edit: (text: string) => string, title = "Base") {
  const path = join(tempDir("issuemd-merge-sections-"), "l.md");
  expect((await run(["new", path, "--title", title, "--criteria", "Ok", "--create"])).code).toBe(0);
  writeFileSync(path, edit(readFileSync(path, "utf8")));
  return path;
}
const appendLines = (...lines: string[]) => (text: string) => `${text.trimEnd()}\n\n${lines.join("\n")}\n`;

async function adopted(path: string) {
  const preview = await run(["adopt", path, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run(["adopt", path]);
  expect(applied.code, applied.stderr).toBe(0);
  const checked = await run(["check", path, "--strict", "--json"]);
  expect(checked.code, checked.stdout).toBe(0);
  return { report: JSON.parse(preview.stdout).report as string, text: readFileSync(path, "utf8") };
}

test("an English ledger with a second, Chinese-spelled appendix: adopt merges it instead of calling the ledger canonical", async () => {
  const path = await ledger(appendLines("## 附录", "", "text"));
  const { report, text } = await adopted(path);
  expect(report).toContain("merged duplicate sections: ## 附录 (L64) into ## Appendix (L62)");
  expect(report).not.toContain("already a canonical ledger");
  expect(text.match(/^## (?:Appendix|附录)$/gmu)).toEqual(["## Appendix"]);
  expect(text.trimEnd().endsWith("## Appendix\n\ntext")).toBe(true);
});

test("two same-spelled appendices keep both texts, in order, under the first", async () => {
  const path = await ledger((text) => text.replace("## Appendix\n", "## Appendix\n\nfirst note\n") + "\n## Appendix\n\nsecond note\n");
  const { text } = await adopted(path);
  expect(text.match(/^## Appendix$/gmu)).toHaveLength(1);
  expect(text).toMatch(/## Appendix\n\nfirst note\n\nsecond note\n$/u);
});

test("a duplicate appendix next to another error goes through the conversion without losing its text", async () => {
  const path = await ledger((text) => `${text.trimEnd()}\n\napp1 text\n\n## 附录\n\napp2 text\n\n## Index\n\n| # | Status | Priority | Summary | Criteria |\n|---|---|---|---|---|\n| 2 | Open | P2 | Two | ok |\n`);
  const { text } = await adopted(path);
  expect(text).toContain("app1 text");
  expect(text).toContain("app2 text");
  expect(text.match(/^## (?:Appendix|附录)$/gmu)).toEqual(["## Appendix"]);
});

test("a second Details or How to use section with text is merged, not refused as lost", async () => {
  for (const heading of ["Details", "正文", "How to use", "怎么用"]) {
    const path = await ledger(appendLines(`## ${heading}`, "", "some text"));
    const { text } = await adopted(path);
    expect(text, heading).toContain("some text");
  }
});

test("two status sections stay a refusal: they are an ambiguous vocabulary", async () => {
  const path = await ledger(appendLines("## 状态口径", "", "some text"));
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("duplicate ## 状态口径 section");
});

test("a moved section that ends inside an open fence is refused, nothing merged", async () => {
  const path = await ledger(appendLines("## Details", "", "~~~", "open"));
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("ends inside an unclosed code fence");
});

test("the moved appendix's issuemd marker goes; the first appendix decides whether issuemd made it", async () => {
  const path = await ledger(appendLines("## 附录", "<!-- issuemd:appendix:auto -->", "", "kept text"));
  const { text } = await adopted(path);
  expect(text).not.toContain("<!-- issuemd:appendix:auto -->");
  expect(text).toContain("kept text");
});

test.skipIf(!archiveWrites)("a close note in the appendix survives the merge (the planner proves it on the merged ledger)", async () => {
  const path = await ledger((text) => text);
  expect((await run(["close", path, "1"])).code).toBe(0);
  expect((await run(["close", path, "1", "--note", "Verified in production"])).code).toBe(0);
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n## 附录\n\n### Later notes\n\nlater notes\n`);
  const { text } = await adopted(path);
  expect(text).toContain("later notes");
  const shown = await run(["show", path, "1"]);
  expect(shown.stdout).toContain("Verified in production");
});

test("the report's source lines are the user's own lines after a merge", async () => {
  const path = await ledger((text) => text
    .replace("<!-- issuemd:high-water: 1 -->\n", "<!-- issuemd:high-water: 1 -->\n\n## How to use\n\nintro text\n")
    .replace("### Issue 1: Base\n", "### Issue 1: Base (3)\n"));
  const result = await run(["adopt", path, "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  const { report } = JSON.parse(result.stdout);
  expect(report).toContain("merged duplicate sections: ## How to use (L11) into ## How to use (L7)");
  const line = Number(/source L(\d+) #1/u.exec(report)?.[1]);
  expect(readFileSync(path, "utf8").split("\n")[line - 1]).toBe("### Issue 1: Base (3)");
});

test.skipIf(!archiveWrites)("adopt on a canonical ledger says how many --strict warnings remain instead of 'already canonical'", async () => {
  const path = await ledger((text) => text);
  expect((await run(["close", path, "1"])).code).toBe(0);
  expect((await run(["close", path, "1", "--note", "Verified"])).code).toBe(0);
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\nstray text\n`);
  const result = await run(["adopt", path, "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  const { report } = JSON.parse(result.stdout);
  expect(report).toContain("the structure is canonical (check: 0 errors); nothing to convert");
  expect(report).toMatch(/1 warning\(s\) remain that fail --strict and adopt does not fix; see issuemd check /u);
  expect(report).not.toContain("\uE000");
  const reportFile = join(path, "..", "adopt-report.txt");
  expect((await run(["adopt", path, "--dry-run", "--report", reportFile])).code).toBe(0);
  expect(readFileSync(reportFile, "utf8")).toContain(`see issuemd check ${path}`);
});

test("check points a duplicate section at adopt; a duplicate status section gets no such step", async () => {
  const dupIndex = await ledger(appendLines("## 索引", "", "text"));
  const index = JSON.parse((await run(["check", dupIndex, "--json"])).stdout);
  expect(index.diagnostics.errors.find((e: { code: string }) => e.code === "E112").next).toContain("issuemd adopt");
  const dupAppendix = await ledger(appendLines("## 附录", "", "text"));
  const appendix = JSON.parse((await run(["check", dupAppendix, "--json"])).stdout);
  for (const warning of appendix.diagnostics.warnings.filter((w: { code: string }) => w.code === "W266")) expect(warning.next).toContain("issuemd adopt");
  const dupStatuses = await ledger(appendLines("## 状态口径", "", "text"));
  const statuses = JSON.parse((await run(["check", dupStatuses, "--json"])).stdout);
  const duplicate = [...statuses.diagnostics.errors, ...statuses.diagnostics.warnings].find((e: { message: string }) => /Duplicate section: 状态口径/u.test(e.message));
  expect(duplicate?.next).toBeUndefined();
});

test.skipIf(!archiveWrites)("a write that needs the appendix refuses two of them with the merge as its next step", async () => {
  const path = await ledger(appendLines("## 附录", "", "text"));
  const body = join(path, "..", "body.md");
  writeFileSync(body, "**Symptom**: x\n\n**Acceptance criteria**: Ok\n");
  expect((await run(["body", path, "1", "--body-file", body])).code).toBe(0);
  const close = await run(["close", path, "1", "--dry-run"]);
  expect(close.code).not.toBe(0);
  expect(close.stderr).toContain("W266");
  expect(close.stderr).toContain("preview the merge with issuemd adopt");
});

test("a heading a comment hides is not merged: the visible appendix stays (code review I-1)", async () => {
  const path = await ledger((text) => text.replace("## Closed\n", "<!--\n## Appendix\n\nold draft\n-->\n\n## Closed\n"));
  const result = await run(["adopt", path, "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).report).not.toContain("merged duplicate sections");
  const after = await run(["adopt", path]);
  expect(after.code, after.stderr).toBe(0);
  // The hidden one stays in its comment; the visible one is still the last section.
  const text = readFileSync(path, "utf8");
  expect(text).toContain("<!--\n## Appendix\n\nold draft\n-->");
  expect(text.lastIndexOf("\n## Appendix\n")).toBeGreaterThan(text.indexOf("\n## Details\n"));
});

test("moved text never touches the next heading: no new W292 from the seam (code review I-2)", async () => {
  const path = await ledger((text) => text.replace("**Acceptance criteria**: Ok\n\n## Appendix", "**Acceptance criteria**: Ok\n## Appendix") + "\n## Details\n\n<div>\nextra\n</div>\n");
  const before = JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.filter((w: { code: string }) => w.code === "W292").length;
  expect((await run(["adopt", path])).code).toBe(0);
  const after = JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.filter((w: { code: string }) => w.code === "W292").length;
  expect(after).toBeLessThanOrEqual(before);
  expect(readFileSync(path, "utf8")).toContain("</div>\n\n## Appendix");
});
