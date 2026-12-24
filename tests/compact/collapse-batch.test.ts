// Round 32 (C): many closed rows collapse with a few parses of the ledger. The
// one-id code is the reference: with and without batching, every output is the same.
import { expect, test } from "bun:test";
import { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame, type ArchiveRead, type FrameInput } from "../../src/archive-file.js";
import { serializeRecordPayload } from "../../src/frame-dependencies.js";
import { criteriaCellFingerprint } from "../../src/criteria-items-record.js";
import { idText } from "../../src/issue-id.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { parseLedger } from "../../src/ledger.js";
import { closeNotePointerLine, archivedPointerLine, recordPointerText } from "../../src/record-pointer.js";
import { closeNotePointerLabel } from "../../src/close-notes.js";
import { collapseClosedRows } from "../../src/write/collapse-closed.js";
import { __resetTestParseCounts, __setTestHook, __testParseCounts } from "../../src/io.js";
import { sectionHeading, tableColumns, VOCABULARIES, type Lang } from "../../src/vocabulary.js";
import { starterLines } from "../../src/start-ledger.js";

type Block = { id: string; lines: string[] };
const sha = (seed: number) => seed.toString(16).padStart(16, "0");

function parts(lang: Lang) {
  const words = VOCABULARIES[lang];
  const stamp = `${words.open}2026-01-01${words.close}`;
  return {
    v3: (id: string, body: string[]) => serializeKeptBodyV3(id, `t${id}`, body, words) as string[],
    v2: (id: string, body: string[]) => [`### #${id} t${id}${words.keptBodySuffix}`, "<!-- issuemd:kept-body:v2 -->", "<!-- issuemd:kept-body:start -->", ...body, "", "<!-- issuemd:kept-body:end -->"],
    legacy: (id: string, body: string[]) => [`### #${id} t${id}${words.keptBodySuffix}`, ...body],
    note: (id: string, n: number, body: string[]) => [`### ${words.closeNote} #${id}${stamp}`, `<!-- issuemd:close-note:v1 key=${id}.${n} lines=${body.length} -->`, "~~~", ...body, "~~~", "<!-- issuemd:close-note:end -->"],
    items: (id: string, cell: string, items: string[]) => [`### ${words.criteriaRecord} #${id}${stamp}`, `<!-- issuemd:criteria-items:v1 id=${id} cell=${criteriaCellFingerprint(cell)} lines=${items.length} -->`, "~~~", ...items, "~~~", "<!-- issuemd:criteria-items:end -->"],
    notePointers: (id: string, count: number) => [closeNotePointerLabel(id, count, words), ...Array.from({ length: count }, (_, at) => closeNotePointerLine(`${id}.${at + 1}`, sha(+id * 10 + at)))],
  };
}

function build(lang: Lang, rows: string[], appendix: string[], open: string[] = []): string[] {
  const words = VOCABULARIES[lang];
  const lines = starterLines(lang);
  const put = (kind: "open" | "closed", added: string[]) => {
    const at = lines.indexOf(`| ${tableColumns(words, kind).join(" | ")} |`);
    lines.splice(at + 2, 0, ...added);
  };
  put("closed", rows);
  put("open", open);
  const at = lines.indexOf(sectionHeading(words, "appendix"));
  return [...lines.slice(0, at + 1), ...appendix];
}

const NO_ARCHIVE = { parsed: undefined } as unknown as ArchiveRead;

function collapse(lines: string[], batch: boolean, only?: ReadonlySet<string>, archive = NO_ARCHIVE) {
  const text = lines.join("\n") + "\n";
  const ledger = parseLedger(text);
  const rows = ledger.rows.closed.filter((row) => row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end && (!only || only.has(idText(row.ids[0]!))));
  try {
    return collapseClosedRows({ loaded: { lines: ledger.lines, doc: { finalNewline: true } }, ledger } as never, rows, archive, "2026-02-02", "v", batch);
  } catch (error) { return { threw: (error as Error).message }; }
}

/** How many ids `work` collapsed in one edit with others. */
function batchedIn(work: () => void): number {
  let ids = 0;
  const before = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const previous = __setTestHook((stage) => { ids += Number(/^collapse-together:(\d+)$/u.exec(stage)?.[1] ?? 0); });
  try { work(); return ids; }
  finally { __setTestHook(previous); if (before === undefined) delete process.env.ISSUEMD_TEST_HOOKS; else process.env.ISSUEMD_TEST_HOOKS = before; }
}

/** Characters parsed by `work`: a cost no machine load changes. */
function parsed(work: () => void): number {
  const before = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __resetTestParseCounts();
  try { work(); return __testParseCounts().characters; }
  finally { if (before === undefined) delete process.env.ISSUEMD_TEST_HOOKS; else process.env.ISSUEMD_TEST_HOOKS = before; }
}

/** Mulberry32: the same ledgers on every run. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function sample(seed: number) {
  const next = random(seed);
  const chance = (p: number) => next() < p;
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
  // A third of the ledgers are ordinary; the rest carry rarer shapes.
  const odd = chance(0.67) ? 0.12 : 0;
  const lang: Lang = chance(0.5) ? "zh" : "en";
  const make = parts(lang);
  const words = VOCABULARIES[lang];
  /** A wrong count, no heading, or no marker: E131, with and without an id. */
  const damaged = (lines: string[]) => pick([[...lines.slice(0, 3), "extra", ...lines.slice(3)], lines.slice(1), [lines[0]!, ...lines.slice(2)], [...lines, "", ...lines]]);
  const ids = Array.from({ length: 2 + Math.floor(next() * 9) }, (_, at) => String(at + 1));
  const blocks: Block[] = [], pointers: string[] = [], rows: string[] = [];
  const body = (id: string) => [
    `**${words.symptom}**${words.colon ?? "："}text ${id}`,
    ...(chance(0.3) ? ["", `see #${pick(ids)}`] : []),
    ...(chance(odd / 2) ? ["", `only here #${40 + Math.floor(next() * 3)}`] : []),
    ...(chance(0.3) ? ["", "```", "### not a heading", "```"] : []), ...(chance(0.2) ? ["", "    indented"] : []),
  ];
  for (const id of ids) {
    // Round 33: long criteria leave the table, listed or not.
    const items = chance(0.4) ? ["one ".repeat(20).trim(), "two ".repeat(20).trim()] : ["one", "two"];
    const listed = chance(0.4);
    const cell = listed ? `1. ${items[0]}；2. ${items[1]}` : chance(0.4) ? `c${id} ${"long ".repeat(30).trim()}` : `c${id}`;
    let row = `| ${id} | ${words.lang === "zh" ? "已修" : "Fixed"} | P1 | t${id} | ${cell} |`;
    if (chance(odd / 3)) row = row.replace(" |", ` |`).replace(`| ${id} |`, `| ${id}, ${+id + 60} |`);
    rows.push(row);
    if (chance(odd / 3)) rows.push(row);
    if (chance(0.7)) blocks.push({ id, lines: pick([make.v3, make.v3, make.v3, make.v2, ...(chance(odd * 2) ? [make.legacy] : [])])(id, body(id)) });
    else if (chance(0.4)) pointers.push(archivedPointerLine(id, sha(+id), "body"));
    if (chance(0.25)) blocks.push({ id, lines: make.note(id, 1, [`note ${id}`]) });
    else if (chance(0.15)) blocks.push({ id, lines: make.notePointers(id, 1 + Math.floor(next() * 2)) });
    if (listed && chance(0.7)) blocks.push({ id, lines: chance(odd) ? damaged(make.items(id, cell, items)) : make.items(id, chance(0.2) ? "old" : cell, items) });
    if (chance(odd / 4)) blocks.push({ id, lines: make.note(id, 3, ["gap"]).slice(0, chance(0.5) ? undefined : 4) });
  }
  if (chance(0.4)) blocks.sort(() => next() - 0.5);
  if (chance(0.3)) blocks.splice(Math.floor(next() * blocks.length), 0, { id: "", lines: pick([["prose"], ["  - indented prose"], ["### Notes", "", "text #3"], ["- a", "", "  b"]]) });
  const gap = () => chance(odd) ? pick([[], ["", ""], [" "], ["", "", ""]]) : [""];
  if (chance(odd)) blocks.splice(Math.floor(next() * blocks.length), 0, { id: "", lines: [archivedPointerLine("30", sha(30), "body")] });
  const appendix = [
    ...(chance(0.3) ? ["<!-- issuemd:auto -->"] : []), ...(chance(0.2) ? ["", "intro prose"] : []), ...gap(),
    ...(pointers.length ? [...(chance(odd) ? pointers.reverse() : pointers), ...gap()] : []),
    ...blocks.flatMap(({ lines }, at) => [...lines, ...(at === blocks.length - 1 && chance(0.5) ? [] : gap())]),
  ];
  return { lines: build(lang, rows, appendix, chance(0.3) ? [`| 50 | ${lang === "zh" ? "未决" : "Open"} | P1 | t50 |`] : []), only: chance(0.3) ? new Set(ids.filter(() => chance(0.6))) : undefined, odd };
}

test("batched and one at a time give the same bytes, frames and reasons", () => {
  const batched = { ordinary: 0, odd: 0 };
  const shapes = { moved: 0, skipped: 0, left: 0, stale: 0, threw: 0, shortened: 0 };
  const [from, to] = (process.env.ISSUEMD_COLLAPSE_SEEDS ?? "1-200").split("-").map(Number) as [number, number];
  for (let seed = from; seed <= to; seed++) {
    const { lines, only, odd } = sample(seed);
    let one!: ReturnType<typeof collapse>, many!: ReturnType<typeof collapse>;
    one = collapse(lines, false, only);
    const together = batchedIn(() => { many = collapse(lines, true, only); });
    if (!("threw" in one)) { batched[odd ? "odd" : "ordinary"] += together; }
    if (JSON.stringify(one) !== JSON.stringify(many)) {
      expect({ seed, ...many }).toEqual({ seed, ...one } as never);
    }
    if ("threw" in one) { shapes.threw++; continue; }
    shapes.moved += one.migrated.length; shapes.skipped += one.skipped.length; shapes.left += one.leftBodies.length; shapes.stale += one.staleCriteriaRecords.length;
    shapes.shortened += one.lines.filter((line) => /（全文已外移）|\(full text in archive\)/u.test(line)).length;
  }
  // The generator reaches what it is for, and ordinary ledgers do take the batch.
  expect(batched.ordinary).toBeGreaterThan(20);
  expect(batched.odd).toBeGreaterThan(20);
  for (const [shape, count] of Object.entries(shapes)) if (shape !== "threw") expect(count, shape).toBeGreaterThan(5);
}, 60_000);


/** `n` closed rows to collapse, with as many open rows, plain closed rows and lines of prose around them. */
function grown(n: number, stuck?: number): string[] {
  const make = parts("en");
  const ids = Array.from({ length: n }, (_, at) => String(at + 1));
  const blocks = ids.flatMap((id) => ["", ...make.v3(id, ["**Symptom**: x", "", +id === stuck ? `only #${2 * n}` : `see #${(+id % n) + 1}`]), ...(+id % 3 ? [] : ["", ...make.note(id, 1, ["n"])])]);
  // #2n has no row when only the stuck body holds it.
  const plain = ids.slice(0, stuck ? -1 : undefined).map((id) => `| ${+id + n} | Fixed | P2 | t | c |`);
  return build("en", [...ids.map((id) => `| ${id} | Fixed | P1 | t${id} | c${id} |`), ...plain], [...blocks, "", "### Notes", "", ...ids.map((id) => `prose ${id}`)],
    ids.map((id) => `| ${+id + 2 * n} | Open | P1 | t |`));
}

test("the work grows with the ledger, not with its square", () => {
  const cost = (n: number, stuck?: number) => parsed(() => {
    const result = collapse(grown(n, stuck), true);
    if ("threw" in result) throw new Error(result.threw);
    expect(result.leftBodies.length).toBe(stuck ? 1 : 0);
    expect(result.migrated.length).toBe(stuck ? n - 1 : n);
  });
  const [small, large] = [cost(60), cost(240)];
  expect(large / small).toBeLessThan(5);
  // One id that must stay costs a bisection, not a return to one at a time.
  const one = parsed(() => { collapse(grown(60, 31), false); });
  expect(cost(60, 31)).toBeLessThan(one / 3);
}, 60_000);

/** `n` closed rows whose records an older build wrote beside a cell in full. */
function recorded(n: number) {
  const words = VOCABULARIES.en;
  const frames: FrameInput[] = [];
  const rows = Array.from({ length: n }, (_, at) => {
    const id = String(at + 1), date = "2026-01-01";
    const items = [`first ${id} ${"x".repeat(80)}`, `second ${"y".repeat(80)}`];
    const cell = items.map((item, index) => `${index + 1}. ${item}`).join("；");
    const criteria = [cell, "", ...parts("en").items(id, cell, items)];
    const body = ["**Symptom**: x"];
    // Every third record holds no criteria frame, every fifth cell was edited since.
    const members = serializeRecordPayload([{ kind: "body", key: id, sha16: payloadSha(body).slice(0, 16) },
      ...(at % 3 ? [{ kind: "criteria" as const, key: id, sha16: payloadSha(criteria).slice(0, 16) }] : [])]);
    frames.push({ kind: "body", key: id, date, payload: body }, ...(at % 3 ? [{ kind: "criteria" as const, key: id, date, payload: criteria }] : []), { kind: "record", key: id, date, payload: members });
    return `| ${id} | Fixed | P1 | t${id} | ${at % 5 || !(at % 3) ? cell : `${cell} edited`} ${recordPointerText(id, payloadSha(members).slice(0, 16))} |`;
  });
  const text = [...ARCHIVE_HEADER("x.md", words), ...frames.flatMap((frame) => ["", ...serializeArchiveFrame(frame, words)])].join("\n") + "\n";
  return { lines: build("en", rows, []), archive: { name: "x.archive.md", parsed: parseArchive(Buffer.from(text)) } as unknown as ArchiveRead, cells: rows };
}

test("records older builds wrote are shortened row by row: same result, no other line touched, linear work", () => {
  const { lines, archive } = recorded(30);
  const [one, many] = [collapse(lines, false, undefined, archive), collapse(lines, true, undefined, archive)];
  expect(many).toEqual(one);
  if ("threw" in one) throw new Error(one.threw);
  expect(one.migrated).toEqual(Array.from({ length: 30 }, (_, at) => String(at + 1)));
  // Ids with no criteria frame, or one that holds an older cell, get a frame and with it a new record; the rest only change their row.
  const framed = Array.from({ length: 30 }, (_, at) => at).filter((at) => !(at % 3) || !(at % 5)).map((at) => String(at + 1));
  expect(one.frames.map(({ kind, key }) => `${kind} ${key}`)).toEqual(framed.flatMap((id) => [`criteria ${id}`, `record ${id}`]));
  expect(one.skipped).toEqual([]);
  const changed = lines.flatMap((line, at) => one.lines[at] === line ? [] : [one.lines[at]!]);
  expect(one.lines.length).toBe(lines.length);
  expect(changed.length).toBe(one.migrated.length);
  for (const line of changed) expect(line).toMatch(/\| 2 criteria \(full text in archive\) <!-- issuemd:archived kind=record [^>]+ --> \|$/u);
  const cost = (n: number) => { const input = recorded(n); return parsed(() => { collapse(input.lines, true, undefined, input.archive); }); };
  expect(cost(240) / cost(60)).toBeLessThan(5);
}, 60_000);
