import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { compactPlanToken, ledgerIdentity, manifestPlanToken, parsePlanToken, planToken } from "../../src/body-manifest.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 39 §5.1 / §12 item 7 (#229/#230): a v2 plan token carries the
// preview's date, and applying it writes that date into the frames the plan
// verb itself writes, so a preview made before midnight still applies after.
// --if-unchanged paths keep using the write date.

const root = tempDir("issuemd-round39-plan-date-");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md"), manifest: join(dir, "m.json") };
};
const read = (path: string) => readFileSync(path, "utf8");
const TOKEN = /plan: ((?:v[123]|e1):\S+)/;
const planOf = (stderr: string) => TOKEN.exec(stderr)![1]!;
const on = (date: string) => { process.env.ISSUEMD_TEST_DATE = date; };

beforeEach(() => { process.env.ISSUEMD_TEST_HOOKS = "1"; });
afterEach(() => {
  delete process.env.ISSUEMD_TEST_HOOKS;
  delete process.env.ISSUEMD_TEST_DATE;
});

test("planToken / parsePlanToken: v2 carries a real calendar date; v1 parses without one", () => {
  const token = planToken({ a: 1 }, "2026-12-01");
  expect(token).toMatch(/^v2:2026-12-01:[0-9a-f]{64}$/);
  // The date is hashed: the same plan on another day is another digest.
  expect(token.slice("v2:2026-12-01:".length)).not.toBe(planToken({ a: 1 }, "2026-12-02").slice("v2:2026-12-02:".length));
  expect(token.slice("v2:2026-12-01:".length)).not.toBe(manifestPlanToken({ a: 1 }).slice(3));
  expect(parsePlanToken(token)).toEqual({ version: 2, date: "2026-12-01", hash: token.slice(14) });
  expect(parsePlanToken(manifestPlanToken({ a: 1 }))).toEqual({ version: 1, hash: manifestPlanToken({ a: 1 }).slice(3) });
  for (const bad of [`v2:2026-02-30:${"0".repeat(64)}`, `v2:2026-13-01:${"0".repeat(64)}`, `v2:2026-1-01:${"0".repeat(64)}`,
    `v2:${"0".repeat(64)}`, `v3:2026-12-01:${"0".repeat(64)}`, `v1:2026-12-01:${"0".repeat(64)}`, `v2:2026-12-01:${"0".repeat(63)}`]) {
    expect(parsePlanToken(bad)).toBeUndefined();
  }
  expect(parsePlanToken(`v2:2028-02-29:${"0".repeat(64)}`)).toMatchObject({ version: 2, date: "2028-02-29" });
});

test.skipIf(!archiveWrites)("close --note token from 12-01 applies on 12-02 (open issue): note, items record and archive frame keep 12-01", async () => {
  const f = fresh(canonical.replace("**期望**：可拖拽并记忆。", "**期望**：可拖拽并记忆。\n\n一段散文，备份到归档文件。"));
  on("2026-12-01");
  const args = ["close", f.path, "2", "--status", "已修", "--note", "reviewed"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const token = planOf(preview.stderr);
  expect(token).toMatch(/^v2:2026-12-01:[0-9a-f]{64}$/);
  on("2026-12-02");
  const applied = await run([...args, "--if-plan", token]);
  expect(applied.code).toBe(0);
  const text = read(f.path);
  expect(text).toContain("2026-12-01");
  expect(text).not.toContain("2026-12-02");
  expect(read(f.archive)).toContain("date=2026-12-01");
  expect(read(f.archive)).not.toContain("2026-12-02");
});

test("close --note token from 12-01 applies on 12-02 (already closed issue)", async () => {
  const f = fresh();
  on("2026-11-30");
  expect((await run(["close", f.path, "2", "--drop-body"])).code).toBe(0);
  on("2026-12-01");
  const args = ["close", f.path, "2", "--note", "late review"];
  const token = planOf((await run([...args, "--dry-run"])).stderr);
  expect(token).toMatch(/^v2:2026-12-01:/);
  on("2026-12-02");
  expect((await run([...args, "--if-plan", token])).code).toBe(0);
  const view = JSON.parse((await run(["show", f.path, "2", "--json"])).stdout);
  expect(view.closeNotes).toEqual([expect.objectContaining({ key: "2.1", text: "late review", date: "2026-12-01" })]);
  expect(read(f.path)).not.toContain("2026-12-02");
});

test.skipIf(!archiveWrites)("compact refuses a v1 token from before full evidence selection without writing", async () => {
  const f = fresh(canonical.replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n"));
  on("2026-12-01");
  const args = ["compact", f.path, "--bodies", "keep-latest=1"];
  const preview = await run([...args, "--dry-run"]);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(preview.stderr)![1]!;
  const options = { bodies: 1, keep: [], sections: [], criteriaManifest: false, selection: 3 };
  const v1 = compactPlanToken(snapshot, options, undefined, ledgerIdentity(f.path), "2026-12-01", { version: 1, hash: "" });
  expect(v1).toMatch(/^v1:[0-9a-f]{64}$/);
  expect(planOf(preview.stderr)).toMatch(/^e1:2026-12-01:/);
  const applied = await run([...args, "--if-plan", v1]);
  expect(applied.code).toBe(4);
  expect(applied.stderr).toContain("re-run --dry-run");
  expect((await run([...args, "--if-plan", planOf(preview.stderr)])).code).toBe(0);
  expect(read(f.archive)).toContain("date=2026-12-01");
  // A JSON preview carries the v2 token too.
  const json = fresh();
  const viaJson = JSON.parse((await run(["close", json.path, "2", "--status", "已修", "--note", "n", "--drop-body", "--dry-run", "--json"])).stdout);
  expect(viaJson.plan).toMatch(/^v2:2026-12-01:[0-9a-f]{64}$/);
});

test("a v2 token whose date is not a real day is a usage error (exit 2) for every plan verb", async () => {
  const f = fresh();
  writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: null }]));
  const bad = `v2:2026-02-30:${"0".repeat(64)}`;
  const cases = [
    ["close", f.path, "2", "--status", "已修", "--note", "n", "--drop-body", "--if-plan", bad],
    ["close", f.path, "--criteria-manifest", f.manifest, "--if-plan", bad],
    ["body", f.path, "--from-manifest", f.manifest, "--if-plan", bad],
    ["compact", f.path, "--bodies", "keep-latest=1", "--if-plan", bad],
  ];
  for (const args of cases) {
    const result = await run(args);
    expect({ args, code: result.code }).toEqual({ args, code: 2 });
    expect(result.stderr).toContain(args[0] === "compact" ? "v3, v2 or v1 token" : "(v2:DATE:HASH, or v1:HASH)");
  }
  expect(read(f.path)).toBe(canonical);
  // A well-formed v2 token that does not match is exit 4, as for v1.
  expect((await run(["close", f.path, "2", "--status", "已修", "--note", "n", "--drop-body", "--if-plan", `v2:2026-12-01:${"0".repeat(64)}`])).code).toBe(4);
  expect(read(f.path)).toBe(canonical);
});

const ROUNDS2 = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  "",
  "**第三轮复核（2026-11-20）**：已修一半。",
];
const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";

test.skipIf(!archiveWrites)("compact token carries the preview date: archive frames say date=12-01 when applied on 12-02", async () => {
  const f = fresh(canonical.replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n"));
  writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: "只支持常青" }]));
  const args = ["compact", f.path, "--bodies", "keep-latest=1", "--criteria-manifest", f.manifest];
  on("2026-12-01");
  const token = planOf((await run([...args, "--dry-run"])).stderr);
  expect(token).toMatch(/^v3:2026-12-01:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
  on("2026-12-02");
  const applied = await run([...args, "--if-plan", token]);
  expect(applied.code).toBe(0);
  expect(read(f.archive)).toContain("date=2026-12-01");
  expect(read(f.archive)).not.toContain("2026-12-02");
  expect(read(f.path)).not.toContain("2026-12-02");
});

test.skipIf(!archiveWrites)("close --criteria-manifest and body --from-manifest apply a 12-01 token on 12-02", async () => {
  const f = fresh();
  writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: null }]));
  on("2026-12-01");
  const token = planOf((await run(["close", f.path, "--criteria-manifest", f.manifest, "--dry-run"])).stderr);
  expect(token).toMatch(/^v2:2026-12-01:/);
  on("2026-12-02");
  expect((await run(["close", f.path, "--criteria-manifest", f.manifest, "--if-plan", token])).code).toBe(0);
  expect(read(f.archive)).toContain("date=2026-12-01");
  expect(read(f.archive)).not.toContain("2026-12-02");

  const g = fresh();
  const item = join(g.dir, "2.md");
  writeFileSync(item, "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n");
  writeFileSync(g.manifest, JSON.stringify({ version: 1, items: [{ id: "2", file: "2.md" }] }));
  on("2026-12-01");
  const preview = await run(["body", g.path, "--from-manifest", g.manifest, "--dry-run"]);
  const bodyToken = planOf(preview.stderr);
  expect(bodyToken).toMatch(/^v2:2026-12-01:/);
  on("2026-12-02");
  expect((await run(["body", g.path, "--from-manifest", g.manifest, "--if-plan", bodyToken])).code).toBe(0);
  expect(read(g.path)).toContain("**根因**：宽度写死。");
});

test("reviewed append writes the date shown in the preview, even after midnight", async () => {
  const f = fresh();
  const input = join(f.dir, "a.md");
  writeFileSync(input, "普通一段。\n");
  const args = ["body", f.path, "2", "--append", "--body-file", input];
  on("2026-12-01");
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  expect(preview.diff).toContain("复测记录（2026-12-01）");
  const guard = preview.ifUnchanged;
  on("2026-12-02");
  expect((await run([...args, "--if-unchanged", guard])).code).toBe(0);
  expect(read(f.path)).toContain("复测记录（2026-12-01）");
  expect(read(f.path)).toContain("issuemd:seq 1 2026-12-01");
  expect(existsSync(f.archive)).toBe(false);
});

test("a reviewed body token cannot be truncated or combined with a second gate", async () => {
  const f = fresh();
  const input = join(f.dir, "a.md");
  writeFileSync(input, "**现象**：另一个现象。\n\n**验收判据**：重启后保持上次宽度。\n");
  const args = ["body", f.path, "2", "--body-file", input];
  on("2026-12-01");
  const { ifUnchanged: reviewed } = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  const legacy = reviewed.slice(0, 65);
  for (const tokens of [[legacy], [legacy, reviewed], [reviewed, legacy]]) {
    const result = await run([...args, ...tokens.flatMap((token) => ["--if-unchanged", token]), "--json"]);
    // Two different gates are a usage error before anything is read (#403); one truncated gate is stale (4).
    expect(result.code).toBe(tokens.length > 1 ? 2 : 4);
    expect(read(f.path)).toBe(canonical);
  }
  const forgedDate = reviewed.replace("-2026-12-01-", "-2026-12-02-");
  expect((await run([...args, "--if-unchanged", forgedDate])).code).toBe(4);
  expect(read(f.path)).toBe(canonical);
  expect((await run([...args, "--if-unchanged", reviewed])).code).toBe(0);
});

test.skipIf(!archiveWrites)("a dated token whose date was edited exits 4 for every plan verb and writes nothing", async () => {
  const forge = (token: string) => token.replace(/^(v[23]):\d{4}-\d{2}-\d{2}:/, "$1:2099-01-01:");
  on("2026-12-01");
  const cases: { f: ReturnType<typeof fresh>; args: string[] }[] = [];
  {
    const f = fresh();
    cases.push({ f, args: ["close", f.path, "2", "--status", "已修", "--note", "reviewed"] });
  }
  {
    const f = fresh();
    expect((await run(["close", f.path, "2", "--drop-body"])).code).toBe(0);
    cases.push({ f, args: ["close", f.path, "2", "--note", "late"] });
  }
  {
    const f = fresh();
    writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: null }]));
    cases.push({ f, args: ["close", f.path, "--criteria-manifest", f.manifest] });
  }
  {
    const f = fresh();
    writeFileSync(join(f.dir, "2.md"), "**现象**：改写。\n**根因**：宽度写死。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n");
    writeFileSync(f.manifest, JSON.stringify({ version: 1, items: [{ id: "2", file: "2.md" }] }));
    cases.push({ f, args: ["body", f.path, "--from-manifest", f.manifest] });
  }
  {
    const f = fresh(canonical.replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n"));
    writeFileSync(f.manifest, JSON.stringify([{ id: "5", summary: "只支持常青" }]));
    cases.push({ f, args: ["compact", f.path, "--bodies", "keep-latest=1", "--criteria-manifest", f.manifest] });
  }
  for (const { f, args } of cases) {
    const preview = await run([...args, "--dry-run"]);
    expect({ args, code: preview.code }).toEqual({ args, code: 0 });
    const before = read(f.path);
    const forged = await run([...args, "--if-plan", forge(planOf(preview.stderr))]);
    expect({ args, code: forged.code }).toEqual({ args, code: 4 });
    expect(read(f.path)).toBe(before);
    expect(existsSync(f.archive) ? read(f.archive) : "").not.toContain("2099");
  }
});
