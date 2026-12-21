import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { archiveMasks } from "../../src/ledger.js";
import { bodyVisibility, commentEnd, plainBodyFences, scanComments } from "../../src/scan.js";
import { canonical, makeFixture, tempDir } from "../kit.js";

// Round 18 (docs/superpowers/specs/2026-12-21-comment-lexer-design.md): where
// an HTML comment opens and closes is decided in one place.

test("a comment ends at the first --> from two past its opener: <!--> and <!---> are complete", () => {
  expect(commentEnd("<!-->", 0)).toBe(5);
  expect(commentEnd("<!--->", 0)).toBe(6);
  expect(commentEnd("<!---->", 0)).toBe(7);
  expect(commentEnd("a <!-- b --> c", 2)).toBe(12);
  expect(commentEnd("<!-- open", 0)).toBe(-1);
});

test("scanComments: spans, the state at the end of the line, and a reopen after a continued close", () => {
  const spans = (text: string, open = false) => {
    const seen: [number, number][] = [];
    const state = scanComments(text, open, undefined, (start, end) => seen.push([start, end]));
    return { seen, state };
  };
  expect(spans("a <!-- b --> c <!-- d")).toEqual({ seen: [[2, 12], [15, 21]], state: 15 });
  expect(spans("still inside", true)).toEqual({ seen: [[0, 12]], state: -2 });
  expect(spans("b --> x <!-- c", true)).toEqual({ seen: [[0, 5], [8, 14]], state: 8 });
  expect(spans("b --> x", true)).toEqual({ seen: [[0, 5]], state: -1 });
  expect(spans("<!--> tail")).toEqual({ seen: [[0, 5]], state: -1 });
});

test("skip is asked once per opener, in order, with where the scan started", () => {
  const asked: [number, number][] = [];
  const state = scanComments("x --> `<!--` <!-- y", true, (at, from) => {
    asked.push([at, from]);
    return at === 7;
  });
  expect(asked).toEqual([[7, 5], [13, 5]]);
  expect(state).toBe(13);
});

const both = (lines: string[]) => ({
  masks: archiveMasks(lines).comments,
  body: bodyVisibility(lines, plainBodyFences(lines).fenced).hidden,
});

test("an empty comment hides nothing after it, in both walks", () => {
  const seen = both(["", "<!--> tail", "### Issue 9: t", "x"]);
  expect(seen.masks).toEqual([false, false, false, false]);
  expect(seen.body.slice(2)).toEqual([false, false]);
});

test("a comment reopened on the line that closes another hides what follows, in both walks", () => {
  const seen = both(["", "<!-- a", "b --> x <!-- c", "### Issue 9: t", "-->", "y"]);
  expect(seen.masks).toEqual([false, true, true, true, true, false]);
  // A line that leaves a comment open is hidden, as an opener line always was.
  expect(seen.body).toEqual([false, true, true, true, true, false]);
});

const dir = tempDir("issuemd-comment-lexer-");
let n = 0;
const codes = async (text: string) => {
  const path = makeFixture(dir, `${++n}.md`, text);
  return JSON.parse((await run(["check", path, "--json"])).stdout).warnings.map((warning: { code: string }) => warning.code);
};

test("check: a structural H2 after an empty comment is not hidden; one after a reopened comment is W262", async () => {
  expect(await codes(`${canonical.trimEnd()}\n\n<!--> note\n\n## Extra notes\n`)).not.toContain("W262");
  expect(await codes(`${canonical.trimEnd()}\n\n<!-- a\nb --> x <!-- c\n\n## Extra notes\n\n-->\n`)).toContain("W262");
});
