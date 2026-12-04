import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { inventoryCloseNotes } from "./close-notes.js";
import { bodyBlocks, parseLedger } from "./ledger.js";

const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

test("ledger-only close-note inventory is built once per lines array", () => {
  const ledger = parseLedger(canonical);
  const first = inventoryCloseNotes(ledger);
  const second = inventoryCloseNotes(ledger);
  expect(second).toBe(first);
});

test("a derived ledger view shares the inventory of the same lines", () => {
  const ledger = parseLedger(canonical);
  const first = inventoryCloseNotes(ledger);
  const second = inventoryCloseNotes({ ...ledger });
  expect(second).toBe(first);
});

test("ledgers without quoted notes do not rescan individual bodies to find closing fences", () => {
  const ledger = parseLedger(canonical);
  const ranges = new Set(bodyBlocks(ledger).map(({ line, end }) => `${line}:${end}`));
  expect(ranges.size).toBeGreaterThan(0);
  const slice = ledger.lines.slice.bind(ledger.lines);
  let rescans = 0;
  const lines = new Proxy(ledger.lines, {
    get(target, property, receiver) {
      if (property !== "slice") return Reflect.get(target, property, receiver);
      return (start?: number, end?: number) => {
        if (ranges.has(`${start}:${end}`)) rescans++;
        return slice(start, end);
      };
    },
  });
  expect(inventoryCloseNotes({ ...ledger, lines }).problems).toEqual([]);
  expect(rescans).toBe(0);
});

test("a different lines array gets its own inventory", () => {
  const a = inventoryCloseNotes(parseLedger(canonical));
  const b = inventoryCloseNotes(parseLedger(canonical));
  expect(b).not.toBe(a);
});