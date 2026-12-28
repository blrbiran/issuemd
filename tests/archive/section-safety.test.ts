import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha } from "../../src/archive-file.js";
import { archivedPointerLine } from "../../src/record-pointer.js";
import { __setTestHook } from "../../src/io.js";
import { archiveWrites, canonical, printedToken, tempDir, writer } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const make = writer(tempDir("issuemd-section-safety-"));
const active = "### Sample";
const following = "\n\n### Next\nNeighbor text.";
const ledger = (tail: string) => canonical.trimEnd() + `\n\n${tail}\n`;
const archivePath = (file: string) => file.replace(/\.md$/u, ".archive.md");
const preview = (argv: string[]) => run([...argv, "--dry-run", "--json"]);
function refuse(result: Awaited<ReturnType<typeof run>>) {
  const receipt = JSON.parse(result.stdout);
  expect(receipt.error).toMatch(/L\d+.*(?:HTML|comment)|(?:HTML|comment).*L\d+/u);
  expect(result.code).toBe(3);
  expect(receipt.nextCommand).toBeUndefined();
}
function addFrame(file: string, payload: string[]) {
  const key = "s-0123456789ab";
  const frame = { kind: "section" as const, key, date: "2026-12-29", payload, title: "Sample" };
  writeFileSync(archivePath(file), [...ARCHIVE_HEADER(basename(file)), "", ...serializeArchiveFrame(frame)].join("\n") + "\n");
  return archivedPointerLine(key, payloadSha(payload).slice(0, 16), "section");
}

for (const [kind, tail] of [
  ["pre at EOF", `<pre>\n${active}\ntext\n</pre>`],
  ["pre before the next section", `<pre>\n${active}\ntext\n</pre>${following}`],
  ["comment", `<!--\n${active}\ntext\n-->${following}`],
  ["list raw block", `- <pre>\n  ${active}\n  text\n  </pre>${following}`],
  ["nested comment closing and opening on the heading line", "- <!--\n  ### Sample --> <!--\n  -->"],
] as const) test(`a heading inside ${kind} refuses drop, move and compact previews without writing`, async () => {
  for (const verb of ["drop", "move", "compact"] as const) {
    const file = make(ledger(tail));
    const before = readFileSync(file, "utf8");
    const title = kind.startsWith("nested comment") ? "### Sample --> <!--" : active;
    const result = await preview(verb === "compact" ? ["compact", file, "--section", title] : ["section", file, title, `--${verb === "drop" ? "drop" : "to-archive"}`]);
    refuse(result);
    expect(existsSync(archivePath(file))).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(before);
  }
});

test.skipIf(!archiveWrites)("visible bounds around a complete HTML block stay writable", async () => {
  const complete = ledger(`## Custom\n\n<pre>\n### Literal child\n</pre>\n\n## Next\nNeighbor text.`);
  for (const flag of ["--drop", "--to-archive"] as const) {
    const file = make(complete);
    const result = await preview(["section", file, "Custom", flag]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).nextCommand).toBeString();
  }
  const adjacent = make(ledger(`${active}\ntext\n${following}`));
  expect((await preview(["section", adjacent, active, "--drop"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("a one-line closed HTML comment at the start of the payload moves as a whole", async () => {
  const file = make(ledger(`${active}\n\n<!-- closed --> trailing text`));
  expect((await preview(["section", file, active, "--to-archive"])).code).toBe(0);
});

test("same-name occurrence selection is retained: an unsafe first selection does not silently select the visible copy", async () => {
  const file = make(ledger(`<pre>\n${active}\nraw\n</pre>\n\n${active}\nvisible`));
  refuse(await preview(["section", file, active, "--occurrence", "1", "--drop"]));
  const visible = await preview(["section", file, active, "--occurrence", "2", "--drop"]);
  expect(visible.code).toBe(0);
  expect(JSON.parse(visible.stdout).nextCommand).toBeString();
});

test("a move rejects an opener on its own heading line; a drop removes that comment completely", async () => {
  const file = make(ledger("### Opened <!--\ntext\n-->\n\n### Next\nother"));
  refuse(await preview(["section", file, "### Opened <!--", "--to-archive"]));
  const removed = await preview(["section", file, "### Opened <!--", "--drop"]);
  expect(removed.code).toBe(0);
  const token = printedToken(JSON.parse(removed.stdout).nextCommand);
  expect((await run(["section", file, "### Opened <!--", "--drop", "--if-unchanged", token])).code).toBe(0);
  expect(readFileSync(file, "utf8")).not.toContain("### Opened <!--");
  expect(readFileSync(file, "utf8")).toContain("### Next\nother");
});

test("source refusal and a no-op move do not read the archive, including its preview digest", async () => {
  const file = make(ledger(`<pre>\n${active}\ntext\n</pre>`));
  addFrame(file, ["old bytes"]);
  const noop = make(ledger(active));
  const pointer = addFrame(noop, ["history"]);
  writeFileSync(noop, ledger(`${active}\n\n**外移记录**：moved\n${pointer}`));
  const stages: string[] = [];
  const previous = __setTestHook(stage => { if (stage.startsWith("archive-") || stage === "read-set-content") stages.push(stage); });
  const oldHooks = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  try {
    refuse(await preview(["section", file, active, "--drop"]));
    expect(stages).toEqual([]);
    refuse(await preview(["section", file, active, "--to-archive"]));
    expect(stages).toEqual([]);
    refuse(await preview(["compact", file, "--section", active]));
    expect(stages).toEqual([]);
    const unchanged = await preview(["section", noop, active, "--to-archive"]);
    expect(unchanged.code).toBe(0);
    expect(JSON.parse(unchanged.stdout).noChanges).toBe(true);
    expect(stages).toEqual([]);
    const invalid = make(ledger(`${active}\n\nbody\rwith a bare CR`));
    addFrame(invalid, ["unrelated history"]);
    const badFrame = await preview(["section", invalid, active, "--to-archive"]);
    expect(badFrame.code).toBe(2);
    expect(JSON.parse(badFrame.stdout).error).toContain("cannot become an archive frame");
    expect(stages).toEqual([]);
  } finally {
    __setTestHook(previous);
    if (oldHooks === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = oldHooks;
  }
});

for (const [kind, payload, suffix, diagnostic] of [
  ["hides retained prose", ["<div>", "body"], `\nRetained prose.${following}`, /hides retained text at L\d+/u],
  ["leaves an open block at EOF", ["<pre>", "tail"], "", /leave an unclosed.*HTML block/u],
  ["displaces the next section", ["## Neighbor", "replacement"], following, /change the structural range.*L\d+/u],
] as const) test(`restoration refuses historical payload that ${kind}, but it remains readable`, async () => {
  const file = make(ledger(active));
  const pointer = addFrame(file, [...payload]);
  const before = ledger(`${active}\n\n**外移记录**：moved\n${pointer}${suffix}`);
  writeFileSync(file, before);
  const archive = readFileSync(archivePath(file));
  const result = await preview(["section", file, active, "--from-archive"]);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout).error).toMatch(diagnostic);
  expect(JSON.parse(result.stdout).nextCommand).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readFileSync(archivePath(file))).toEqual(archive);
  expect((await run(["read", file, active, "--archived"])).stdout).toBe(`${payload.join("\n")}\n`);
});

test("outer cut cannot take the first opener of a nested comment that restarts on the next title", async () => {
  const tail = "## Sample\n\nordinary\n- <!--\n  ## Next --> <!--\n  text\n  -->";
  const file = make(ledger(tail));
  for (const argv of [["section", file, "Sample", "--to-archive"], ["compact", file, "--section", "Sample"]]) {
    refuse(await preview(argv));
    expect(readFileSync(file, "utf8")).toBe(ledger(tail));
    expect(existsSync(archivePath(file))).toBe(false);
  }
});

test("a title that opens only its own comment does not block the preceding section", async () => {
  const file = make(ledger("## Sample\n\nordinary\n\n## Next <!--\n  text\n  -->"));
  expect((await preview(["section", file, "Sample", "--drop"])).code).toBe(0);
});

test("restoring cannot start a comment across a retained heading that opens a second comment", async () => {
  const file = make(ledger("## Sample"));
  const pointer = addFrame(file, ["ordinary", "- <!--"]);
  const before = ledger(`## Sample\n\n**外移记录**：moved\n${pointer}\n  ## Next --> <!--\n  text\n  -->`);
  writeFileSync(file, before);
  refuse(await preview(["section", file, "Sample", "--from-archive"]));
  expect(readFileSync(file, "utf8")).toBe(before);
});

test.skipIf(!archiveWrites)("an ordinary end section restores with its final blank line", async () => {
  const before = ledger(`${active}\n\nordinary text\n`);
  const file = make(before);
  for (const mode of ["--to-archive", "--from-archive"]) {
    const argv = ["section", file, active, mode];
    const dry = await preview(argv);
    expect(dry.code).toBe(0);
    expect((await run([...argv, "--if-unchanged", printedToken(JSON.parse(dry.stdout).nextCommand)])).code).toBe(0);
  }
  expect(readFileSync(file, "utf8")).toBe(before);
});

test.skipIf(!archiveWrites)("a token for another section fails E132 even when the requested source cut is unsafe", async () => {
  const before = ledger(`<!--\n${active}\n-->\n\nnew prose${following}`);
  const file = make(before);
  const dry = await preview(["section", file, "### Next", "--to-archive"]);
  expect(dry.code).toBe(0);
  const token = printedToken(JSON.parse(dry.stdout).nextCommand);
  const result = await run(["section", file, active, "--to-archive", "--if-unchanged", token, "--json"]);
  expect(result.code).toBe(4);
  expect(JSON.parse(result.stdout).error).toContain("E132 operation or target changed");
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(existsSync(archivePath(file))).toBe(false);
});

test("legacy visible pointer under a hidden historical title restores safely", async () => {
  const pointer = archivedPointerLine("s-0123456789ab", payloadSha(["old"]).slice(0, 16), "section");
  const file = make(ledger(`<!--\n${active}\n-->\n\n**外移记录**: moved\n${pointer}`));
  addFrame(file, ["old"]);
  expect((await run(["read", file, active, "--archived"])).stdout).toBe("old\n");
  const result = await preview(["section", file, active, "--from-archive"]);
  expect(result.code).toBe(0);
  const applied = await run(["section", file, active, "--from-archive", "--if-unchanged", printedToken(JSON.parse(result.stdout).nextCommand)]);
  expect(applied.code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(ledger(`<!--\n${active}\n-->\n\nold`));
});
