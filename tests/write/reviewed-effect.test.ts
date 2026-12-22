import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { payloadSha } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { reviewedLedgerToken } from "../../src/cli-token.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, pinnedDate, tempDir } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

pinnedDate("2026-12-01");
const root = tempDir("issuemd-reviewed-effect-");
const original = ["**复核记录（2026-11-20）**：旧轮。 <!-- issuemd:seq 3 2026-11-20 -->"];
const marker = payloadSha(original).slice(0, 16);
const frame = (key: string, payload: string[]) => serializeArchiveFrame({ kind: "evidence", key, date: "2026-11-20", payload, label: "复核记录", blocks: 1 });

function fixture(archived: boolean) {
  const dir = mkdtempSync(join(root, "case-"));
  const path = join(dir, "ledger.md");
  const archive = join(dir, "ledger.archive.md");
  const input = join(dir, "input.md");
  const source = archived ? canonical.replace("### Issue 3:", `**外移记录**：1 块旧轮次已外移到归档文件\n<!-- issuemd:archived kind=evidence key=2 sha256=${marker} -->\n\n### Issue 3:`) : canonical;
  const archiveText = (extra: string[] = []) => [...ARCHIVE_HEADER("ledger.md"), "", ...frame("2", original), ...extra, ""].join("\n");
  writeFileSync(path, source);
  writeFileSync(input, "**复核记录（2026-12-01）**：新增。\n");
  if (archived) writeFileSync(archive, archiveText());
  return { path, archive, source, archiveText, args: ["body", path, "2", "--append", "--body-file", input] };
}

const json = async (args: string[]) => {
  const result = await run([...args, "--json"]);
  return { code: result.code, view: JSON.parse(result.stdout) };
};

const addedRound = (id: string) => ["", ...frame(id, ["**复核记录**：另一个旧轮。 <!-- issuemd:seq 5 2026-11-20 -->"])];

test("another old round for this issue invalidates the reviewed append", async () => {
  const f = fixture(true);
  const { code, view } = await json([...f.args, "--dry-run"]);
  expect(code).toBe(0);
  expect(view.diff).toContain("issuemd:seq 4 2026-12-01");
  writeFileSync(f.archive, f.archiveText(addedRound("2")));
  const apply = await json([...f.args, "--if-unchanged", view.ifUnchanged]);
  expect(apply.code).toBe(4);
  expect(apply.view.reason).toBe("plan-changed");
  expect(readFileSync(f.path, "utf8")).toBe(f.source);
});

test("another issue's history present before apply leaves the reviewed append valid", async () => {
  const f = fixture(true);
  const { view } = await json([...f.args, "--dry-run"]);
  writeFileSync(f.archive, f.archiveText(addedRound("3")));
  expect((await json([...f.args, "--if-unchanged", view.ifUnchanged])).code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toContain("issuemd:seq 4 2026-12-01");
});

test("archive drift at the final ledger replacement guard writes nothing", async () => {
  const f = fixture(true);
  const { view } = await json([...f.args, "--dry-run"]);
  const hook = __setTestHook((stage) => {
    if (stage === "ledger-effect-pre-rename") writeFileSync(f.archive, f.archiveText(addedRound("2")));
  });
  try {
    const apply = await json([...f.args, "--if-unchanged", view.ifUnchanged]);
    expect(apply.code).toBe(4);
    expect(apply.view.reason).toBe("plan-changed");
    expect(readFileSync(f.path, "utf8")).toBe(f.source);
  } finally {
    __setTestHook(hook);
  }
});

test("an external ledger save during final archive verification survives the apply", async () => {
  const f = fixture(true);
  const { view } = await json([...f.args, "--dry-run"]);
  const external = f.source.replace("无法拖拽。", "外部修改。");
  const hook = __setTestHook((stage) => {
    if (stage === "ledger-effect-pre-rename") writeFileSync(f.path, external);
  });
  try {
    const apply = await json([...f.args, "--if-unchanged", view.ifUnchanged]);
    expect(apply.code).toBe(4);
    expect(apply.view.reason).toBe("ledger-changed");
    expect(readFileSync(f.path, "utf8")).toBe(external);
  } finally {
    __setTestHook(hook);
  }
});

test("the reviewed append accepts the same input bytes at a different path and flag order", async () => {
  const f = fixture(false);
  const { view } = await json([...f.args, "--dry-run"]);
  const alternate = `${f.args.at(-1)}.copy`;
  writeFileSync(alternate, readFileSync(f.args.at(-1)!));
  const applied = await json(["body", f.path, "2", `--body-file=${alternate}`, "--if-unchanged", view.ifUnchanged, "--append"]);
  expect(applied.code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toContain("**复核记录（2026-12-01）**：新增。");
});

test("a reviewed body token cannot be applied in another operation or with a second guard", async () => {
  const f = fixture(false);
  const { view } = await json([...f.args, "--dry-run"]);
  const token = view.ifUnchanged;
  for (const args of [
    ["status", f.path, "2", "未决", "--if-unchanged", token],
    [...f.args, "--if-unchanged", token, "--if-plan", "v2:2026-12-01:" + "0".repeat(64)],
  ]) {
    const result = await json(args);
    expect(result.code).toBe(4);
    expect(result.view.reason).toBe("plan-changed");
  }
  const mixed = await json([...f.args, "--if-unchanged", token, "--dry-run"]);
  expect(mixed.code).toBe(2);
  expect(mixed.view.error).toContain("choose --dry-run or --if-unchanged");
  expect(readFileSync(f.path, "utf8")).toBe(f.source);
});

test("a reviewed-effect token never turns a no-change body candidate into a successful apply", async () => {
  const f = fixture(false);
  const shown = await run(["show", f.path, "2", "--body-only"]);
  const input = f.args.at(-1)!;
  writeFileSync(input, shown.stdout);
  const args = ["body", f.path, "2", "--body-file", input];
  const { view } = await json([...args, "--dry-run"]);
  expect(view.noChanges).toBe(true);
  expect(view.nextCommand).toBeUndefined();
  const token = reviewedLedgerToken(view.ifUnchanged, "2026-12-01", f.source);
  const result = await json([...args, "--if-unchanged", token]);
  expect(result.code).toBe(4);
  expect(result.view.reason).toBe("plan-changed");
  expect(readFileSync(f.path, "utf8")).toBe(f.source);
});

test("body help uses an opaque placeholder for the full file-write token", async () => {
  const result = await run(["body", "--help"]);
  expect(result.code).toBe(0);
  const fileForm = result.stdout.split("\n").find((line) => line.includes("--body-file PATH|-"));
  expect(fileForm).toContain("--dry-run | --if-unchanged TOKEN");
});

test("tail append previews name the owner when diff context includes the next issue", async () => {
  const f = fixture(false);
  const text = await run([...f.args, "--dry-run"]);
  const { view } = await json([...f.args, "--dry-run"]);
  expect(view.diff).toContain(" ### Issue 3:");
  expect(view.diff).toBe(text.stdout);
  expect(view.report ?? "").toContain("append in #2");
  expect(text.stderr).toContain(view.report);
  expect(text.stderr.trimEnd().split("\n").at(-1)).toBe(`next: ${view.nextCommand}`);
});
