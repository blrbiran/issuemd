import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-review-regression-");

function fixture(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

async function bodyLedger(name: string, text: string): Promise<string> {
  const ledger = fixture(`${name}.md`, canonical);
  const body = fixture(`${name}.body`, text);
  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  return ledger;
}

test("an inline-code HTML comment opener does not hide a valid archive end marker", async () => {
  const ledger = await bodyLedger("inline-comment-token", "**现象**：literal `<!--` token\n\nd0adbee\n\n**验收判据**：works\n");
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);

  const report = JSON.parse((await run(["check", ledger, "--json"])).stdout);

  expect(report.warnings.filter((warning: { code: string }) => warning.code === "W202")).toEqual([]);
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.body.text).toContain("d0adbee");
});

test("a comment ending mid-line does not hide later archive payload boundaries", async () => {
  const ledger = await bodyLedger("comment-inline-close", "**现象**：before\n\n<!--\ncomment content -->\n\nd0adbee\n\n**验收判据**：works\n");
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  const report = JSON.parse((await run(["check", ledger, "--json"])).stdout);

  expect(shown.body?.text).toContain("d0adbee");
  expect(report.warnings.filter((warning: { code: string }) => warning.code === "W202")).toEqual([]);
});

test("close --keep-body leaves an end marker visible after raw HTML", async () => {
  const ledger = await bodyLedger("archive-html-ending", "**现象**：evidence\n\n**验收判据**：works\n\n<div>\ninside\n</div>");
  const before = readFileSync(ledger, "utf8");
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);

  expect(shown.body?.archived).toBe(true);
  expect(shown.body.text).toContain("</div>");
  expect((await run(["reopen", ledger, "2"])).code).toBe(0);
  expect(readFileSync(ledger, "utf8")).toBe(before);
});

test("inline comment syntax inside a multiline code span does not hide criteria or archive boundaries", async () => {
  const ledger = await bodyLedger("comment-inside-multiline-code", "**现象**：Example `before\n<!--\nd0adbee\nafter`\n\n**验收判据**：works\n");
  const open = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(open.criteria).toBe("works");
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);

  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);

  expect(shown.body?.archived).toBe(true);
  expect(shown.body.text).toContain("d0adbee");
});

test("escaped HTML comment openers remain visible prose", async () => {
  const ledger = await bodyLedger("escaped-comment-opener", "**现象**：literal \\<!-- marker\n\n**验收判据**：works\n");
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.criteria).toBe("works");

  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
  const archived = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(archived.body?.archived).toBe(true);
  expect(archived.body.text).toContain("\\<!-- marker");
});

test("v3 close/reopen preserves leading and trailing blank payload records", async () => {
  const issueHeading = "### Issue 2: 侧栏宽度不可调";
  const source = canonical
    .replace("**现象**：侧栏固定 240px，无法拖拽。", "\n\n**现象**：侧栏固定 240px，无法拖拽。")
    .replace("**验收判据**：重启后保持上次宽度。\n\n### Issue 3:", "**验收判据**：重启后保持上次宽度。\n  \n\n### Issue 3:");
  const ledger = fixture("v3-edge-roundtrip.md", source);
  const lines = source.split("\n");
  const heading = lines.indexOf(issueHeading);
  const next = lines.findIndex((line, index) => index > heading && line.startsWith("### Issue 3:"));
  const expectedPayload = lines.slice(heading + 1, next);
  const closed = await run(["close", ledger, "2", "--keep-body"]);
  expect(closed.code).toBe(0);
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.body.lineCount).toBe(expectedPayload.length);

  const reopened = await run(["reopen", ledger, "2"]);

  expect(reopened.code).toBe(0);
  expect(readFileSync(ledger, "utf8")).toBe(source);
});

test("close/reopen keeps W201 bytes equal at and above the v3 payload limit", async () => {
  const basePayload = ["", "**现象**：", "**验收判据**：works", ""];
  const targetSizes = [20_480, 20_481] as const;
  for (const targetBytes of targetSizes) {
    const fixedBytes = Buffer.byteLength(basePayload.join("\n"));
    const filler = "x".repeat(targetBytes - fixedBytes);
    const payload = ["", `**现象**：${filler}`, "**验收判据**：works", ""];
    expect(Buffer.byteLength(payload.join("\n"))).toBe(targetBytes);

    const lines = canonical.replace("# Demo Issue 台账\n", "# Demo Issue 台账\n\n<!-- issuemd:limits: body-bytes=20480 body-lines=300 -->\n").split("\n");
    const heading = lines.findIndex((line) => line.startsWith("### Issue 2:"));
    const next = lines.findIndex((line, index) => index > heading && line.startsWith("### Issue 3:"));
    const source = [...lines.slice(0, heading), lines[heading]!, ...payload, ...lines.slice(next)].join("\n");
    const ledger = fixture(`v3-threshold-${targetBytes}.md`, source);

    const before = JSON.parse((await run(["check", ledger, "--json"])).stdout);
    const beforeW201 = before.warnings.filter((warning: { code: string; id?: string }) => warning.code === "W201" && warning.id === "2");
    expect(beforeW201).toHaveLength(targetBytes > 20_480 ? 1 : 0);

    expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
    const after = JSON.parse((await run(["check", ledger, "--json"])).stdout);
    const afterW201 = after.warnings.filter((warning: { code: string; id?: string }) => warning.code === "W201" && warning.id === "2");
    expect(afterW201).toHaveLength(beforeW201.length);
    if (afterW201.length) expect(afterW201[0].message).toContain(`${targetBytes} UTF-8 bytes`);
    expect((await run(["check", ledger, "--strict"])).code).toBe(0);

    expect((await run(["reopen", ledger, "2"])).code).toBe(0);
    expect(readFileSync(ledger, "utf8")).toBe(source);
  }
});

test("close stores literal archive marker text in a counted v3 payload", async () => {
  const ledger = fixture("v3-marker-payload.md", canonical);
  const body = fixture("v3-marker-payload.body", [
    "**现象**：marker literal",
    "<!-- issuemd:kept-body:end -->",
    "<!-- issuemd:kept-body:lines:0 -->",
    "",
    "**验收判据**：works",
  ].join("\n"));

  expect((await run(["body", ledger, "2", "--body-file", body])).code).toBe(0);
  const openLines = readFileSync(ledger, "utf8").split("\n");
  const issueStart = openLines.findIndex((line) => line.startsWith("### Issue 2:"));
  const nextIssue = openLines.findIndex((line, index) => index > issueStart && line.startsWith("### Issue 3:"));
  const payloadCount = nextIssue - issueStart - 1;
  expect((await run(["close", ledger, "2", "--keep-body"])).code).toBe(0);
  const shown = JSON.parse((await run(["show", ledger, "2", "--json"])).stdout);
  expect(shown.body?.lineCount).toBe(payloadCount);
  expect(shown.body.content).toContain("<!-- issuemd:kept-body:end -->");
  expect(readFileSync(ledger, "utf8")).toContain(`<!-- issuemd:kept-body:lines:${payloadCount} -->`);
});

test("sync --fix-hashes handles thousands of safe link ranges without quadratic growth", async () => {
  const links = Array.from({ length: 6000 }, (_, index) => `[x${index}](target-${index})`).join(" ");
  const ledger = await bodyLedger("many-safe-links", `**现象**：${links}\n\n**验收判据**：works\n`);
  const start = performance.now();

  const result = await run(["sync", ledger, "--fix-hashes"]);

  expect(result.code).toBe(0);
  expect(result.stdout).toBe("(no changes)\n");
  expect(performance.now() - start).toBeLessThan(1500);
});
