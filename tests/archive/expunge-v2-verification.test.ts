import { expect, test } from "bun:test";
import { linkSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { inspectSerializedExport, routeProof } from "../../src/expunge-proof.js";

import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const fixture = writerInDirs(tempDir("issuemd-expunge-v2-verify-"));
const header = "| # | 状态 | P | 摘要 | 验收判据 |\n| --- | --- | --- | --- | --- |";
const row = "| 8b | 已修 | P1 | original row | proof |";
const details = "真实细节\nsecond line";
// Independent domain-separated and length-framed digest vector (the program under test does not write this fixture).
const digest = "b87700a6ca08a99ca74ac00d42c572dfa29a49b0a7b1be0204c0aabffc7aeea2";
const exported = `# Expunged rows from x.md\n\n${header}\n${row}\n\n## Attachments of #8b\n\n\`\`\`\n${details}\n\`\`\`\n`;
const fixtureWith = (data?: string) => {
  const file = fixture(`<!-- issuemd:expunged: 8b -->\n<!-- issuemd:expunged-proof-required:v2 8b -->\n<!-- issuemd:expunged-to:v2 owner="x.md" path="cold.md" count=1 proofs="8b:${digest}" -->\n${canonical}`);
  if (data !== undefined) writeFileSync(file.replace(/x\.md$/u, "cold.md"), data);
  return file;
};

const check = async (file: string) => {
  const result = await run(["check", file, "--strict", "--json"]);
  return { code: result.code, data: JSON.parse(result.stdout) };
};

test("a verified existing v2 proof ledger accepts another proved export row", async () => {
  const physicalHeader = ["| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|"] as const;
  const file = fixtureWith(exported.replace(header, physicalHeader.join("\n")));
  const target = file.replace(/x\.md$/u, "cold.md");
  writeFileSync(file, readFileSync(file, "utf8").replace(digest, routeProof("x.md", "cold.md", "8b", physicalHeader, row,
    [{ kind: "inline", lines: details.split("\n") }])));
  const result = await run(["expunge", file, "1", "--to", target, "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toContain("expunged-to:v2");
});

test("the independently generated digest verifies in check and admits a cold search hit", async () => {
  const file = fixtureWith(exported);
  expect(await check(file)).toMatchObject({ code: 0, data: { expunged: [{ path: "cold.md", proofs: [{ id: "8b", state: "verified" }] }] } });
  const search = JSON.parse((await run(["find", file, "真实细节", "--include-expunged", "--json"])).stdout);
  expect(search.matches).toMatchObject([{ id: "8b", where: "expunge", text: "真实细节" }]);
  expect(search.scope.complete).toBe(true);
});

for (const [description, bytes] of [
  ["same-size row replacement", exported.replace("original row", "modified row")],
  ["same-size attachment replacement", exported.replace("second line", "second Line")],
  ["late duplicate attachment", exported + "\n" + exported.slice(exported.indexOf("## Attachments"))],
  ["truncated attachment", exported.slice(0, -4)],
  ["missing row", exported.replace(row + "\n", "")],
  ["different physical owner", exported.replace("from x.md", "from y.md")],
  ["a frame-looking delimiter inside the selected chunk", exported.replace(details, `${details}\n\`\`\`issuemd-archive-frame-v2`)],
  ["missing target", undefined],
] as const) {
  test(`${description} fails strict and withholds provisional hits`, async () => {
    const file = fixtureWith(bytes);
    const { code, data } = await check(file);
    expect(code).toBe(3);
    expect(data.diagnostics.errors).toEqual([]);
    expect(data.diagnostics.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W291", file: "cold.md", ids: ["8b"] })]));
    const search = JSON.parse((await run(["find", file, "真实细节", "--include-expunged", "--json"])).stdout);
    expect(search.matches).toEqual([]);
    expect(search.scope.complete).toBe(false);
  });
}

test("search bounds position expansion of a valid one-line hit", async () => {
  const text = "q".repeat(260_000);
  const file = fixtureWith();
  const attached = `# Expunged rows from x.md\n\n${header}\n${row}\n\n## Attachments of #8b\n\n\`\`\`\n${text}\n\`\`\`\n`;
  writeFileSync(file, `<!-- issuemd:expunged: 8b -->\n<!-- issuemd:expunged-proof-required:v2 8b -->\n<!-- issuemd:expunged-to:v2 owner="x.md" path="cold.md" count=1 proofs="8b:${routeProof("x.md", "cold.md", "8b", header.split("\n") as [string, string], row, [{ kind: "inline", lines: [text] }])}" -->\n${canonical}`);
  writeFileSync(file.replace(/x\.md$/u, "cold.md"), attached);
  expect((await check(file)).code).toBe(0);
  const result = JSON.parse((await run(["find", file, "q", "--include-expunged", "--json"])).stdout);
  expect(result.matches.some((hit: { where: string }) => hit.where === "expunge")).toBe(false);
  expect(result.scope.complete).toBe(false);
});

for (const aliasKind of ["parent path", "hard link"] as const) {
test(`a legacy ${aliasKind} alias cannot bypass the checked v2 reader on the same target`, async () => {
  const file = fixtureWith();
  const alias = aliasKind === "hard link" ? "legacy.md" : `../${basename(dirname(file))}/cold.md`;
  const legacy = `<!-- issuemd:expunged-to: 9b path="${alias}" -->\n`;
  writeFileSync(file, legacy + `<!-- issuemd:expunged: 8b,9b -->\n<!-- issuemd:expunged-proof-required:v2 8b -->\n<!-- issuemd:expunged-to:v2 owner="x.md" path="cold.md" count=1 proofs="8b:${digest}" -->\n${canonical}`);
  const target = file.replace(/x\.md$/u, "cold.md");
  writeFileSync(target, exported.replace(row, `${row}\n| 9b | 已修 | P1 | legacy alias evidence | proof |`) + "\nUnexpected tail.\n");
  if (aliasKind === "hard link") linkSync(target, file.replace(/x\.md$/u, alias));
  const result = JSON.parse((await run(["find", file, "legacy alias evidence", "--include-expunged", "--json"])).stdout);
  expect(result.matches).toEqual([]);
  expect(result.scope.expungeTargets).toHaveLength(1);
});
}

for (const evidence of [
  "<!-- issuemd:archived kind=criteria key=8b sha256=0123456789abcdef -->",
  "**原样证据**： [移动证据](#issuemd-evidence-8b)",
  "> 外移内容已丢失：kind=body key=8b sha256=0123456789abcdef（失踪）",
]) {
  test(`byte proof of incomplete evidence cannot verify: ${evidence}`, () => {
    const sha256 = routeProof("x.md", "cold.md", "8b", header.split("\n") as [string, string], row, [{ kind: "inline", lines: [evidence] }]);
    const raw = Buffer.from(exported.replace(details, evidence));
    const read = inspectSerializedExport(raw, { owner: "x.md", routes: [{ id: "8b", owner: "x.md", path: "cold.md", line: 1, sha256 }], match: (line) => line === evidence });
    expect(read.proofs).toMatchObject([{ id: "8b", state: "damaged" }]);
    expect(read.hits).toEqual([]);
  });
}

test("an evidence anchor requires a genuine visible heading and payload", () => {
  const link = "**原样证据**： [移动证据](#issuemd-evidence-8b)";
  const def = '<a id="issuemd-evidence-8b"></a>';
  const section = [def, "", "### Evidence from Issue #8b", "", "~~~", "woven evidence", "~~~"];
  const inspect = (lines: string[]) => {
    const layout = [link, "", ...lines];
    const sha256 = routeProof("x.md", "cold.md", "8b", header.split("\n") as [string, string], row, [{ kind: "inline", lines: layout }]);
    return inspectSerializedExport(Buffer.from(exported.replace(details, layout.join("\n"))), { owner: "x.md", routes: [{ id: "8b", owner: "x.md", path: "cold.md", line: 1, sha256 }] });
  };
  expect(inspect(section).proofs).toEqual([{ id: "8b", state: "verified" }]);
  expect(inspect([def]).proofs).toMatchObject([{ id: "8b", state: "damaged" }]);
  expect(inspect(["<textarea>", ...section, "</textarea>"]).proofs).toMatchObject([{ id: "8b", state: "damaged" }]);
});

test("one physically identical verified frame appears once in combined search", async () => {
  const text = "Only one evidence hit";
  const frame = serializeArchiveFrame({ kind: "criteria", key: "8b", date: "2026-12-15", payload: [text] });
  const proof = routeProof("x.md", "cold.md", "8b", header.split("\n") as [string, string], row, [{ kind: "frame", lines: frame }]);
  const file = fixtureWith();
  writeFileSync(file, `<!-- issuemd:expunged: 8b -->\n<!-- issuemd:expunged-proof-required:v2 8b -->\n<!-- issuemd:expunged-to:v2 owner="x.md" path="cold.md" count=1 proofs="8b:${proof}" -->\n${canonical}`);
  writeFileSync(file.replace(/x\.md$/u, "cold.md"), `# Expunged rows from x.md\n\n${header}\n${row}\n\n## Attachments of #8b\n\n\`\`\`issuemd-archive-frame-v2\n${frame.join("\n")}\n\`\`\`\n`);
  writeFileSync(file.replace(/x\.md$/u, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...frame, ""].join("\n"));
  const result = JSON.parse((await run(["find", file, text, "--include-expunged", "--json"])).stdout);
  expect(result.matches).toMatchObject([{ id: "8b", where: "archive-file", text }]);
  expect(result.scope.expungeTargets).toMatchObject([{ status: "searched", matches: 0 }]);
});

test("a target with an over-budget physical line stays incomplete and withholds prior hits", async () => {
  const file = fixtureWith(exported + "\n" + "x".repeat(1024 * 1024 + 1) + "\n");
  const result = await check(file);
  expect(result.code).toBe(3);
  expect(result.data.diagnostics.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W291" })]));
  const search = JSON.parse((await run(["find", file, "真实细节", "--include-expunged", "--json"])).stdout);
  expect(search.matches).toEqual([]);
  expect(search.scope.complete).toBe(false);
});
