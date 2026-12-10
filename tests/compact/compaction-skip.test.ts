import { expect, test } from "bun:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../../src/archive-file.js";
import { tempDir, archiveWrites } from "../kit.js";

// Round 38 rehearsal finding: in `--all-open` / `compact --bodies`, an id
// whose older rounds hold the only reference to a reserved id is skipped and
// named (round 37's skip-and-name contract), not a whole-batch exit 3; `check`
// agrees. A missing archive file with pointers still refuses the batch, and
// `check` says so instead of suggesting a command that will fail.

const dir = tempDir("issuemd-r38-compaction-skip-");
const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const stamp = (seq: number) => ` <!-- issuemd:seq ${seq} 2026-12-02 -->`;

let files = 0;
async function ledgerFile(bodies: string[]): Promise<string> {
  const sub = join(dir, `d${++files}`);
  const { mkdirSync } = await import("node:fs");
  mkdirSync(sub);
  const path = join(sub, "ledger.md");
  writeFileSync(path, template);
  for (let index = 0; index < bodies.length; index++) {
    const bodyFile = join(sub, `b${index}.md`);
    writeFileSync(bodyFile, `PLACEHOLDER-${index}\n\n**验收判据**\n- 甲\n`);
    expect((await run(["new", path, "--title", `t${index + 1}`, "--body-file", bodyFile])).code).toBe(0);
  }
  let text = readFileSync(path, "utf8");
  bodies.forEach((body, index) => {
    text = text.replace(`PLACEHOLDER-${index}\n`, body);
  });
  writeFileSync(path, text);
  return path;
}

const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
/** `body PATH ...args --to-archive`: preview, then apply with the preview's snapshot. */
async function bodyApply(path: string, args: string[]) {
  const preview = await run(["body", path, ...args, "--dry-run"]);
  if (preview.code !== 0) return preview;
  return run(["body", path, ...args, "--if-unchanged", snapshot(preview.stderr)]);
}

const stamped = [`**复测记录（2026-11-01）**${stamp(1)}`, "一轮", "", `**复测记录（2026-11-02）**${stamp(2)}`, "二轮", "", `**复测记录（2026-11-03）**${stamp(3)}`, "三轮", ""].join("\n");
// The old round holds the only reference to #485: `本台账：` above makes it
// local, and the archive frame, read alone, loses that declaration. (Round 39
// #248: a numbered table in the round no longer frees its ids, so it is no
// longer the fixture here; see round39-table-reservations.test.ts.)
const cited = ["本台账：", `**复测记录（2026-11-01）**${stamp(1)}`, "一轮 #485", "",
  `**复测记录（2026-11-02）**${stamp(2)}`, "二轮", ""].join("\n");

test.skipIf(!archiveWrites)("--all-open skips and names an id whose move would free referenced ids; the rest moves", async () => {
  const path = await ledgerFile([cited, stamped]);
  const dry = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  const text0 = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(text0.code).toBe(0);
  expect(text0.stderr).toContain("#1 skip: moving its older rounds would free ids they reserve by reference (#485)");
  expect(text0.stderr).not.toContain("#1 total:");
  const items = JSON.parse(dry.stdout).items as { id: string; runs: unknown[]; skip?: { reason: string; ids: string[] } }[];
  const one = items.find((item) => item.id === "1")!;
  expect(one.runs).toEqual([]);
  expect(one.skip).toEqual({ reason: "would free referenced ids", ids: ["#485"] });
  expect(items.find((item) => item.id === "2")!.runs.length).toBe(1);

  const written = await bodyApply(path, ["--all-open", "--to-archive", "--keep-latest", "1"]);
  expect(written.code).toBe(0);
  expect(written.stderr).toContain("#1 skip:");
  const text = readFileSync(path, "utf8");
  expect(text).toContain("一轮 #485");
  expect(text).not.toContain("一轮\n\n**复测记录（2026-11-02）**" + stamp(2) + "\n二轮\n\n**复测记录（2026-11-03）**");
  expect((await run(["check", path])).code).toBe(0);
});

test.skipIf(!archiveWrites)("the single-id form still refuses with exit 3", async () => {
  const path = await ledgerFile([cited]);
  const before = readFileSync(path);
  const result = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toMatch(/would free ids they reserve by reference \(#485 at L\d+\)/);
  expect(readFileSync(path)).toEqual(before);

  // The history can independently retain that reservation. Exercise the new
  // projection through the write guard, not just by observing a scan hook.
  const frame = serializeArchiveFrame({ kind: "evidence", key: "1", date: "2026-12-02", label: "历史", blocks: 1,
    payload: ["本台账：", "见 #485。"] });
  writeFileSync(join(path, "..", "ledger.archive.md"), [...ARCHIVE_HEADER("ledger.md"), "", ...frame, ""].join("\n"), { flag: "wx" });
  const allowed = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(allowed.code).toBe(0);
  expect(allowed.stdout).toContain("-一轮 #485");
  expect(readFileSync(path)).toEqual(before);
});

test.skipIf(!archiveWrites)("compact --bodies skips the id too", async () => {
  const path = await ledgerFile([cited, stamped]);
  const dry = await run(["compact", path, "--bodies", "keep-latest=1", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("#1 skip: moving its older rounds would free ids");
  const token = /plan: (v3:\S+)/.exec(dry.stderr)![1]!;
  const written = await run(["compact", path, "--bodies", "keep-latest=1", "--if-plan", token]);
  expect(written.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("一轮 #485");
});

test.skipIf(!archiveWrites)("check lists the id under skipped, not candidates", async () => {
  const path = await ledgerFile([cited, stamped]);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.compaction.candidates.map(({ id }: { id: string }) => id)).toEqual(["2"]);
  expect(json.compaction.skipped).toEqual([{ id: "1", reason: "would free referenced ids", ids: ["#485"] }]);
  expect(json.compaction.blocked).toBeUndefined();
  const text = await run(["check", path]);
  expect(text.stdout).toMatch(/compaction: 1 issue\(s\) hold [\d.]+ KiB of older rounds — issuemd body /);
});

test.skipIf(!archiveWrites)("a missing archive with pointers: the batch refuses and check reports blocked", async () => {
  const path = await ledgerFile([stamped, stamped]);
  expect((await bodyApply(path, ["1", "--to-archive", "--keep-latest", "1"])).code).toBe(0);
  const archive = join(path, "..", "ledger.archive.md");
  expect(existsSync(archive)).toBe(true);
  unlinkSync(archive);
  const batch = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(batch.code).toBe(3);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.compaction.candidates.map(({ id }: { id: string }) => id)).toEqual(["2"]);
  expect(json.compaction.blocked).toContain("missing");
  const text = await run(["check", path]);
  const line = text.stdout.split("\n").find((entry) => entry.startsWith("compaction:"))!;
  expect(line).toContain("blocked");
  expect(line).not.toContain("issuemd body");
});

test.skipIf(!archiveWrites)("two ids that each hold the same reference: the first moves, the second is skipped", async () => {
  const path = await ledgerFile([cited, cited]);
  const dry = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  const items = JSON.parse(dry.stdout).items as { id: string; runs: unknown[]; skip?: unknown }[];
  expect(items.find((item) => item.id === "1")!.runs.length).toBe(1);
  expect(items.find((item) => item.id === "2")!.skip).toEqual({ reason: "would free referenced ids", ids: ["#485"] });
  expect((await bodyApply(path, ["--all-open", "--to-archive", "--keep-latest", "1"])).code).toBe(0);
  expect(readFileSync(path, "utf8").split("一轮 #485").length).toBe(2);
});
