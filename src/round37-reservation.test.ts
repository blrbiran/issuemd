import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, type FrameInput } from "./archive-file.js";
import { freedIds } from "./drop.js";
import { parseLedger } from "./ledger.js";
import { reservedProseReferences } from "./ledger-search.js";

// Round 37 C, Task 5 (spec §15.2): a `#N` cited only inside an archived
// evidence/section/criteria frame stays reserved, so `new` never reissues it.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-reserve-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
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

// root reads a mode-000 file anyway, so the refusal cannot be staged there.
test.skipIf(process.getuid?.() === 0)("unreadable archive file: new warns and still allocates", async () => {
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
