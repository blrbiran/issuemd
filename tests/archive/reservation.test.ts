import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { __setTestHook } from "../../src/io.js";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha, type FrameInput } from "../../src/archive-file.js";
import { freedIds } from "../../src/drop.js";
import { parseLedger } from "../../src/ledger.js";
import { reservedProseReferences } from "../../src/ledger-search.js";
import { canonical, tempDir, skipOnWin32, WIN32 } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

// Round 37 C, Task 5 (spec §15.2): a `#N` cited only inside an archived
// evidence/section/criteria frame stays reserved, so `new` never reissues it.

const root = tempDir("issuemd-round37-reserve-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { path, archive: join(dir, "x.archive.md") };
};
const frame = (kind: FrameInput["kind"], key: string, payload: string[]): FrameInput =>
  ({ kind, key, date: "2026-12-02", payload, label: "第一轮复核", blocks: 1 });
const archiveText = (frames: FrameInput[]) =>
  [ARCHIVE_HEADER("x.md"), ...frames.map(serializeArchiveFrame)].map((block) => block.join("\n")).join("\n\n") + "\n";
const marker = (kind: string, key: string, payload: string[]) =>
  `<!-- issuemd:archived kind=${kind} key=${key} sha256=${payloadSha(payload).slice(0, 16)} -->`;

// The canonical ledger's next free id is 21.
const payload = ["**第一轮复核（2026-11-01）**：仍可复现，见本台账 #21。"];
const withPointer = canonical.replace(
  "**验收判据**：重启后保持上次宽度。\n",
  `**验收判据**：重启后保持上次宽度。\n\n**外移记录**：1 块旧轮次已外移到归档文件\n${marker("evidence", "2", payload)}\n`,
);
const moved = (kind: FrameInput["kind"] = "evidence") => {
  const f = fresh(withPointer);
  writeFileSync(f.archive, archiveText([{ ...frame(kind, kind === "section" ? "s-0123456789ab" : "2", payload), title: "复核记录" }]));
  return f;
};
const newIssue = (path: string) => run(["new", path, "--title", "next issue", "--dry-run"]);

test("without an archive, new would reuse the id that only the moved prose cited", async () => {
  const f = fresh(withPointer);
  const result = await newIssue(f.path);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("archived");
});

test("new skips an id cited only in moved evidence", async () => {
  const f = moved();
  const result = await run(["new", f.path, "--title", "next issue"]);
  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("22");
  expect(result.stderr).toContain("skipped #21 (reserved by a reference in archived evidence frame 2)");
});

test("section and criteria frames reserve too; body frames do not", async () => {
  for (const [kind, expected] of [["section", "22"], ["criteria", "22"], ["body", "21"]] as const) {
    const f = moved(kind);
    const result = await run(["new", f.path, "--title", "next issue"]);
    expect(result.stdout.trim()).toBe(expected);
  }
});

test("explicit --id of an archived-only reference registers it with a note", async () => {
  const f = moved();
  const result = await run(["new", f.path, "--title", "next issue", "--id", "21"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("registers #21 referenced in archived evidence frame 2");
});

test("freedIds after evidence move is empty", () => {
  const before = parseLedger(canonical.replace(
    "**验收判据**：重启后保持上次宽度。\n",
    `**验收判据**：重启后保持上次宽度。\n\n${payload[0]}\n`,
  ));
  const after = parseLedger(withPointer);
  expect(freedIds(before, after)).toContain("#21");
  expect(freedIds(before, after, { frames: [{ kind: "evidence", key: "2", payload }] })).toBe("");
});

test("reservedProseReferences reads frame payloads with the prose rules", () => {
  const ledger = parseLedger(canonical);
  const archive = { frames: [{ kind: "evidence", key: "2", payload: ["另一台账 Orca 的 #21 不算。", "", "见本台账 #19。", "", "另见 #400。"] }] };
  const ids = reservedProseReferences(ledger, archive).map(({ id }) => id);
  expect(ids).toEqual(["19"]);
});

test.each(["body", "criteria", "evidence", "record", "close-note"] as const)("a matching orphan %s holds its own exact id", async (kind) => {
  const f = fresh(canonical);
  const key = kind === "close-note" ? "21.1" : "21";
  writeFileSync(f.archive, archiveText([frame(kind, key, ["original history"])]));
  const before = await run(["new", f.path, "--title", "next issue", "--dry-run", "--json"]);
  expect(JSON.parse(before.stdout)).toMatchObject({ id: "22", skipped: [] });
  expect((await run(["new", f.path, "--title", "explicit issue", "--id", "21", "--dry-run"])).code).toBe(2);
});

test("an archived suffix holds only that suffix, not an unused bare id or sibling", async () => {
  const f = fresh(canonical.replace("## 怎么用", "<!-- issuemd:skipped: 21 -->\n\n## 怎么用"));
  writeFileSync(f.archive, archiveText([frame("body", "21b", ["original history"])]));
  for (const [id, code] of [["21", 0], ["21b", 2], ["21c", 0]] as const) {
    expect((await run(["new", f.path, "--title", "explicit issue", "--id", id, "--dry-run"])).code).toBe(code);
  }
});

test("a reviewed new cannot change its allocated id when history appears after preview", async () => {
  const f = fresh(canonical);
  const args = ["new", f.path, "--title", "next issue", "--json"];
  const before = await run([...args, "--dry-run"]);
  const reviewed = JSON.parse(before.stdout);
  expect(reviewed.id).toBe("21");
  writeFileSync(f.archive, archiveText([frame("body", "21", ["original history"])]));
  expect((await run([...args, "--if-unchanged", reviewed.ifUnchanged])).code).toBe(4);
  const next = JSON.parse((await run([...args, "--dry-run"])).stdout);
  expect(next.id).toBe("22");
  const applied = await run([...args, "--if-unchanged", next.ifUnchanged]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(JSON.parse(applied.stdout).id).toBe("22");
});

test("a previously unusable companion cannot acquire an owner during new", async () => {
  const f = fresh(canonical);
  mkdirSync(f.archive);
  const original = readFileSync(f.path);
  const env = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let replaced = false;
  const previous = __setTestHook((stage) => {
    if (stage !== "commit-check" || replaced) return;
    replaced = true;
    renameSync(f.archive, `${f.archive}.held`);
    writeFileSync(f.archive, archiveText([frame("body", "21", ["original history"])]));
  });
  try {
    expect((await run(["new", f.path, "--title", "next issue"])).code).toBe(4);
    expect(replaced).toBe(true);
    expect(readFileSync(f.path)).toEqual(original);
  } finally {
    __setTestHook(previous);
    if (env === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = env;
  }
});

test("a foreign archive does not reserve its own issue number in this ledger", async () => {
  const f = fresh(canonical);
  writeFileSync(f.archive, archiveText([frame("close-note", "21.1", ["foreign history"])]).replaceAll("x.md", "other.md"));
  const result = await run(["new", f.path, "--title", "next issue", "--dry-run", "--json"]);
  expect(JSON.parse(result.stdout).id).toBe("21");
});

// root reads a mode-000 file anyway, so the refusal cannot be staged there.
test.skipIf(process.getuid?.() === 0 || skipOnWin32(WIN32.posixModes))("unreadable archive file: new warns and still allocates", async () => {
  const f = moved();
  chmodSync(f.archive, 0o000);
  try {
    const result = await run(["new", f.path, "--title", "next issue"]);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("21");
    expect(result.stderr).toContain("warning: archive file x.archive.md is not usable");
  } finally {
    chmodSync(f.archive, 0o644);
  }
});
