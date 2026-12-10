import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { constants, existsSync, linkSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { captureManifest, ledgerIdentityDigest, manifestPlanToken } from "../../src/body-manifest.js";
import { skipOnWin32, WIN32 } from "../kit.js";

const root = mkdtempSync(join(tmpdir(), "issuemd-manifest-"));
afterAll(() => rmSync(root, {recursive: true, force: true}));
let sequence = 0;
const supported = process.platform !== "win32" && typeof constants.O_NOFOLLOW === "number" &&
  typeof constants.O_NONBLOCK === "number" && typeof constants.O_DIRECTORY === "number";
function inputs(contents: string | Buffer = '{"version":1,"items":[{"id":"1","file":"body.md"}]}') {
  const prefix = `case-${++sequence}`;
  const ledger = join(root, `${prefix}-ledger.md`);
  const manifest = join(root, `${prefix}-manifest.json`);
  const body = join(root, "body.md");
  writeFileSync(ledger, "ledger");
  writeFileSync(body, "**验收判据**：可用。\n");
  writeFileSync(manifest, contents);
  return {ledger, manifest, body};
}

test("captures ordered regular bodies relative to the manifest", () => {
  const f = inputs();
  if (!supported) {
    expect(() => captureManifest(f.manifest, f.ledger)).toThrow("unavailable");
    return;
  }
  const result = captureManifest(f.manifest, f.ledger);
  expect(result.manifestPath).toBe(realpathSync(f.manifest));
  expect(result.ledger.path).toBe(realpathSync(f.ledger));
  expect(result.ledger.bytes).toEqual(Buffer.from("ledger"));
  expect(result.manifestParentIdentity).toBe(result.ledger.parentIdentity);
  expect(result.items).toHaveLength(1);
  expect(result.items[0]).toMatchObject({id: "1", path: realpathSync(f.body), bytes: Buffer.from("**验收判据**：可用。\n")});
});

test("rejects duplicate keys, duplicate IDs, invalid schema and invalid UTF-8", () => {
  const bad: (string | Buffer)[] = [
    '{"version":1,"version":1,"items":[{"id":"1","file":"body.md"}]}',
    '{"version":1,"\\u0076ersion":1,"items":[{"id":"1","file":"body.md"}]}',
    '{"version":1,"items":[{"id":"1","file":"body.md","file":"body.md"}]}',
    '{"version":1,"items":[{"id":"1","file":"body.md"},{"id":"1","file":"body.md"}]}',
    '{"version":1,"items":[{"id":"01","file":"body.md"}]}',
    '{"version":1,"items":[]}',
    '{"version":1,"items":[{"id":"1","file":""}]}',
    '{"version":1,"extra":true,"items":[{"id":"1","file":"body.md"}]}',
    Buffer.from([0xff]),
  ];
  for (const source of bad) {
    const f = inputs(source);
    expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  }
});

test("preserves item order and rejects repeated paths or hard links", () => {
  if (!supported) return;
  const f = inputs();
  const second = join(root, `second-${++sequence}.md`);
  writeFileSync(second, "second\n");
  writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id:"2", file:second}, {id:"1", file:f.body}]}));
  expect(captureManifest(f.manifest, f.ledger).items.map((item) => item.id)).toEqual(["2", "1"]);
  writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id:"2", file:second}, {id:"1", file:second}]}));
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  const alias = join(root, `body-alias-${++sequence}`);
  linkSync(second, alias);
  writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id:"2", file:second}, {id:"1", file:alias}]}));
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
});

test("accepts a manifest BOM but rejects bare CR and invalid UTF-8 in a body", () => {
  if (!supported) return;
  const f = inputs(Buffer.from('﻿{"version":1,"items":[{"id":"1","file":"body.md"}]}'));
  expect(captureManifest(f.manifest, f.ledger).items[0]!.bytes.length).toBeGreaterThan(0);
  writeFileSync(f.body, Buffer.from([0xff]));
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  writeFileSync(f.body, "a\rb");
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
});

test("rejects symlinks, FIFOs and hard-link aliases without modifying inputs", () => {
  if (!supported) return;
  const f = inputs();
  const link = join(root, `link-${++sequence}`);
  symlinkSync(f.body, link);
  writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id: "1", file: link}]}));
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  const alias = join(root, `alias-${++sequence}`);
  linkSync(f.ledger, alias);
  writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id: "1", file: alias}]}));
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  if (!skipOnWin32(WIN32.fifo)) {
    const fifo = join(root, `fifo-${++sequence}`);
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id: "1", file: fifo}]}));
    expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  }
});

test("case variants are aliases only when the filesystem resolves them to one input", () => {
  if (!supported) return;
  const f = inputs();
  const spelled = join(root, `Case-Body-${++sequence}.md`);
  const variant = join(root, `case-body-${sequence}.md`);
  writeFileSync(spelled, "**验收判据**：可用。\n");
  writeFileSync(f.manifest, JSON.stringify({version: 1, items: [{id: "2", file: spelled}, {id: "1", file: variant}]}));
  if (existsSync(variant)) {
    expect(() => captureManifest(f.manifest, f.ledger)).toThrow("aliases another input or ledger");
  } else {
    writeFileSync(variant, "**验收判据**：第二项。\n", { flag: "wx" });
    expect(captureManifest(f.manifest, f.ledger).items.map(({ path }) => path)).toEqual([realpathSync(spelled), realpathSync(variant)]);
  }
});

test("rejects lossy surrogate paths and non-JSON plan values", () => {
  if (!supported) return;
  const f = inputs('{"version":1,"items":[{"id":"1","file":"\\ud800"}]}');
  writeFileSync(join(root, "�"), "**验收判据**：X\n");
  expect(() => captureManifest(f.manifest, f.ledger)).toThrow();
  expect(() => manifestPlanToken(new Date("2026-11-30T00:00:00Z"))).toThrow();
  expect(() => manifestPlanToken(Array(1))).toThrow();
  const sparse = Array(1) as unknown[] & { extra?: number };
  sparse.extra = 1;
  expect(() => manifestPlanToken(sparse)).toThrow();
  expect(() => manifestPlanToken(Buffer.from("a"))).toThrow();
});

test("plan tokens are canonical and bind the captured contents", () => {
  expect(manifestPlanToken({b: 2, a: 1})).toBe(manifestPlanToken({a: 1, b: 2}));
  expect(manifestPlanToken({a: 1})).not.toBe(manifestPlanToken({a: 2}));
  expect(manifestPlanToken({a: 1})).toMatch(/^v1:[0-9a-f]{64}$/);
});

// Round 73 fix wave: the golden replay rewrites every identity digest into its
// own sandbox's (scripts/golden-replay.mjs), so the corpus cannot see a change
// to this value. Pin it here: it is half of every --if-unchanged token.
test("ledgerIdentityDigest is pinned: 16 hex of sha256(real path NUL dev:ino of its directory)", () => {
  if (!skipOnWin32("the pinned value is of a POSIX path; on Windows the same spelling resolves under a drive letter")) {
    expect(ledgerIdentityDigest("/nonexistent-issuemd-fixture/ledger.md")).toBe("2bfd7737690478a2");
  }
  const f = inputs();
  const real = realpathSync(f.ledger);
  const parent = statSync(dirname(real));
  const expected = createHash("sha256").update(`${real}\0${parent.dev}:${parent.ino}`, "utf8").digest("hex").slice(0, 16);
  expect(ledgerIdentityDigest(f.ledger)).toBe(expected);
  expect(ledgerIdentityDigest(relative(process.cwd(), f.ledger))).toBe(expected);
});
