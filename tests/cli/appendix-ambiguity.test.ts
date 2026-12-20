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
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir } from "../kit.js";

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
