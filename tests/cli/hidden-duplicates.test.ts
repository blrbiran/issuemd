/**
 * Round 13 (docs/superpowers/specs/2026-12-20-hidden-duplicates-design.md):
 * #432 — a literal APPENDIX_AUTO line that rendering hides is content, never
 * dropped by adopt's merge; #433 — a duplicate group with a heading that a
 * comment or raw HTML hides says "unhide, then merge", not "merge"; N1 —
 * every appendix write asks one gate, so a refusal is always the same
 * sentence and exit 3, and removing a pointer that is not there needs no
 * appendix at all.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { archiveWrites, tempDir } from "../kit.js";

const AUTO = "<!-- issuemd:appendix:auto -->";
// As the CLI prints it: a path that needs quoting for the shell (Windows backslashes) is quoted.
const MERGE = (path: string) => `preview the merge with issuemd adopt ${ledgerArgument(path)} --dry-run`;

async function ledger(edit: (text: string) => string, setup: (path: string) => Promise<void> = async () => {}) {
  const path = join(tempDir("issuemd-hidden-duplicates-"), "l.md");
  expect((await run(["new", path, "--title", "Base", "--criteria", "Ok", "--create"])).code).toBe(0);
  await setup(path);
  writeFileSync(path, edit(readFileSync(path, "utf8")));
  return path;
}
const appendLines = (...lines: string[]) => (text: string) => `${text.trimEnd()}\n\n${lines.join("\n")}\n`;
const count = (text: string, needle: string) => text.split("\n").filter((line) => line === needle).length;

async function adoptApplied(path: string) {
  const preview = await run(["adopt", path, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run(["adopt", path]);
  expect(applied.code, applied.stderr).toBe(0);
  const checked = await run(["check", path, "--strict", "--json"]);
  expect(checked.code, checked.stdout).toBe(0);
  return readFileSync(path, "utf8");
}

const WRAPPERS: Record<string, string[]> = {
  pre: ["<pre>", AUTO, "kept literal", "</pre>"],
  div: ["<div>", AUTO, "kept literal", "</div>"],
  comment: ["<!--", AUTO, "kept literal", "-->"],
  fence: ["```", AUTO, "kept literal", "```"],
};

for (const [name, wrapped] of Object.entries(WRAPPERS)) {
  test(`#432: a literal auto marker inside ${name} in a moved appendix is kept, in place`, async () => {
    const path = await ledger(appendLines("## Appendix", "", ...wrapped));
    const before = readFileSync(path, "utf8");
    const text = await adoptApplied(path);
    expect(count(text, AUTO)).toBe(count(before, AUTO));
    expect(text).toContain(wrapped.join("\n"));
    expect(text.match(/^## Appendix$/gmu)).toHaveLength(1);
  });

  test(`#432: the same literal inside ${name} survives a full conversion (a duplicate Index too)`, async () => {
    const path = await ledger(appendLines("## Appendix", "", ...wrapped, "", "## Index", ""));
    const before = readFileSync(path, "utf8");
    const text = await adoptApplied(path);
    expect(count(text, AUTO)).toBe(count(before, AUTO));
    expect(text).toContain(wrapped.join("\n"));
  });
}

test("#432: a visible auto marker in a moved appendix still goes; the first appendix decides", async () => {
  const path = await ledger(appendLines("## Appendix", "", AUTO, "", "moved text"));
  const before = readFileSync(path, "utf8");
  const text = await adoptApplied(path);
  expect(count(text, AUTO)).toBe(count(before, AUTO) - 1);
  expect(text).toContain("moved text");
});

async function warnings(path: string) {
  const checked = await run(["check", path, "--json"]);
  const json = JSON.parse(checked.stdout);
  return [...json.diagnostics.errors, ...json.diagnostics.warnings] as { code: string; line: number; next?: string }[];
}

test("#433: a comment-hidden duplicate appendix: W266 says to close the comment, then merge", async () => {
  const path = await ledger(appendLines("<!--", "## 附录", "-->"));
  const lines = readFileSync(path, "utf8").split("\n");
  const opener = lines.indexOf("<!--") + 1;
  const w266 = (await warnings(path)).filter(({ code }) => code === "W266");
  expect(w266).toHaveLength(2);
  for (const { next } of w266) {
    expect(next).toBe(`close the HTML comment at L${opener} with a line starting with --> before L${opener + 1}, then ${MERGE(path)}`);
  }
  const adopt = await run(["adopt", path, "--dry-run"]);
  expect(adopt.code, adopt.stderr).toBe(0);
  expect(adopt.stdout).not.toContain("merged duplicate sections");
  expect(adopt.stdout).toContain("warning(s) remain");
});

test("#433: a hidden duplicate Index (comment, <pre>, <div>): E112 does not promise a merge adopt refuses", async () => {
  const steps = {
    "<!--": (o: number) => `close the HTML comment at L${o} with a line starting with --> before L${o + 1}`,
    "<pre>": (o: number) => `close the raw HTML block <pre> at L${o} before L${o + 1}`,
    "<div>": (o: number) => `put a blank line before L${o + 1} to end the raw HTML block <div> at L${o}`,
  };
  for (const [open, close] of [["<!--", "-->"], ["<pre>", "</pre>"], ["<div>", "</div>"]] as const) {
    const path = await ledger(appendLines(open, "## 索引", close));
    const lines = readFileSync(path, "utf8").split("\n");
    const opener = lines.indexOf(open) + 1;
    const e112 = (await warnings(path)).filter(({ code, line }) => code === "E112" && line === opener + 1);
    expect(e112, open).toHaveLength(1);
    expect(e112[0]!.next, open).toBe(`${steps[open](opener)}, then ${MERGE(path)}`);
  }
});

test("#433: visible duplicates keep the plain merge step; one hidden among them adds the unhide step", async () => {
  const visible = await ledger(appendLines("## Appendix", "", "x"));
  for (const { next } of (await warnings(visible)).filter(({ code }) => code === "W266")) expect(next).toBe(MERGE(visible));
  const mixed = await ledger(appendLines("## Appendix", "", "x", "", "<!--", "## 附录", "-->"));
  for (const { next } of (await warnings(mixed)).filter(({ code }) => code === "W266")) {
    expect(next).toStartWith("close the HTML comment at L");
    expect(next).toEndWith(`then ${MERGE(mixed)}`);
  }
});

test("N1: two visible appendices do not stop a close that writes nothing into the appendix", async () => {
  const path = await ledger(appendLines("## Appendix", "", "x"));
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "1"]);
  expect(closed.code, closed.stderr).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).not.toBe(before);
  expect(after.match(/^## Appendix$/gmu)).toHaveLength(2);
});

test("N1: an appendix write with a hidden duplicate says to unhide, then merge, the same in every close path", async () => {
  const path = await ledger(appendLines("<!--", "## 附录", "-->"), async (file) => {
    const body = join(tempDir("issuemd-hidden-duplicates-body-"), "b.md");
    writeFileSync(body, "some prose here\n");
    expect((await run(["body", file, "1", "--append", "--body-file", body])).code).toBe(0);
  });
  for (const extra of [[], ["--keep-body"]]) {
    const closed = await run(["close", path, "1", ...extra, "--dry-run"]);
    expect(closed.code, extra.join(" ")).toBe(3);
    expect(closed.stderr, extra.join(" ")).toContain("W266 multiple appendix sections");
    expect(closed.stderr, extra.join(" ")).toContain("close the HTML comment at L");
    expect(closed.stderr, extra.join(" ")).toContain(`then ${MERGE(path)}, then retry`);
    expect(closed.stderr, extra.join(" ")).not.toContain("cannot update the archive pointer");
  }
});

test("N1: reopen and prune refuse duplicate appendices with exit 3 and the W266 sentence", async () => {
  const path = await ledger((text) => text, async (file) => {
    const body = join(tempDir("issuemd-hidden-duplicates-body-"), "b.md");
    writeFileSync(body, "some prose here\n");
    expect((await run(["body", file, "1", "--append", "--body-file", body])).code).toBe(0);
    const closed = await run(["close", file, "1", "--keep-body"]);
    expect(closed.code, closed.stderr).toBe(0);
  });
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n## Appendix\n\nx\n`);
  for (const argv of [["reopen", path, "1", "--dry-run"], ["prune", path, "1", "--dry-run"]]) {
    const result = await run(argv);
    expect(result.code, argv[0]).toBe(3);
    expect(result.stderr, argv[0]).toContain("W266 multiple ## Appendix sections");
    expect(result.stderr, argv[0]).toContain(MERGE(path));
  }
});

test("N1: a lone appendix that a comment hides: the refusal names it as written and says how to unhide it", async () => {
  const path = await ledger((text) => text.replace("## Appendix\n", "<!--\n## Appendix\n-->\n"), async (file) => {
    const body = join(tempDir("issuemd-hidden-duplicates-body-"), "b.md");
    writeFileSync(body, "some prose here\n");
    expect((await run(["body", file, "1", "--append", "--body-file", body])).code).toBe(0);
    // #2 is last, so the comment belongs to its body and closing #1 leaves it in place.
    expect((await run(["new", file, "--title", "Two", "--criteria", "Ok"])).code).toBe(0);
  });
  const lines = readFileSync(path, "utf8").split("\n");
  const heading = lines.indexOf("## Appendix") + 1;
  const closed = await run(["close", path, "1", "--keep-body", "--dry-run"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toBe(`issuemd close: ## Appendix at L${heading} is hidden from rendering: close the HTML comment at L${heading - 1} with a line starting with --> before L${heading} (or remove that heading), then retry\n`);
});

// The setup writes the criteria frame to the companion, which Windows refuses (kit.ts archiveWrites).
test.skipIf(!archiveWrites)("review I1: an appendix refusal deep in a planner is a refusal (exit 3), never a crash", async () => {
  const path = await ledger((text) => text, async (file) => {
    expect((await run(["close", file, "1"])).code).toBe(0);
    const preview = await run(["close", file, "1", "--criteria-to-archive", "--dry-run", "--json"]);
    expect((await run(["close", file, "1", "--criteria-to-archive", "--if-unchanged", JSON.parse(preview.stdout).nextCommand.split("--if-unchanged ")[1]])).code).toBe(0);
  });
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n## Appendix\n\nx\n`);
  const result = await run(["close", path, "1", "--criteria", "new text", "--replace-archived-criteria", "--dry-run"]);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).toContain("W266 multiple ## Appendix sections");
  expect(result.stderr).toContain(`${MERGE(path)}, then retry`);
});

test("review I3: reopen is not stopped by a second visible appendix when #N has nothing there", async () => {
  const path = await ledger((text) => text, async (file) => {
    expect((await run(["close", file, "1"])).code).toBe(0);
  });
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n## Appendix\n\nx\n`);
  const result = await run(["reopen", path, "1", "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
});

test("a lone appendix that raw HTML hides: <div> needs a blank line, <pre> closes before it", async () => {
  for (const [open, close, step] of [
    ["<div>", "</div>", (h: number) => `put a blank line before L${h} to end the raw HTML block <div> at L${h - 1}`],
    ["<pre>", "</pre>", (h: number) => `close the raw HTML block <pre> at L${h - 1} before L${h}`],
  ] as const) {
    const path = await ledger((text) => text.replace("## Appendix\n", `${open}\n## Appendix\n${close}\n`), async (file) => {
      const body = join(tempDir("issuemd-hidden-duplicates-body-"), "b.md");
      writeFileSync(body, "some prose here\n");
      expect((await run(["body", file, "1", "--append", "--body-file", body])).code).toBe(0);
      expect((await run(["new", file, "--title", "Two", "--criteria", "Ok"])).code).toBe(0);
    });
    const heading = readFileSync(path, "utf8").split("\n").indexOf("## Appendix") + 1;
    const closed = await run(["close", path, "1", "--keep-body", "--dry-run"]);
    expect(closed.code, open).toBe(3);
    expect(closed.stderr, open).toBe(`issuemd close: ## Appendix at L${heading} is hidden from rendering: ${step(heading)} (or remove that heading), then retry\n`);
  }
});
