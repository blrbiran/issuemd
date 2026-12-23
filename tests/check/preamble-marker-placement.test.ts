// Preamble markers (limits, high-water, skipped, expunged) go where their
// reader sees them (dogfood #399): never inside a raw HTML block the blank
// line before the first H2 closes. One rule: preambleInsertionLine.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";
import { payloadSha } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs } from "../kit.js";

const clean = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const withDiv = clean.replace("\n## 怎么用", "\n<div>\nraw block line\n</div>\n\n## 怎么用");
const fixture = writerInDirs(tempDir("issuemd-preamble-"), "l.md", withDiv);
const json = async (...argv: string[]) => JSON.parse((await run([...argv, "--json"])).stdout);

test("#399: limits written after a raw HTML preamble block take effect, and set/set/clear restores the bytes", async () => {
  const file = fixture();
  expect((await json("check", file)).diagnostics.warnings).toEqual([]);
  const original = readFileSync(file);
  expect((await run(["limits", file, "--body-bytes", "1000"])).code).toBe(0);
  expect((await json("check", file)).limits).toEqual({ bodyBytes: 1000, bodyLines: 300, source: "ledger" });
  expect((await run(["limits", file, "--body-lines", "50"])).code).toBe(0);
  expect((await json("check", file)).limits).toMatchObject({ bodyBytes: 1000, bodyLines: 50 });
  expect((await run(["limits", file, "--clear"])).code).toBe(0);
  expect(readFileSync(file)).toEqual(original);
});

test("#399: high-water and skipped markers land outside the block too", async () => {
  const file = fixture();
  expect((await run(["new", file, "--title", "jump", "--id", "23"])).code).toBe(0);
  const text = readFileSync(file, "utf8");
  expect(text).toContain("</div>\n\n<!-- issuemd:high-water: 23 -->\n<!-- issuemd:skipped: 21-22 -->\n## 怎么用");
  expect((await json("check", file)).diagnostics.warnings.map((w: { code: string }) => w.code)).toEqual(["W261"]);
});

test("#468: an apparent limits marker closing a previous comment is not a limit and is not edited", async () => {
  const hidden = "<!-- issuemd:limits: body-bytes=1 body-lines=1 -->";
  const text = clean.replace("\n## 怎么用", `\n> Example <!-- opens here\n${hidden}\n\n## 怎么用`);
  const file = fixture(text);
  expect((await json("check", file)).limits).toEqual({ bodyBytes: 20480, bodyLines: 300, source: "default" });
  const cleared = await run(["limits", file, "--clear", "--dry-run"]);
  expect(cleared.code).toBe(0);
  expect(cleared.stdout).toContain("(no changes)");
  expect((await run(["limits", file, "--body-bytes", "1000"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`> Example <!-- opens here\n${hidden}\n`);
  expect((await json("check", file)).limits).toEqual({ bodyBytes: 1000, bodyLines: 300, source: "ledger" });
});

test("#468: hidden high water protects the allocation floor without granting write authority", async () => {
  const example = "<div>\n<!-- issuemd:high-water: 900 -->\n</div>";
  const file = fixture(clean.replace("## 怎么用", `${example}\n\n## 怎么用`));
  expect(await json("new", file, "--title", "next entry")).toMatchObject({ ok: true, id: "901" });
  expect(readFileSync(file, "utf8")).toContain(`${example}\n\n<!-- issuemd:high-water: 901 -->`);
  expect(await json("new", file, "--title", "another entry")).toMatchObject({ ok: true, id: "902" });
  expect(readFileSync(file, "utf8")).toContain(example);
});

test("#468: an old marker in a list fence remains a reservation but cannot be rewritten", async () => {
  const example = "- ~~~\n  <!-- issuemd:high-water: 900 -->\n\n";
  const file = fixture(clean.replace("## 怎么用", `${example}## 怎么用`));
  expect(await json("new", file, "--title", "after literal")).toMatchObject({ ok: true, id: "901" });
  expect(readFileSync(file, "utf8")).toContain(example);
  expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:high-water: 901 -->");
});

test("#468: corrected structure cannot release the old preamble's high-water mark", async () => {
  const example = "<textarea>\n````\n</textarea>\n\n## Earlier heading\n\n````\n<!-- issuemd:high-water: 900 -->\n```\n````";
  const source = clean.replace("## 怎么用", `${example}\n\n## 怎么用`);
  const file = fixture(source);
  const preview = await json("new", file, "--title", "next", "--dry-run");
  expect(preview).toMatchObject({ ok: true, id: "901" });
  expect(preview.diff).not.toContain("-<!-- issuemd:high-water: 900 -->");
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("#468: hidden skips do not count against the independent marker capacity", async () => {
  const example = "<div>\n<!-- issuemd:skipped: 1000-100999 -->\n</div>";
  const file = fixture(clean.replace("## 怎么用", `${example}\n\n## 怎么用`));
  expect(await json("new", file, "--title", "jump", "--id", "22")).toMatchObject({ ok: true, id: "22" });
  expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:skipped: 21 -->");
  expect(readFileSync(file, "utf8")).toContain(example);
});

test("#468: hidden high water does not warn about a new explicit row below the floor", async () => {
  const example = "<div>\n<!-- issuemd:high-water: 900 -->\n<!-- issuemd:expunged: 2 -->\n</div>";
  const file = fixture(clean.replace("## 怎么用", `${example}\n\n## 怎么用`));
  const result = await json("new", file, "--title", "explicit entry", "--id", "21");
  expect(result).toMatchObject({ ok: true, id: "21" });
  expect(result.warnings.map(({ code }: { code: string }) => code)).not.toContain("W265");
  expect((await json("new", file, "--title", "automatic entry")).id).toBe("901");
});

test("#468: hidden skips protect automatic allocation without granting backfill", async () => {
  const example = "<div>\n<!-- issuemd:skipped: 21 -->\n</div>";
  const file = fixture(clean.replace("## 怎么用", `<!-- issuemd:skipped: 22 -->\n\n${example}\n\n## 怎么用`));
  expect((await run(["new", file, "--title", "claim", "--id", "21"])).stderr).toContain("hidden");
  expect(await json("new", file, "--title", "next entry")).toMatchObject({ ok: true, id: "23" });
  expect(await json("new", file, "--title", "known gap", "--id", "22")).toMatchObject({ ok: true, id: "22" });
  expect(readFileSync(file, "utf8")).toContain(example);
  expect(readFileSync(file, "utf8")).not.toContain("<!-- issuemd:skipped: 22 -->");
});

test.each([false, true])("#468: check and new explain the same hidden reclaim blocker (also standalone: %s)", async (both) => {
  const marker = "<!-- issuemd:skipped: 21 -->";
  const text = clean.replace("## 怎么用", `${both ? `${marker}\n\n` : ""}<div>\n${marker}\n</div>\n\n## 怎么用`)
    .replace("## 附录", "## 附录\n\nSee #21.\n");
  const file = fixture(text);
  const line = text.split("\n").lastIndexOf(marker) + 1;
  const warning = (await json("check", file)).diagnostics.warnings.find(({ code, id }: { code: string; id?: string }) => code === "W271" && id === "21");
  const refused = await json("new", file, "--id", "21", "--title", "Check history", "--dry-run");
  expect(refused.code).toBe(3);
  for (const message of [warning.message, refused.error]) {
    expect(message).toContain(`hidden preamble marker at L${line}`);
    expect(message).toContain("verify its history");
    expect(message).not.toContain("use new --id");
  }
  expect(readFileSync(file, "utf8")).toBe(text);
});

test("#468: standalone skip advice is a preview, and known missing evidence takes priority", async () => {
  const source = clean.replace("## 怎么用", "<!-- issuemd:skipped: 21 -->\n\n## 怎么用")
    .replace("## 附录", "## 附录\n\nSee #21.\n");
  const file = fixture(source);
  const warning = async (path: string) => (await json("check", path)).diagnostics.warnings.find(({ code, id }: { code: string; id?: string }) => code === "W271" && id === "21").message;
  expect(await warning(file)).toContain("--dry-run");
  expect(await json("new", file, "--id", "21", "--title", "Claim", "--dry-run")).toMatchObject({ code: 0, id: "21" });
  const incomplete = source.replace("## 附录", "## 附录\n\n### Issue 20: lost body\n\n<!-- issuemd:archived kind=body key=20 sha256=0123456789abcdef -->\n");
  const missing = fixture(incomplete);
  expect(await warning(missing)).toContain("archive history is incomplete");
  expect(await json("new", missing, "--id", "21", "--title", "Claim", "--dry-run")).toMatchObject({ code: 3 });
  expect(readFileSync(missing, "utf8")).toBe(incomplete);
});

test("#468: an owned skip cannot offer reclaim when an intact companion frame already owns the id", async () => {
  const source = clean.replace("## 怎么用", "<!-- issuemd:skipped: 21 -->\n\n## 怎么用")
    .replace("## 附录", "## 附录\n\nSee #21.\n");
  const file = fixture(source);
  const frame = serializeArchiveFrame({ kind: "body", key: "21", date: "2026-12-22", payload: ["### Issue 21: historical", "", "original"] });
  writeFileSync(join(dirname(file), "l.archive.md"), `${ARCHIVE_HEADER("l.md").join("\n")}\n\n${frame.join("\n")}\n`);
  const view = await json("check", file);
  const entry = view.diagnostics.warnings.find(({ code, id }: { code: string; id?: string }) => code === "W271" && id === "21");
  expect(entry.message).toContain("reserved by archived history");
  expect(entry.message).not.toContain("new --id");
  expect(await json("new", file, "--id", "21", "--title", "Claim", "--dry-run")).toMatchObject({ code: 2, error: expect.stringContaining("reserved by archived history") });
});

test("a skipped id cannot be reclaimed when a live closed record leads to missing nested evidence", async () => {
  const evidence = ["historical numbering evidence"];
  const pointer = (kind: string, payload: string[]) => `<!-- issuemd:archived kind=${kind} key=1 sha256=${payloadSha(payload).slice(0, 16)} -->`;
  const body = ["### Issue 1: history", "", pointer("evidence", evidence)];
  const record = [pointer("body", body)];
  const source = clean.replace("## 怎么用", "<!-- issuemd:skipped: 21 -->\n\n## 怎么用")
    .replace(/^(\| 1 \|.*) \|$/mu, `$1 ${pointer("record", record)} |`);
  const file = fixture(source);
  const frames = ([['body', body], ['record', record]] as const).map(([kind, payload]) =>
    serializeArchiveFrame({ kind, key: "1", date: "2026-12-22", payload }));
  writeFileSync(join(dirname(file), "l.archive.md"), [ARCHIVE_HEADER("l.md"), ...frames].map((frame) => frame.join("\n")).join("\n\n") + "\n");
  const refused = await json("new", file, "--id", "21", "--title", "claim", "--dry-run");
  expect(refused).toMatchObject({ code: 3, error: expect.stringContaining("unverifiable evidence") });
});

test.skipIf(!archiveWrites)("#468: a hidden retirement protects the exact ID while another issue is exported", async () => {
  const example = "<div>\n<!-- issuemd:expunged: 27b -->\n</div>";
  const file = fixture(clean.replace("## 怎么用", `${example}\n\n## 怎么用`));
  expect((await run(["new", file, "--title", "claim", "--id", "27b"])).stderr).toContain("was expunged");
  const { issues } = await json("list", file, "--closed");
  const id = String(issues.find((issue: { id: string }) => /^[0-9]+$/.test(issue.id))?.id);
  expect(id).not.toBe("undefined");
  const result = await json("expunge", file, id, "--dry-run");
  expect(result).toMatchObject({ ok: true });
  expect(result.diff).toContain(`+<!-- issuemd:expunged: ${id} -->`);
  expect(result.diff).not.toContain("-<!-- issuemd:expunged: 27b -->");
});

test.each([
  ["high-water", "W265"], ["skipped", "E133"], ["expunged", "E133"],
])("#468: a malformed hidden %s points to its source and explains the historical check", async (kind, code) => {
  const malformed = `<!-- issuemd:${kind}: example -->`;
  const source = clean.replace("## 怎么用", `<!-- issuemd:high-water: 20 -->\n\n<div>\n${malformed}\n</div>\n\n## 怎么用`);
  const file = fixture(source);
  const result = await json("check", file);
  const problems = [...result.diagnostics.errors, ...result.diagnostics.warnings].filter((entry) => entry.code === code);
  const line = source.split("\n").indexOf(malformed) + 1;
  expect(problems).toEqual(expect.arrayContaining([expect.objectContaining({
    line, message: expect.stringContaining(`hidden ${kind}`),
  })]));
  const refused = await run(["new", file, "--title", "do not allocate", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain(`L${line}`);
  expect(refused.stderr).toContain("fence a confirmed example");
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("#468: a standalone malformed skipped marker still gives format recovery", async () => {
  const file = fixture(clean.replace("## 怎么用", "<!-- issuemd:skipped: example -->\n\n## 怎么用"));
  const result = await run(["new", file, "--title", "do not allocate", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("write ascending ids and runs");
  expect(result.stderr).not.toContain("fence a confirmed example");
});

test("an ordinary preamble keeps the marker before the blank line, as before", async () => {
  const file = writerInDirs(tempDir("issuemd-preamble-plain-"), "l.md", clean)();
  expect((await run(["limits", file, "--body-bytes", "1000"])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toMatch(/-->\n\n## 怎么用/u);
});

test("a limits-shaped line cannot end a comment from inside a raw block and own the marker", async () => {
  const example = "<div>\n<!--\n</div>\n\n<!-- issuemd:limits: body-bytes=1000 body-lines=20 -->";
  const file = fixture(clean.replace("## 怎么用", `${example}\n\n## 怎么用`));
  expect((await json("check", file)).limits.source).toBe("default");
  expect((await run(["limits", file, "--clear", "--dry-run"])).stdout).toContain("(no changes)");
});
