import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { run } from "./cli.js";
import { lockPath } from "./lock.js";
import { round42Fixtures } from "../tests/round42-fixtures.js";

// Round 42 B6 (#253 criterion 2): `adopt` and `unlock` carry a `receipt` like
// every other write verb — `preview: …` on --dry-run, the plain verb sentence
// on apply. Their --json envelope is bespoke, so this pins the field directly.

const { fixture } = round42Fixtures("receipts");
const cafe = readFileSync(new URL("../fixtures/cafe-shaped.md", import.meta.url), "utf8");

test("adopt --dry-run --json receipt is a preview; an apply receipt is the plain verb", async () => {
  const path = fixture(cafe);
  const dry = JSON.parse((await run(["adopt", path, "--dry-run", "--json"])).stdout);
  expect(dry.ok).toBe(true);
  expect(dry.dryRun).toBe(true);
  expect(dry.receipt).toMatch(/^preview: /);
  const applied = JSON.parse((await run(["adopt", path, "--json"])).stdout);
  expect(applied.ok).toBe(true);
  expect(typeof applied.receipt).toBe("string");
  expect(applied.receipt.length).toBeGreaterThan(0);
  expect(applied.receipt.startsWith("preview: ")).toBe(false);
  expect(applied.receipt).toBe(dry.receipt.slice("preview: ".length));
});

test("unlock --dry-run --json receipt is a preview; --confirm receipt is the plain verb", async () => {
  const path = fixture();
  const dead = 999_999;
  const lock = lockPath(path);
  // A lock from this host whose pid is gone, old enough to remove.
  const lockBytes = `${dead}\nhost=${hostname()}\nstarted=2020-01-01T00:00:00.000Z\ntoken=abc\n`;
  writeFileSync(lock, lockBytes);
  const dry = JSON.parse((await run(["unlock", path, "--dry-run", "--json"])).stdout);
  expect(dry).toMatchObject({ ok: true, dryRun: true, removed: false });
  expect(dry.receipt).toMatch(/^preview: would remove the lock/);
  expect(readFileSync(lock, "utf8")).toBe(lockBytes);
  const applied = JSON.parse((await run(["unlock", path, "--confirm", "--json"])).stdout);
  expect(applied).toMatchObject({ ok: true, dryRun: false, removed: true });
  expect(applied.receipt).toMatch(/^removed the lock/);
  expect(existsSync(lock)).toBe(false);
});

test("unlock with no lock still says what it did", async () => {
  const path = fixture();
  const json = JSON.parse((await run(["unlock", path, "--dry-run", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.receipt).toMatch(/^preview: /);
});