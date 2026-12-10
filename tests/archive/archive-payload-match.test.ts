import { expect, test } from "bun:test";
import { indexPayloads, matchArchivePayloads } from "../../src/archive-payload-match.js";

const reference = (texts: string[][], query: string[]) => query.length > 0 && texts.some((text) =>
  text.some((_, start) => query.every((line, offset) => text[start + offset] === line)));

test("matches overlapping and suffix payloads, but never across frame boundaries", () => {
  const queries = [["A", "B"], ["B"], ["B", "A"], ["A", ""], ["", "B"], [], ["B"], ["B "]];
  const index = indexPayloads(queries)!;
  index.scan(["A", "B"]);
  expect(index.matches()).toEqual([true, true, false, false, false, false, true, false]);
  index.scan(["A", "", "B "]);
  expect(index.matches()).toEqual([true, true, false, true, false, false, true, true]);
});

test("exact line matching agrees with the brute-force diagnostic oracle", () => {
  let seed = 12367;
  const between = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % n;
  const alphabet = ["", "中文", "a", " ab ", "<!-- issuemd:archive:end -->"];
  const lines = (max: number) => Array.from({ length: between(max + 1) }, () => alphabet[between(alphabet.length)]!);
  for (let i = 0; i < 200; i++) {
    const queries = Array.from({ length: 40 }, () => lines(8));
    const texts = Array.from({ length: 8 }, () => lines(25));
    const index = indexPayloads(queries)!;
    for (const text of texts) index.scan(text);
    expect(index.matches()).toEqual(queries.map((query) => reference(texts, query)));
  }
});

test("shared-prefix near misses consume each corpus line only once", () => {
  const count = 10_000;
  const queries = Array.from({length: 400}, (_, i) => [...Array<string>(50).fill("repeat"), String(i)]);
  let consumed = 0;
  const index = indexPayloads(queries)!;
  index.scan({ *[Symbol.iterator]() { for (let i = 0; i < count; i++) { consumed++; yield "repeat"; } } });
  expect(consumed).toBe(count);
  expect(index.matches().some(Boolean)).toBe(false);
});

test("long shared prefixes fit the index even when the summed query lengths exceed its budget", () => {
  const corpus = Array<string>(20_000).fill("repeat");
  const prefix = Array<string>(2048).fill("repeat");
  const queries = Array.from({ length: 128 }, (_, i) => [...prefix, String(i)]);
  let reads = 0;
  const tracked = new Proxy(corpus, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key) && ++reads > corpus.length * 2) {
        throw Error("shared-prefix paths must not rescan the corpus per query");
      }
      return Reflect.get(target, key, receiver);
    },
  });
  expect(matchArchivePayloads(queries, tracked, []).inLedger.size).toBe(0);
  expect(reads).toBe(corpus.length);
});
