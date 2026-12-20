/**
 * Round 11 §3 (#426, D5): a heading is its role in either spelling, in any
 * ledger; a second heading of a role, however spelled, is E112.
 */
import { expect, test } from "bun:test";
import { checkParsedLedger } from "../../src/ledger-check.js";
import { parseLedger } from "../../src/ledger.js";
import { starterLines } from "../../src/start-ledger.js";
import { EN_VOCABULARY, ZH_VOCABULARY, type SectionRole } from "../../src/vocabulary.js";

const en = `${starterLines("en").join("\n")}\n`;
const zh = `${starterLines("zh").join("\n")}\n`;
const ROLES: SectionRole[] = ["guide", "statuses", "index", "closed", "body", "appendix"];
const e112 = (src: string) => checkParsedLedger(parseLedger(src), "x.md").errors.filter(({ code }) => code === "E112");

test("an English ledger's Chinese heading of a role it already has is a duplicate", () => {
  for (const role of ROLES.filter((role) => role !== "appendix")) {
    const errors = e112(`${en}\n## ${ZH_VOCABULARY.sectionTitles[role]}\n\ntext\n`);
    expect(errors.map(({ message }) => message), role).toEqual([`Duplicate section: ${ZH_VOCABULARY.sectionTitles[role]} (same role as ${EN_VOCABULARY.sectionTitles[role]} at L${en.split("\n").indexOf(`## ${EN_VOCABULARY.sectionTitles[role]}`) + 1})`]);
  }
});

test("an English ledger's 附录 next to its Appendix is W266, the duplicate appendix", () => {
  const { warnings } = checkParsedLedger(parseLedger(`${en}\n## 附录\n\ntext\n`), "x.md");
  expect(warnings.filter(({ code }) => code === "W266")).toHaveLength(2);
});

test("a second index with rows is a duplicate section, not an unread table", () => {
  const { errors } = checkParsedLedger(parseLedger(`${en}\n## 索引\n\n| # | Status | P | Summary |\n|---|---|---|---|\n| 9 | Open | P2 | Stray |\n`), "x.md");
  expect(errors.some(({ code, message }) => code === "E112" && message.startsWith("Duplicate section: 索引"))).toBe(true);
  expect(errors.some(({ message }) => message.includes("outside Index/Closed"))).toBe(false);
  expect(errors.find(({ code }) => code === "E124")?.message).toStartWith("issue row under the duplicate '## 索引' (E112) is not read; run 'issuemd adopt ");
});

test("a Chinese ledger's English heading is that role", () => {
  expect(e112(`${zh}\n## Details\n\ntext\n`).map(({ message }) => message)).toEqual([expect.stringMatching(/^Duplicate section: Details \(same role as 正文 at L\d+\)$/)]);
  const appendix = parseLedger(zh.replace("## 附录", "## Appendix")).sections.find(({ title }) => title === "Appendix");
  expect(appendix?.role).toBe("appendix");
  expect(e112(zh.replace("## 附录", "## Appendix"))).toEqual([]);
});
