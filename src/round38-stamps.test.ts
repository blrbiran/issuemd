import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { isSeqStampComment, maxStampSeq, parseStamp, stampLine, stripSeqStamp } from "./round-stamps.js";

// Round 38 round-order stamps (spec §4.1, §8 R4/R5, §9).
// A stamp is ` <!-- issuemd:seq N YYYY-MM-DD -->` at the end of a label line.

const STAMP = "<!-- issuemd:seq 7 2026-12-02 -->";

test("parseStamp reads only a trailing stamp in the exact grammar", () => {
  expect(parseStamp(`**复测记录** ${STAMP}`)).toEqual({ seq: 7, date: "2026-12-02" });
  expect(parseStamp(`**复测记录**：结论一句 <!-- issuemd:seq 12 2026-01-31 -->`)).toEqual({ seq: 12, date: "2026-01-31" });
  expect(parseStamp("**a** <!-- issuemd:seq 0 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 07 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq x 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a**<!-- issuemd:seq 7 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!--issuemd:seq 7 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 7 2026-12-2 -->")).toBeUndefined();
  expect(parseStamp(`**a** ${STAMP} tail`)).toBeUndefined();
  expect(parseStamp(`**a** ${STAMP} `)).toBeUndefined();
  expect(parseStamp("**a**")).toBeUndefined();
});

test("parseStamp rejects impossible dates and caps N at 999999999", () => {
  expect(parseStamp("**a** <!-- issuemd:seq 1 2026-00-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 1 2026-13-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 1 2026-12-00 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 1 2026-12-32 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 1 2026-01-31 -->")).toEqual({ seq: 1, date: "2026-01-31" });
  expect(parseStamp("**a** <!-- issuemd:seq 999999999 2026-12-02 -->")).toEqual({ seq: 999999999, date: "2026-12-02" });
  expect(parseStamp("**a** <!-- issuemd:seq 1000000000 2026-12-02 -->")).toBeUndefined();
  expect(isSeqStampComment("<!-- issuemd:seq 1 2026-13-02 -->")).toBe(false);
  expect(isSeqStampComment("<!-- issuemd:seq 1000000000 2026-12-02 -->")).toBe(false);
  expect(stripSeqStamp("**a** <!-- issuemd:seq 1 2026-12-32 -->")).toBe("**a** <!-- issuemd:seq 1 2026-12-32 -->");
});

test("stripSeqStamp removes a trailing stamp and its single leading space only", () => {
  expect(stripSeqStamp(`**复测记录** ${STAMP}`)).toBe("**复测记录**");
  expect(stripSeqStamp(`**a**：x  ${STAMP}`)).toBe("**a**：x ");
  expect(stripSeqStamp(`**a** ${STAMP} tail`)).toBe(`**a** ${STAMP} tail`);
  expect(stripSeqStamp("**a** <!-- issuemd:seq 0 2026-12-02 -->")).toBe("**a** <!-- issuemd:seq 0 2026-12-02 -->");
  expect(stripSeqStamp("plain")).toBe("plain");
});

test("stampLine appends a stamp that strips back to the original line", () => {
  const stamp = { seq: 3, date: "2026-12-02" };
  for (const line of ["**复测记录（2026-12-02）**", "**结论**：通过", "**a** `code` 尾", "**a** <!-- note --> 尾", "**a** \\`x"]) {
    const stamped = stampLine(line, stamp);
    expect(stamped).toBe(`${line} <!-- issuemd:seq 3 2026-12-02 -->`);
    expect(parseStamp(stamped!)).toEqual(stamp);
    expect(stripSeqStamp(stamped!)).toBe(line);
  }
});

test("stampLine refuses unsafe lines (R5) and already-stamped lines", () => {
  const stamp = { seq: 3, date: "2026-12-02" };
  expect(stampLine("**a** <!-- x", stamp)).toBeUndefined();
  expect(stampLine("**a** `x", stamp)).toBeUndefined();
  expect(stampLine("**a** ``x` y", stamp)).toBeUndefined();
  expect(stampLine("**a**  ", stamp)).toBeUndefined();
  expect(stampLine("**a**\\", stamp)).toBeUndefined();
  expect(stampLine(`**a** ${STAMP}`, stamp)).toBeUndefined();
});

test("maxStampSeq counts a stamp on a label line only (Part E item 3)", () => {
  // The second line continues a code span opened on the first; it is not a
  // label line, so its stamp is not a stamp (the tool never writes one there).
  expect(maxStampSeq(["**a** `x", "y` **b** <!-- issuemd:seq 9 2026-12-02 -->"])).toBe(0);
  expect(maxStampSeq(["**a**：`x", "**b**：y <!-- issuemd:seq 9 2026-12-02 -->"])).toBe(9);
});

test("isSeqStampComment matches only the seq stamp comment", () => {
  expect(isSeqStampComment(STAMP)).toBe(true);
  expect(isSeqStampComment("<!-- issuemd:seq 0 2026-12-02 -->")).toBe(false);
  expect(isSeqStampComment("<!-- issuemd:archived #3 body 0123456789abcdef -->")).toBe(false);
  expect(isSeqStampComment("<!-- issuemd:kept-body v3 -->")).toBe(false);
  expect(isSeqStampComment(`x ${STAMP}`)).toBe(false);
});

test("maxStampSeq ignores stamps inside fences and HTML comments", () => {
  const lines = [
    "### Issue 1: t",
    "",
    "**一** <!-- issuemd:seq 2 2026-12-01 -->",
    "",
    "```",
    "**引用** <!-- issuemd:seq 90 2026-12-02 -->",
    "```",
    "",
    "<!--",
    "**注释** <!-- issuemd:seq 80 2026-12-02 -->",
    "-->",
    "",
    "<!-- open",
    "still inside",
    "-->",
    "**二** <!-- issuemd:seq 5 2026-12-02 -->",
  ];
  expect(maxStampSeq(lines)).toBe(5);
  expect(maxStampSeq(["plain", "**a**"])).toBe(0);
  // Numbering may over-count but never under-count: on a label line, a stamp
  // swallowed by an earlier comment or code span still counts (a gap in N is
  // harmless). A prose line's stamp does not count (Part E item 3).
  expect(maxStampSeq(["**b**：x <!-- foo <!-- issuemd:seq 70 2026-12-02 -->"])).toBe(70);
  expect(maxStampSeq(["**b**：`x <!-- issuemd:seq 71 2026-12-02 -->"])).toBe(71);
  expect(maxStampSeq(["x <!-- foo **b** <!-- issuemd:seq 72 2026-12-02 -->"])).toBe(0);
  expect(maxStampSeq([])).toBe(0);
});

// Task 2: stamps are inert for label parsing and managed-content checks.

const tmp = mkdtempSync(join(tmpdir(), "issuemd-r38-stamps-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const put = (name: string, text: string) => { const p = join(tmp, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = put(`${++seq}.md`, template);
  const bodyFile = put(`b-${++seq}.md`, SEED);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  // `new --body-file` strips copied stamps; seed the stamped body in place.
  writeFileSync(path, readFileSync(path, "utf8").replace(SEED, body.endsWith("\n") ? body : `${body}\n`));
  return path;
}
const SEED = "SEED-BODY\n";
const stamped = (body: string) => body.replace(/^(\*\*第66轮复测\*\*|\*\*补充\*\*|\*\*结论一句\*\*：好)$/mu, "$1 <!-- issuemd:seq 3 2026-12-02 -->");
const unstamp = (text: string) => text.replaceAll(" <!-- issuemd:seq 3 2026-12-02 -->", "");

const roundBody = [
  "**现象**：p",
  "",
  "**验收判据**",
  "",
  "1. 甲",
  "",
  "**第66轮复测**",
  "",
  "复测通过。",
  "",
  "**它依赖 PATH 里有 node。**",
  "",
].join("\n");

test("T2 show --json reads a stamped label by name; sentenceLabels and criteriaItems unchanged", async () => {
  const plain = JSON.parse((await run(["show", await ledgerWith(roundBody), "1", "--json"])).stdout);
  const view = JSON.parse((await run(["show", await ledgerWith(stamped(roundBody)), "1", "--json"])).stdout);
  expect(Object.keys(view.labels)).toContain("第66轮复测");
  expect(Object.keys(view.labels)).toEqual(Object.keys(plain.labels));
  expect(Object.keys(view.labelBlocks)).toEqual(Object.keys(plain.labelBlocks));
  expect(view.sentenceLabels).toEqual(plain.sentenceLabels);
  expect(view.criteriaItems).toEqual(plain.criteriaItems);
  expect(view.criteriaItems).toEqual(["甲"]);
});

test("T2 show --label prints the stamped line verbatim", async () => {
  const path = await ledgerWith(stamped(roundBody));
  const shown = await run(["show", path, "1", "--label", "第66轮复测"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("**第66轮复测** <!-- issuemd:seq 3 2026-12-02 -->");
});

test("T2 body --drop-block drops a stamped block (a seq stamp is not managed data)", async () => {
  const path = await ledgerWith(stamped(roundBody));
  const args = ["body", path, "1", "--drop-block", "第66轮复测"];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const dropped = await run([...args, "--if-unchanged", preview.ifUnchanged]);
  expect(dropped.stderr).not.toContain("managed");
  expect(dropped.code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("第66轮复测");
  expect(text).not.toContain("issuemd:seq");
});

test("T2 body --drop-block still refuses other issuemd markers", async () => {
  const path = await ledgerWith(roundBody.replace("复测通过。", "复测通过。 <!-- issuemd:kept-body v3 -->"));
  const dropped = await run(["body", path, "1", "--drop-block", "第66轮复测", "--dry-run"]);
  expect(dropped.code).toBe(3);
  expect(dropped.stderr).toContain("issuemd marker");
  const both = await ledgerWith(stamped(roundBody).replace("复测通过。", "复测通过。 <!-- issuemd:kept-body v3 -->"));
  expect((await run(["body", both, "1", "--drop-block", "第66轮复测", "--dry-run"])).code).toBe(3);
});

test("T2 body --to-archive --block plans a stamped block", async () => {
  const path = await ledgerWith(stamped(roundBody));
  const before = readFileSync(path, "utf8");
  const plan = await run(["body", path, "1", "--to-archive", "--block", "第66轮复测", "--dry-run"]);
  expect(plan.stderr).not.toContain("issuemd marker");
  expect(plan.code).toBe(0);
  expect(plan.stdout).toContain("第66轮复测");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("T2 sync --merge-nearby merges a stamped criteria supplement like the unstamped one", async () => {
  const body = "**现象**：p\n\n**验收判据**\n\n1. a\n\n**追加判据**\n\n2. b\n";
  const plainPath = await ledgerWith(body);
  const stampedPath = await ledgerWith(body.replace("**追加判据**", "**追加判据** <!-- issuemd:seq 3 2026-12-02 -->"));
  expect(readFileSync(stampedPath, "utf8")).toContain("**追加判据** <!-- issuemd:seq 3 2026-12-02 -->");
  const plain = await run(["sync", plainPath, "--merge-nearby", "--json"]);
  const withStamp = await run(["sync", stampedPath, "--merge-nearby", "--json"]);
  expect(plain.code).toBe(0);
  expect(withStamp.stderr).not.toContain("markup");
  expect(withStamp.code).toBe(0);
  const report = (out: string) => JSON.parse(out).merged ?? JSON.parse(out);
  expect(JSON.stringify(report(withStamp.stdout)).replaceAll(stampedPath, "F").replace(/"snapshot(?:Before)?":"[0-9a-f]{16}"/gu, ""))
    .toBe(JSON.stringify(report(plain.stdout)).replaceAll(plainPath, "F").replace(/"snapshot(?:Before)?":"[0-9a-f]{16}"/gu, ""));
  // The supplement label (and its stamp) folds away; the files then agree.
  expect(readFileSync(stampedPath, "utf8")).toBe(readFileSync(plainPath, "utf8"));
  expect(readFileSync(plainPath, "utf8")).not.toContain("追加判据");
});

test("T2 raw-line label parsing strips the stamp (repeated criteria label)", async () => {
  // mergeNearbyCriteria reads a repeated **验收判据** label line raw through
  // parseLabelLine; without the stamp strip the stamp reads as inline text
  // after the colon and the merge refuses the copy as "not a plain list".
  const body = "**现象**：p\n\n**验收判据**\n\n- a\n\n**验收判据**：\n- b\n";
  const plainPath = await ledgerWith(body);
  const stampedPath = await ledgerWith(body.replace("**验收判据**：\n", "**验收判据**： <!-- issuemd:seq 3 2026-12-02 -->\n"));
  expect(readFileSync(stampedPath, "utf8")).toContain("**验收判据**： <!-- issuemd:seq 3 2026-12-02 -->");
  const plain = await run(["sync", plainPath, "--merge-nearby"]);
  const withStamp = await run(["sync", stampedPath, "--merge-nearby"]);
  expect(plain.code).toBe(0);
  expect(plain.stdout + plain.stderr).toContain("merged");
  expect(withStamp.stderr).not.toContain("not a plain list");
  expect(withStamp.code).toBe(0);
  expect(readFileSync(stampedPath, "utf8")).toBe(readFileSync(plainPath, "utf8"));
});
