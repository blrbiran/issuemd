/**
 * Round 14 (docs/superpowers/specs/2026-12-20-appendix-one-reading-design.md):
 * an ambiguous appendix (two structural appendices, or the one hidden by a
 * comment or raw HTML) is diagnosed once, at its root (W266/W262/W292);
 * everything under an appendix is still recognised for reading; and every
 * write that would change the appendix's bytes is refused at commit with the
 * appendix gate's sentence, exit 3 (#435, #436, N2–N5).
 */
import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha } from "../../src/archive-file.js";
import { archiveWrites, canonical, pinnedDate, printedToken, tempDir } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

// The close notes the fixtures write are headed with this date; several
// tests name those headings.
pinnedDate("2026-12-20");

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
  return [...json.diagnostics.errors, ...json.diagnostics.warnings].map(({ code }: { code: string }) => code);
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
  const before = readFileSync(path, "utf8");
  const result = await run(["expunge", path, "1", "--to", join(dirname(path), "out.md"), "--dry-run"]);
  expect(result.code, result.stderr).toBe(0);
  // The write gate protects #2's damaged history, not #1's removal.
  const applied = await run(["expunge", path, "1", "--to", join(dirname(path), "out.md"), "--if-unchanged", printedToken(result.stdout + result.stderr)]);
  expect(applied.code, applied.stderr).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).not.toBe(before);
  expect(after.slice(after.indexOf("## Appendix"))).toBe(before.slice(before.indexOf("## Appendix")));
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

/** #3 closed with its body kept and two notes, below an appendix that opens with #2's damaged frame. */
async function damageAbove(): Promise<string> {
  const dir = tempDir("issuemd-appendix-ambiguity-above-");
  const path = join(dir, "l.md");
  const body = join(dir, "b.md");
  writeFileSync(body, "Body.\n");
  for (const title of ["A", "B", "C"]) expect((await run(["new", path, "--title", title, "--body-file", body, "--create"])).code).toBe(0);
  for (const args of [["--keep-body"], ["--note", "one"], ["--note", "two"]]) expect((await run(["close", path, "3", ...args])).code).toBe(0);
  writeFileSync(path, readFileSync(path, "utf8").replace("## Appendix\n", `## Appendix\n\n${DAMAGED_FRAME}`));
  return path;
}

test.skipIf(!archiveWrites)("review 2: moving a note that lies after another id's damage names the damage (W273), never a bare conservation failure", async () => {
  const path = await damageAbove();
  for (const args of [["close", path, "3", "--notes-to-archive", "--keep-latest", "1"], ["compact", path, "--close-notes", "keep-latest=1"]]) {
    const result = await run([...args, "--dry-run"]);
    expect(result.code, args.join(" ")).toBe(3);
    expect(result.stderr).toMatch(/W273 at L\d+ \(#2\): close note history is damaged/u);
    expect(result.stderr).not.toContain("conservation check failed");
  }
  // Appending at the end stays allowed: it changes no byte after the damage.
  expect((await run(["close", path, "3", "--note", "three", "--dry-run"])).code).toBe(0);
  // Structure before content: ambiguous, the same move gives the gate's sentence.
  writeFileSync(path, AMBIGUOUS.duplicate!.edit(readFileSync(path, "utf8")));
  await refused(path, ["close", path, "3", "--notes-to-archive", "--keep-latest", "1", "--dry-run"], AMBIGUOUS.duplicate!.says);
});

test("review 3: closing an open issue with a note says the one W273 sentence, or the gate's while ambiguous", async () => {
  const path = await base();
  const damaged = `${readFileSync(path, "utf8").trimEnd()}\n\n### Close review #1 (2026-12-20)\n\nhand-written\n`;
  writeFileSync(path, damaged);
  const plain = await run(["close", path, "1", "--status", "Fixed", "--no-criteria", "--note", "hi", "--dry-run"]);
  expect(plain.code).toBe(3);
  expect(plain.stderr).toMatch(/W273 at L\d+ \(#1\): close note history is damaged \(.*\); repair it first \(see 'issuemd check'\)/u);
  writeFileSync(path, AMBIGUOUS.duplicate!.edit(damaged));
  await refused(path, ["close", path, "1", "--status", "Fixed", "--no-criteria", "--note", "hi", "--dry-run"], AMBIGUOUS.duplicate!.says);
});

test.skipIf(!archiveWrites)("review 6: planning on a closed record's expanded view still names the file's appendix lines", async () => {
  const path = await base();
  expect((await run(["close", path, "1"])).code).toBe(0);
  // Unowned damage holds up every writer of close-note history.
  writeFileSync(path, AMBIGUOUS.duplicate!.edit(`${readFileSync(path, "utf8").trimEnd()}\n\n<!-- issuemd:close-note:v1 key=?.1 lines=1 -->\n`));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  const lines = checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W266").map(({ line }: { line: number }) => `L${line}`).join(", ");
  for (const args of [["close", path, "1", "--note", "x"], ["reopen", path, "1"], ["expunge", path, "1", "--to", join(dirname(path), "out.md")]]) {
    const result = await run([...args, "--dry-run"]);
    expect(result.code, args.join(" ")).toBe(3);
    expect(result.stderr).toContain(`W266 multiple ## Appendix sections (${lines})`);
  }
});

test.skipIf(!archiveWrites)("review 5: an unreadable closed record is never shown as 'no body kept'", async () => {
  const path = await base();
  expect((await run(["close", path, "1"])).code).toBe(0);
  writeFileSync(path, readFileSync(path, "utf8").replace(HEADING, "\n<pre>\n## Appendix\n"));
  const hidden = await run(["show", path, "1"]);
  expect(hidden.stdout).toContain("its closed record cannot be read");
  expect(hidden.stdout).not.toContain("no body kept");
  // The archive file is fine: no W278, no advice to restore it.
  expect(hidden.stderr).not.toContain("W278");
  expect(hidden.stderr).not.toContain("restore the archive file");
  const missing = await base();
  expect((await run(["close", missing, "1"])).code).toBe(0);
  rmSync(missing.replace(/l\.md$/u, "l.archive.md"));
  const lost = await run(["show", missing, "1"]);
  expect(lost.stdout).toContain("its closed record cannot be read");
  expect(lost.stderr).toContain("(W278)");
  expect(lost.stderr).toContain("restore the archive file");
});

test.skipIf(!archiveWrites)("D: moved evidence that does not prove itself yields to the gate while the appendix is ambiguous", async () => {
  const path = await movedEvidence();
  const text = readFileSync(path, "utf8");
  const fence = text.indexOf("~~~", text.indexOf("### Evidence from Issue #1"));
  const close = text.indexOf("~~~\n", fence + 3) + 4;
  const damaged = `${text.slice(0, close)}unowned text\n${text.slice(close)}`;
  writeFileSync(path, damaged);
  const out = join(dirname(path), "out.md");
  const plain = await run(["expunge", path, "1", "--to", out, "--dry-run"]);
  expect(plain.code).toBe(3);
  expect(plain.stderr).toContain("there is unowned text after the evidence fence");
  writeFileSync(path, AMBIGUOUS.duplicate!.edit(damaged));
  await refused(path, ["expunge", path, "1", "--to", out, "--dry-run"], AMBIGUOUS.duplicate!.says);
});

// ---- Code review of round 15 ----

test.skipIf(!archiveWrites)("code review 1: a trailing blank line does not let an unclosed <pre> swallow the record", async () => {
  const path = await base();
  expect((await run(["close", path, "1"])).code).toBe(0);
  writeFileSync(path, `${readFileSync(path, "utf8").replace(HEADING, "\n<pre>\n## Appendix\n")}\n`);
  const shown = await run(["show", path, "1", "--json"]);
  expect(JSON.parse(shown.stdout).recordUnavailable).toMatch(/## Appendix at L\d+ is hidden from rendering: close the raw HTML block <pre> at L\d+ before L\d+ \(or remove that heading\)$/u);
});

// Round 16 §6: the region starts at the first non-blank line after the
// boundary, so the frame that ends on the boundary moves out (it was refused
// in round 15, I3); the damage below stays the same W273.
test.skipIf(!archiveWrites)("code review 2: a note whose last line is the boundary before another id's damage moves out", async () => {
  const path = await base();
  const text = readFileSync(path, "utf8");
  // Right after #2's last frame (2.2): every frame moved out starts above the
  // boundary, and the last one ends on it.
  const marker = "<!-- issuemd:close-note:end -->\n";
  const end = text.indexOf(marker, text.indexOf(marker) + 1) + marker.length;
  writeFileSync(path, `${text.slice(0, end)}\n### Close review #1 (2026-12-20)\n\nhand-written\n${text.slice(end)}`);
  await applyPreview(["close", path, "2", "--notes-to-archive", "--keep-latest", "0"]);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W273").map(({ id }: { id: string }) => id)).toEqual(["1"]);
  expect(readFileSync(path, "utf8")).toContain("### Close review #1 (2026-12-20)\n\nhand-written\n");
});

test.skipIf(!archiveWrites)("code review 3: N7 holds for an expunged id with close notes of its own", async () => {
  const path = await contentFixture(undefined, true);
  expect((await run(["close", path, "1", "--status", "Fixed", "--no-criteria", "--note", "mine"])).code).toBe(0);
  const out = join(dirname(path), "out.md");
  const preview = await run(["expunge", path, "1", "--to", out, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run(["expunge", path, "1", "--to", out, "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(DAMAGED_FRAME);
});

// ---- Round 16 (docs/superpowers/specs/2026-12-21-damaged-region-design.md) ----

const OTHER_DAMAGE = "### Close review #9 (2026-12-21)\n\nhand written\n\n";
const W273_9 = /W273 at L\d+ \(#9\): close note history is damaged \(Malformed or truncated close note frame\)/u;

/** Apply the command a preview printed as `next:` (the token is --if-unchanged or --if-plan). */
async function applyPreview(args: string[]): Promise<void> {
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code, `${args.join(" ")}: ${preview.stderr}`).toBe(0);
  const next = /^next: issuemd (.+)$/mu.exec(preview.stderr)![1]!.split(" ");
  const applied = await run(next);
  expect(applied.code, `${next.join(" ")}: ${applied.stderr}`).toBe(0);
}

/**
 * #2's moved-out close note pointer (kind "note") or its moved body's
 * pointer (kind "body") sits after #9's hand-written damage; #3 (kind
 * "note" only) keeps its own note frame above the damage.
 */
async function pointerAfterDamage(kind: "note" | "body"): Promise<string> {
  const dir = tempDir("issuemd-damaged-region-");
  const path = join(dir, "l.md");
  const body = join(dir, "b.md");
  writeFileSync(body, "it breaks\n");
  for (const title of ["A", "B", "C"]) expect((await run(["new", path, "--title", title, "--body-file", body, "--create"])).code).toBe(0);
  expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  let pointer: string;
  if (kind === "note") {
    expect((await run(["close", path, "2", "--note", "N2"])).code).toBe(0);
    await applyPreview(["close", path, "2", "--notes-to-archive", "--keep-latest", "0"]);
    for (const args of [["--keep-body"], ["--note", "N3"]]) expect((await run(["close", path, "3", ...args])).code).toBe(0);
    pointer = "**Archive pointer**";
  } else {
    await applyPreview(["prune", path, "2", "--to-archive"]);
    pointer = "<!-- issuemd:archived kind=body key=2 ";
  }
  const text = readFileSync(path, "utf8");
  const at = text.indexOf(pointer);
  expect(at).toBeGreaterThan(0);
  writeFileSync(path, `${text.slice(0, at)}${OTHER_DAMAGE}${text.slice(at)}`);
  expect(await codes(path)).toContain("W273");
  return path;
}

for (const kind of ["note", "body"] as const) {
  test.skipIf(!archiveWrites)(`#447/N8: a ${kind} pointer after another id's damage stays where it is`, async () => {
    const path = await pointerAfterDamage(kind);
    const before = readFileSync(path, "utf8");
    const archive = join(dirname(path), "l.archive.md");
    const archiveBefore = readFileSync(archive, "utf8");
    const selected = await run(["compact", path, "--closed-records", "--ids", "2", "--dry-run"]);
    expect(selected.code, selected.stderr).toBe(3);
    expect(selected.stderr).toMatch(W273_9);
    expect(selected.stderr).not.toContain("conservation check failed");
    // Every id: #2 is skipped with the same sentence.
    const all = await run(["compact", path, "--closed-records", "--dry-run"]);
    expect(all.stderr).toMatch(new RegExp(`#2 \\(${W273_9.source}`, "u"));
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(readFileSync(archive, "utf8")).toBe(archiveBefore);
  });
}

test.skipIf(!archiveWrites)("#447: a note above the boundary moves out; the damage below is still the same W273", async () => {
  const path = await pointerAfterDamage("note");
  // Damage and #2's pointer go to the end of the appendix: #3's note is now
  // above the boundary (the end of #3's kept-body archive).
  const text = readFileSync(path, "utf8");
  const from = text.indexOf(OTHER_DAMAGE);
  const to = text.indexOf("\n", text.indexOf("kind=close-note key=2.1", from)) + 1;
  writeFileSync(path, `${text.slice(0, from)}${text.slice(to).replace(/^\n/u, "").trimEnd()}\n\n${text.slice(from, to)}`);
  const damageAt = () => readFileSync(path, "utf8").split("\n").indexOf(OTHER_DAMAGE.split("\n")[0]!) + 1;
  const was = damageAt();
  await applyPreview(["close", path, "3", "--notes-to-archive", "--keep-latest", "0"]);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  const w273 = checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W273");
  expect(w273.map(({ line, id }: { line: number; id: string }) => [line, id])).toEqual([[damageAt(), "9"]]);
  expect(damageAt()).toBeLessThan(was);
});

test.skipIf(!archiveWrites)("#447: the commit gate judges the damaged region on the bytes it writes, whatever the writer judged", async () => {
  const { __commitWithArchiveForTest } = await import("../commit-seam.js");
  const path = await pointerAfterDamage("note");
  const before = readFileSync(path, "utf8");
  const { result } = await __commitWithArchiveForTest(path, (_, lines) => {
    const at = lines.findIndex((line) => line.startsWith("**Archive pointer**"));
    return { candidate: [...lines.slice(0, at), ...lines.slice(at + 3)], frames: [] };
  }, false, { judged: { source: before.split("\n").slice(0, -1), candidate: before.split("\n").slice(0, -1) } } as never);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).toMatch(W273_9);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#445: a whole close note frame raw HTML hides is named W292 in receipts and in --fix-hashes, never W273", async () => {
  const path = await base();
  const heading = "### Close review #2 (2026-12-20)";
  const text = readFileSync(path, "utf8").replace(`\n${heading}\n`, `\n<div>\n${heading}\n`);
  writeFileSync(path, `${text.trimEnd()}\n\nAppendix prose cites 1a2b3c4d5e6f7a8b.\n`);
  const opener = readFileSync(path, "utf8").split("\n").indexOf("<div>") + 1;
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W292").map(({ line }: { line: number }) => line)).toEqual([opener]);
  const status = await run(["status", path, "1", "Watching", "--dry-run"]);
  expect(status.code, status.stderr).toBe(0);
  expect(status.stderr).toContain(`note: existing W292 left unchanged (L${opener})`);
  expect(status.stderr).not.toContain("W273");
  const fixed = await run(["sync", path, "--fix-hashes", "--dry-run"]);
  expect(fixed.code, fixed.stderr).toBe(0);
  expect(fixed.stderr).toContain(`close note history is hidden from rendering (W292 at L${opener})`);
  expect(fixed.stderr).not.toContain("W273");
});

test("#445: real damage is still W273 in the receipt and in --fix-hashes", async () => {
  const path = await base();
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n${OTHER_DAMAGE}Appendix prose cites 1a2b3c4d5e6f7a8b.\n`);
  const at = readFileSync(path, "utf8").split("\n").indexOf(OTHER_DAMAGE.split("\n")[0]!) + 1;
  expect((await run(["status", path, "1", "Watching", "--dry-run"])).stderr).toContain(`note: existing W273 left unchanged (L${at})`);
  expect((await run(["sync", path, "--fix-hashes", "--dry-run"])).stderr).toContain(`close note history is damaged (W273 at L${at})`);
});

/** Three open issues; the appendix holds only a hand-written damaged frame, so its heading is the boundary. */
async function headingBoundary(): Promise<string> {
  const dir = tempDir("issuemd-damaged-region-heading-");
  const path = join(dir, "l.md");
  const body = join(dir, "b.md");
  writeFileSync(body, "it breaks\n");
  for (const title of ["A", "B", "C"]) expect((await run(["new", path, "--title", title, "--body-file", body, "--create"])).code).toBe(0);
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n\n${OTHER_DAMAGE}`);
  expect(readFileSync(path, "utf8")).toMatch(/\n## Appendix\n(?:\n|<!--[^\n]*-->\n)*### Close review #9/u);
  expect(await codes(path)).toContain("W273");
  return path;
}

test.skipIf(!archiveWrites)("round 16 review: with the appendix heading as the boundary, blocks still go in at the top of the appendix", async () => {
  const path = await headingBoundary();
  for (const args of [["close", path, "1", "--status", "Fixed", "--no-criteria", "--note", "n1"], ["close", path, "2", "3", "--status", "Fixed", "--no-criteria", "--note", "batch"], ["close", path, "2", "--no-criteria"]]) {
    const result = await run([...args, "--dry-run"]);
    expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
  }
  // Its body kept, #1's note stays inline, at the top of the appendix.
  await applyPreview(["close", path, "1", "--status", "Fixed", "--no-criteria", "--keep-body", "--note", "n1"]);
  await applyPreview(["close", path, "2", "--no-criteria"]);
  const text = readFileSync(path, "utf8");
  const damage = OTHER_DAMAGE.trimEnd();
  expect(text).toContain(damage);
  expect(text.indexOf("issuemd:close-note:v1 key=1.1")).toBeLessThan(text.indexOf(damage));
});

test.skipIf(!archiveWrites)("round 16 review: a pointer after a frame raw HTML hides is refused with the step to unhide it", async () => {
  const path = await pointerAfterDamage("note");
  const text = readFileSync(path, "utf8");
  // Swap the hand-written damage for #3's own frame, hidden whole by a <div>.
  const frame = /### Close review #3 \(\d{4}-\d{2}-\d{2}\)\n[^]*?<!-- issuemd:close-note:end -->\n/u.exec(text)![0];
  writeFileSync(path, text.replace(frame, "").replace(OTHER_DAMAGE, `<div>\n${frame}</div>\n\n`));
  expect(await codes(path)).toContain("W292");
  const result = await run(["compact", path, "--closed-records", "--ids", "2", "--dry-run"]);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).toMatch(/### Close review #3 \(\d{4}-\d{2}-\d{2}\) at L\d+ is hidden from rendering: put a blank line before L\d+ to end the raw HTML block <div> at L\d+, then retry/u);
  expect(result.stderr).not.toContain("W273");
});

test.skipIf(!archiveWrites)("round 16 review: expunging an id whose pointer is after another id's damage is the gate's W273, nothing written", async () => {
  const path = await pointerAfterDamage("note");
  const before = readFileSync(path, "utf8");
  const result = await run(["expunge", path, "2", "--to", join(dirname(path), "out.md"), "--dry-run"]);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).toMatch(new RegExp(`issuemd: refusing to write; ${W273_9.source}`, "u"));
  expect(readFileSync(path, "utf8")).toBe(before);
});

// ---- Code review of round 16 ----

/** #3's note frame, then `region` right after its end (the boundary). */
async function afterBoundary(region: string): Promise<string> {
  const dir = tempDir("issuemd-damaged-region-gap-");
  const path = join(dir, "l.md");
  const body = join(dir, "b.md");
  writeFileSync(body, "it breaks\n");
  for (const title of ["A", "B", "C"]) expect((await run(["new", path, "--title", title, "--body-file", body, "--create"])).code).toBe(0);
  for (const args of [["--no-criteria", "--drop-body"], ["--note", "N3"]]) expect((await run(["close", path, "3", ...args])).code).toBe(0);
  const end = "<!-- issuemd:close-note:end -->\n";
  writeFileSync(path, readFileSync(path, "utf8").replace(end, `${end}${region}`));
  return path;
}

test.skipIf(!archiveWrites)("code review 16 I1: a line written into the blank gap above the region cannot change how the region reads", async () => {
  const { __commitWithArchiveForTest } = await import("../commit-seam.js");
  const damage = "### Close review #2 (2026-12-21)\n\nhand written\n";
  for (const [region, line] of [[`\n===\n\n${damage}`, "foo"], [`\n${damage}`, "<foo-bar>"], [`\n${damage}`, "~~~"]] as const) {
    const path = await afterBoundary(region);
    const before = readFileSync(path, "utf8");
    const { result } = await __commitWithArchiveForTest(path, (_, lines) => {
      const at = lines.indexOf("<!-- issuemd:close-note:end -->");
      return { candidate: [...lines.slice(0, at + 1), line, ...lines.slice(at + 2)], frames: [] };
    }, false);
    expect(result.code, `${line}: ${result.stderr}`).toBe(3);
    expect(result.stderr).toMatch(/refusing to write; W273 at L\d+ \(#2\)/u);
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test.skipIf(!archiveWrites)("code review 16 I2: expunging the id whose frame ends on the boundary is allowed, as moving it out is", async () => {
  const path = await afterBoundary("\n### Close review #2 (2026-12-21)\n\nhand written\n");
  const out = join(dirname(path), "out.md");
  await applyPreview(["expunge", path, "3", "--to", out]);
  expect(readFileSync(path, "utf8")).toContain("\n### Close review #2 (2026-12-21)\n\nhand written\n");
  expect(await codes(path)).toContain("W273");
});
