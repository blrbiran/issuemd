/**
 * Round 14 (docs/superpowers/specs/2026-12-20-appendix-one-reading-design.md):
 * an ambiguous appendix (two structural appendices, or the one hidden by a
 * comment or raw HTML) is diagnosed once, at its root (W266/W262/W292);
 * everything under an appendix is still recognised for reading; and every
 * write that would change the appendix's bytes is refused at commit with the
 * appendix gate's sentence, exit 3 (#435, #436, N2–N5).
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha } from "../../src/archive-file.js";
import { archiveWrites, canonical, tempDir } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const BODY = ["**Symptom**: it breaks", "", "**Evidence**:", "", "- log line one", "- log line two", "", "**Acceptance criteria**: works"].join("\n");

/** Issue 1 open with an **Evidence** block; issue 2 closed with its body kept and two close notes. */
async function base(): Promise<string> {
  const dir = tempDir("issuemd-appendix-ambiguity-");
  const path = join(dir, "l.md");
  const body = join(dir, "body.md");
  writeFileSync(body, `${BODY}\n`);
  const prose = join(dir, "prose.md");
  writeFileSync(prose, "Prose body text.\n");
  const ok = async (args: string[]) => { const result = await run(args); expect(result.code, result.stderr).toBe(0); };
  await ok(["new", path, "--title", "Alpha", "--body-file", body, "--create"]);
  await ok(["new", path, "--title", "Beta", "--body-file", prose]);
  await ok(["close", path, "2", "--keep-body"]);
  await ok(["close", path, "2", "--note", "First"]);
  await ok(["close", path, "2", "--note", "Second"]);
  return path;
}

const HEADING = "\n## Appendix\n";
/** The ways an appendix becomes ambiguous; each keeps every frame visible. */
const AMBIGUOUS: Record<string, { edit: (text: string) => string; says: RegExp }> = {
  duplicate: { edit: (text) => `${text.trimEnd()}\n\n## Appendix\n\nextra\n`, says: /W266 multiple ## Appendix sections \(L\d+, L\d+\); preview the merge with issuemd adopt .* --dry-run, then retry/u },
  div: { edit: (text) => text.replace(HEADING, "\n<div>\n## Appendix\n"), says: /## Appendix at L\d+ is hidden from rendering: put a blank line before L\d+ to end the raw HTML block <div> at L\d+ \(or remove that heading\), then retry/u },
  pre: { edit: (text) => text.replace(HEADING, "\n<pre>\n## Appendix\n</pre>\n"), says: /## Appendix at L\d+ is hidden from rendering: close the raw HTML block <pre> at L\d+ before L\d+ \(or remove that heading\), then retry/u },
  comment: { edit: (text) => text.replace(HEADING, "\n<!--\n## Appendix\n-->\n"), says: /## Appendix at L\d+ is hidden from rendering: close the HTML comment at L\d+ with a line starting with --> before L\d+ \(or remove that heading\), then retry/u },
};

async function ambiguous(kind: string): Promise<string> {
  const path = await base();
  writeFileSync(path, AMBIGUOUS[kind]!.edit(readFileSync(path, "utf8")));
  return path;
}

async function refused(path: string, args: string[], says: RegExp) {
  const before = readFileSync(path, "utf8");
  const result = await run(args);
  expect(result.stderr).toMatch(says);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).not.toContain("W273");
  expect(readFileSync(path, "utf8")).toBe(before);
}

for (const [kind, { says }] of Object.entries(AMBIGUOUS)) {
  test.skipIf(!archiveWrites)(`#435: body --move-evidence refuses a ${kind} appendix with the gate's sentence, exit 3`, async () => {
    const path = await ambiguous(kind);
    await refused(path, ["body", path, "1", "--move-evidence", "Evidence", "--dry-run"], says);
    await refused(path, ["body", path, "1", "--move-evidence", "Evidence"], says);
  });
}

test.skipIf(!archiveWrites)("#435: usage errors of --move-evidence stay exit 2", async () => {
  const path = await ambiguous("duplicate");
  expect((await run(["body", path, "1", "--move-evidence", "Nope", "--dry-run"])).code).toBe(2);
  expect((await run(["body", path, "1", "--move-evidence", "Evidence", "--occurrence", "3", "--dry-run"])).code).toBe(2);
});

async function codes(path: string): Promise<string[]> {
  const checked = await run(["check", path, "--json"]);
  const json = JSON.parse(checked.stdout);
  return [...json.errors, ...json.warnings].map(({ code }: { code: string }) => code);
}

for (const [kind, { says }] of Object.entries(AMBIGUOUS)) {
  test(`N2: a ${kind} appendix is the only diagnosis; its intact close notes are read`, async () => {
    const path = await ambiguous(kind);
    const found = await codes(path);
    expect(found.some((code) => ["W266", "W262", "W292"].includes(code))).toBe(true);
    expect(found).not.toContain("W273");
    const shown = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
    expect(shown.closeNotesComplete).toBe(true);
    expect(shown.closeNotes.map(({ text }: { text: string }) => text)).toEqual(["First", "Second"]);
  });

  test(`#436/N3: every write that changes a ${kind} appendix gives the gate's sentence, exit 3`, async () => {
    const path = await ambiguous(kind);
    // Moving notes or records out writes the companion, which Windows does not.
    const moves = archiveWrites ? [
      ["close", path, "2", "--notes-to-archive", "--keep-latest", "0", "--dry-run"],
      ["compact", path, "--close-notes", "keep-latest=1", "--dry-run"],
      ["compact", path, "--closed-records", "--dry-run"],
    ] : [];
    for (const args of [...moves, ["close", path, "2", "--note", "Third", "--dry-run"]]) await refused(path, args, says);
  });

  test(`N3/N5: writes that leave a ${kind} appendix alone are not held up by it`, async () => {
    const path = await ambiguous(kind);
    // N5: renaming a closed issue retitles its kept body in place, which is not a write to the appendix (dogfood #23).
    for (const args of [["rename", path, "1", "Alpha renamed", "--dry-run"], ["rename", path, "2", "Beta renamed", "--dry-run"], ["sync", path, "--fix-hashes", "--dry-run"]]) {
      const result = await run(args);
      expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
    }
  });
}

test.skipIf(!archiveWrites)("#436: after the merge the close notes move out as before", async () => {
  const path = await ambiguous("duplicate");
  expect((await run(["adopt", path])).code).toBe(0);
  const moved = await run(["close", path, "2", "--notes-to-archive", "--keep-latest", "0", "--dry-run"]);
  expect(moved.code, moved.stderr).toBe(0);
});

test("#436: real damage under one visible appendix is still W273, in check and in the writers", async () => {
  const path = await base();
  const text = readFileSync(path, "utf8");
  writeFileSync(path, `${text.trimEnd()}\n\n### Close review #2 (2026-12-20)\n\nhand-written\n`);
  expect(await codes(path)).toContain("W273");
  const result = await run(["close", path, "2", "--notes-to-archive", "--keep-latest", "0", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toMatch(/W273 at L\d+ \(#2\): close note history is damaged/u);
});

test("B: a close note frame a named raw HTML block hides is W292's, and the writers say how to unhide it", async () => {
  const path = await base();
  const text = readFileSync(path, "utf8");
  const heading = "### Close review #2 (2026-12-20)";
  writeFileSync(path, text.replace(`\n${heading}\n`, `\n<div>\n${heading}\n`));
  const found = await codes(path);
  expect(found).toContain("W292");
  expect(found).not.toContain("W273");
  const result = await run(["close", path, "2", "--notes-to-archive", "--keep-latest", "0", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toMatch(/### Close review #2 \(2026-12-20\) at L\d+ is hidden from rendering: put a blank line before L\d+ to end the raw HTML block <div> at L\d+, then retry/u);
  expect(result.stderr).not.toContain("W273");
});

test("N3: sync --fix-hashes repairs the bodies and skips an ambiguous appendix's lines with the gate's sentence", async () => {
  const path = await ambiguous("duplicate");
  writeFileSync(path, readFileSync(path, "utf8").replace("\nextra\n", "\nextra at 1a2b3c4d5e6f7a8b\n")
    .replace("**Symptom**: it breaks", "**Symptom**: it breaks at 0f1e2d3c4b5a6978"));
  const result = await run(["sync", path, "--fix-hashes", "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toContain("`0f1e2d3c4b5a6978`");
  expect(result.stdout).not.toContain("`1a2b3c4d5e6f7a8b`");
  expect(result.stdout + result.stderr).toContain("ambiguous appendix (see W266/W262");
});

const SECTION_KEY = "s-0123456789ab";
const SECTION_TITLE = "历史证据";
const SECTION_PAYLOAD = ["Original section evidence.", "Second line."];

/** A zh ledger whose 附录 H3 moved its text to the companion, then a second 附录. */
function movedSection(): string {
  const pointer = `<!-- issuemd:archived kind=section key=${SECTION_KEY} sha256=${payloadSha(SECTION_PAYLOAD).slice(0, 16)} -->`;
  const path = join(tempDir("issuemd-appendix-ambiguity-zh-"), "x.md");
  writeFileSync(path, canonical.trimEnd() + `\n\n### ${SECTION_TITLE}\n\n**外移记录**：已逐字保留正文和登记指针。\n${pointer}\n\n`);
  writeFileSync(path.replace(/x\.md$/u, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...serializeArchiveFrame({ kind: "section", key: SECTION_KEY, title: SECTION_TITLE, date: "2026-12-15", payload: SECTION_PAYLOAD }), ""].join("\n"));
  return path;
}
const secondAppendix = (path: string) => writeFileSync(path, `${readFileSync(path, "utf8")}\n## 附录\n\nextra\n`);
const DUPLICATE_ZH = /W266 multiple ## 附录 sections \(L\d+, L\d+\); preview the merge with issuemd adopt .* --dry-run, then retry/u;

test("N4: a section moved out of a 附录 H3 is read across a duplicate 附录; writes to it give the gate's sentence", async () => {
  const path = movedSection();
  secondAppendix(path);
  const found = await codes(path);
  expect(found).toContain("W266");
  expect(found).not.toContain("W278");
  expect(found).not.toContain("W279");
  const read = await run(["read", path, `### ${SECTION_TITLE}`, "--archived"]);
  expect(read.code, read.stderr).toBe(0);
  expect(read.stdout).toContain("Original section evidence.");
  if (archiveWrites) await refused(path, ["section", path, `### ${SECTION_TITLE}`, "--retire", "--dry-run"], DUPLICATE_ZH);
});

test.skipIf(!archiveWrites)("N4: a retirement slot under a duplicate 附录 is still the slot: no W278, no orphan W279", async () => {
  const path = movedSection();
  const dry = JSON.parse((await run(["section", path, `### ${SECTION_TITLE}`, "--retire", "--dry-run", "--json"])).stdout);
  expect((await run(["section", path, `### ${SECTION_TITLE}`, "--retire", "--if-plan", dry.plan])).code).toBe(0);
  secondAppendix(path);
  const found = await codes(path);
  expect(found).toContain("W266");
  expect(found).not.toContain("W278");
  expect(found).not.toContain("W279");
});

for (const kind of Object.keys(AMBIGUOUS)) {
  test(`N3: a ${kind} appendix at the end of a file with extra trailing blank lines holds up no unrelated write`, async () => {
    const path = await ambiguous(kind);
    writeFileSync(path, `${readFileSync(path, "utf8")}\n\n`);
    for (const args of [["status", path, "1", "Watching", "--dry-run"], ["rename", path, "1", "Gamma", "--dry-run"], ["new", path, "--title", "Delta", "--criteria", "x", "--dry-run"]]) {
      const result = await run(args);
      expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
    }
  });
}

test("B: under E120 a hidden close note frame is still W273 (W292 does not run there)", async () => {
  const path = await base();
  const heading = "### Close review #2 (2026-12-20)";
  writeFileSync(path, readFileSync(path, "utf8").replace(`\n${heading}\n`, `\n<div>\n${heading}\n`).replace("\n## Index\n", "\n## Indexx\n"));
  const found = await codes(path);
  expect(found).toContain("E120");
  expect(found.includes("W292") || found.includes("W273")).toBe(true);
});

for (const [kind, { edit, says }] of Object.entries(AMBIGUOUS)) {
  test.skipIf(!archiveWrites)(`C: section --to-archive of an appendix H3 asks no gate, and the commit guard refuses a ${kind} appendix`, async () => {
    const path = await base();
    writeFileSync(path, edit(`${readFileSync(path, "utf8").trimEnd()}\n\n### Notes\n\nsome appendix notes\n`));
    await refused(path, ["section", path, "### Notes", "--to-archive", "--dry-run"], says);
  });
}

// ---- Round 15 (docs/superpowers/specs/2026-12-21-appendix-content-refusals-design.md) ----

const DAMAGED_FRAME = "### Close review #2 (2026-12-20)\n\nhand-written\n";
/** `base()` plus an appendix H3, optionally a damaged close note of #2, then made ambiguous. */
async function contentFixture(kind: string | undefined, damaged: boolean): Promise<string> {
  const path = await base();
  let text = `${readFileSync(path, "utf8").trimEnd()}\n\n### Notes\n\nsome appendix notes\n`;
  if (damaged) text = `${text.trimEnd()}\n\n${DAMAGED_FRAME}`;
  writeFileSync(path, kind ? AMBIGUOUS[kind]!.edit(text) : text);
  return path;
}

/**
 * Writes that change the appendix; the second element says whether they write
 * the companion. (`section --retire` needs a companion already there: N4
 * covers it. `close 1 --keep-body` takes #1's body, and with it a hiding
 * block opened at that body's end, so it only counts for a duplicate.)
 */
const APPENDIX_WRITERS: [(path: string) => string[], boolean][] = [
  [(path) => ["close", path, "2", "--notes-to-archive", "--keep-latest", "0"], true],
  [(path) => ["compact", path, "--close-notes", "keep-latest=1"], true],
  [(path) => ["compact", path, "--closed-records"], true],
  [(path) => ["close", path, "2", "--note", "Third"], false],
  [(path) => ["reopen", path, "2"], false],
  [(path) => ["prune", path, "2", "--to-archive"], true],
  [(path) => ["expunge", path, "2", "--to", join(dirname(path), "out.md")], false],
  [(path) => ["section", path, "### Notes", "--to-archive"], true],
  [(path) => ["body", path, "1", "--move-evidence", "Evidence"], true],
];

for (const [kind, { says }] of Object.entries(AMBIGUOUS)) {
  for (const damaged of [false, true]) {
    test(`D: every appendix writer refuses a ${kind} appendix${damaged ? " that also holds a damaged close note" : ""} with the gate's sentence`, async () => {
      const path = await contentFixture(kind, damaged);
      for (const [args, companion] of APPENDIX_WRITERS) {
        if (companion && !archiveWrites) continue;
        await refused(path, [...args(path), "--dry-run"], says);
      }
      if (kind === "duplicate") await refused(path, ["close", path, "1", "--keep-body", "--dry-run"], says);
    });
  }
}

test("D: with one visible appendix a damaged close note is still W273 in every close-note writer", async () => {
  const path = await contentFixture(undefined, true);
  const writers = [["close", path, "2", "--note", "Third"], ...(archiveWrites ? [
    ["close", path, "2", "--notes-to-archive", "--keep-latest", "0"],
    ["compact", path, "--close-notes", "keep-latest=1"],
  ] : []), ["expunge", path, "2", "--to", join(dirname(path), "out.md")]];
  for (const args of writers) {
    const result = await run([...args, "--dry-run"]);
    expect(result.code, args.join(" ")).toBe(3);
    expect(result.stderr).toMatch(/W273 at L\d+ \(#2\): close note history is damaged/u);
  }
});

test.skipIf(!archiveWrites)("N7: expunge is not held up by another issue's damaged close note", async () => {
  const path = await contentFixture(undefined, true);
  expect((await run(["close", path, "1"])).code).toBe(0);
  const result = await run(["expunge", path, "1", "--to", join(dirname(path), "out.md"), "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
});

/** #1 closed by default (its body in the companion) after its evidence moved to the appendix. */
async function movedEvidence(): Promise<string> {
  const path = await base();
  expect((await run(["body", path, "1", "--move-evidence", "Evidence"])).code).toBe(0);
  expect((await run(["close", path, "1"])).code).toBe(0);
  return path;
}

for (const [kind, { edit, says }] of Object.entries(AMBIGUOUS)) {
  test.skipIf(!archiveWrites)(`#442: expunge with moved evidence under a ${kind} appendix gives the gate's sentence`, async () => {
    const path = await movedEvidence();
    writeFileSync(path, edit(readFileSync(path, "utf8")));
    await refused(path, ["expunge", path, "1", "--to", join(dirname(path), "out.md"), "--dry-run"], says);
  });

  test(`#442: sync --appendix-strays under a ${kind} appendix gives the gate's sentence`, async () => {
    const path = await base();
    writeFileSync(path, edit(readFileSync(path, "utf8").replace("<!-- issuemd:close-note:end -->\n", "<!-- issuemd:close-note:end -->\nstray line\n")));
    await refused(path, ["sync", path, "--appendix-strays", "--dry-run"], says);
  });
}

test.skipIf(!archiveWrites)("#442: after the merge, expunge moves the evidence and --appendix-strays wraps", async () => {
  const path = await movedEvidence();
  writeFileSync(path, AMBIGUOUS.duplicate!.edit(readFileSync(path, "utf8").replace("<!-- issuemd:close-note:end -->\n", "<!-- issuemd:close-note:end -->\nstray line\n")));
  expect((await run(["adopt", path])).code).toBe(0);
  const strays = await run(["sync", path, "--appendix-strays", "--dry-run", "--json"]);
  expect(strays.code, strays.stderr).toBe(0);
  expect(JSON.parse(strays.stdout).appendixStrays.wrapped).toHaveLength(1);
  const expunged = await run(["expunge", path, "1", "--to", join(dirname(path), "out.md"), "--dry-run"]);
  expect(expunged.code, expunged.stderr).toBe(0);
});

for (const kind of ["pre", "comment"]) {
  test.skipIf(!archiveWrites)(`N6: show reads a recorded body while a ${kind} block hides the appendix heading`, async () => {
    const path = await base();
    expect((await run(["close", path, "1"])).code).toBe(0);
    writeFileSync(path, AMBIGUOUS[kind]!.edit(readFileSync(path, "utf8")));
    const shown = await run(["show", path, "1"]);
    expect(shown.code, shown.stderr).toBe(0);
    expect(shown.stdout).toContain("**Symptom**: it breaks");
    expect(shown.stdout).not.toContain("no body kept");
  });
}

// A comment ends at the first managed marker's `-->`; an unclosed <pre> runs to the end of the file.
test.skipIf(!archiveWrites)("N6: an unclosed <pre> that hides the rest of the appendix makes the record unreadable, never an empty history", async () => {
  const path = await base();
  expect((await run(["close", path, "1"])).code).toBe(0);
  writeFileSync(path, readFileSync(path, "utf8").replace(HEADING, "\n<pre>\n## Appendix\n"));
  const shown = await run(["show", path, "1", "--json"]);
  expect(shown.code, shown.stderr).toBe(0);
  expect(JSON.parse(shown.stdout).recordUnavailable).toMatch(/## Appendix at L\d+ is hidden from rendering/u);
  expect(shown.stderr).toMatch(/hidden from rendering/u);
});

const BODY_HASH = "0f1e2d3c4b5a6978";
const NOTE_HASH = "1a2b3c4d5e6f7a8b";
for (const kind of [undefined, "duplicate"]) {
  test(`§2.3: sync --fix-hashes repairs the bodies and leaves damaged history alone${kind ? ` (${kind} appendix)` : ""}`, async () => {
    const path = await contentFixture(kind, true);
    const source = readFileSync(path, "utf8").replace("**Symptom**: it breaks", `**Symptom**: it breaks at ${BODY_HASH}`)
      .replace("hand-written", `hand-written ${NOTE_HASH}`);
    writeFileSync(path, source);
    const result = await run(["sync", path, "--fix-hashes", "--dry-run"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain(`\`${BODY_HASH}\``);
    expect(result.stdout).not.toContain(`\`${NOTE_HASH}\``);
    expect(result.stdout + result.stderr).toMatch(kind ? /ambiguous appendix \(see W266\/W262/u : /close note history is damaged \(W273 at L\d+\)/u);
    expect((await run(["sync", path, "--fix-hashes"])).code).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(source.replace(BODY_HASH, `\`${BODY_HASH}\``));
  });
}

test("§2.3: a damaged close note outside every appendix still refuses sync --fix-hashes", async () => {
  const path = await base();
  const source = readFileSync(path, "utf8").replace("- log line two", "- log line two\n<!-- issuemd:close-note:v1 key=1.1 lines=9 -->")
    .replace("**Symptom**: it breaks", `**Symptom**: it breaks at ${BODY_HASH}`);
  writeFileSync(path, source);
  const result = await run(["sync", path, "--fix-hashes", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toMatch(/W273 at L\d+ \(#1\): close note history is damaged/u);
});
