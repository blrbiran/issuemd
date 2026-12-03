import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 H2 (#253 criterion 2): every write verb's changing --dry-run
// receipt starts with `preview: `. H3 (#245, #123): a single-gap W282 carries
// `id`; W206 says how many items the merged read view holds.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-preview-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
function fixture(text = canonical): string {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
}

async function previews(argv: string[]) {
  const path = argv[1]!;
  const before = readFileSync(path, "utf8");
  const result = await run([...argv, "--dry-run", "--json"]);
  const json = JSON.parse(result.stdout);
  expect(json.ok).toBe(true);
  expect(json.dryRun).toBe(true);
  expect(json.receipt).toMatch(/^preview: /);
  expect(readFileSync(path, "utf8")).toBe(before);
}

test("reopen preview receipt", async () => {
  await previews(["reopen", fixture(), "1"]);
});
test("status preview receipt", async () => {
  await previews(["status", fixture(), "2", "观察"]);
});
test("priority preview receipt", async () => {
  await previews(["priority", fixture(), "2", "P0"]);
});
test("criteria preview receipt", async () => {
  await previews(["criteria", fixture(), "2", "--criteria", "重启后宽度不变"]);
});
test("narrow preview receipt", async () => {
  await previews(["narrow", fixture(), "2", "--criteria", "只看宽度", "--status", "部分解决"]);
});
test("prune preview receipt", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  await previews(["prune", path, "2"]);
});
test("section preview receipt", async () => {
  const path = fixture(canonical.replace("## 附录\n", "## 复核记录汇总\n\n第一轮：通过。\n\n## 附录\n"));
  await previews(["section", path, "复核记录汇总", "--drop"]);
});
test("split preview receipt", async () => {
  await previews(["split", fixture(), "7–20"]);
});
test("compact preview receipt", async () => {
  const criteria = "**验收判据**：重启后保持上次宽度。\n";
  const rounds = ["", "**第一轮复核（2026-11-01）**：仍可复现。", "", "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。"];
  const path = fixture(canonical.replace(criteria, criteria + rounds.join("\n") + "\n"));
  await previews(["compact", path, "--bodies", "keep-latest=1"]);
});

// Round 42 B6 (#253 criterion 2): these verbs join the per-verb assertion.
function sideFile(content: string): string {
  const dir = join(root, `side-${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "in.md");
  writeFileSync(path, content);
  return path;
}
test("new preview receipt", async () => {
  await previews(["new", fixture(), "--title", "新条目"]);
});
test("rename preview receipt", async () => {
  await previews(["rename", fixture(), "2", "新标题"]);
});
test("body --append preview receipt", async () => {
  await previews(["body", fixture(), "2", "--append", "--body-file", sideFile("**复测**：仍然复现。\n")]);
});
test("body --drop-block preview receipt", async () => {
  await previews(["body", fixture(), "2", "--drop-block", "根因"]);
});
test("expunge preview receipt", async () => {
  const path = fixture();
  await previews(["expunge", path, "5", "--to", join(path, "..", "expunged.md")]);
});
test("adopt preview receipt", async () => {
  const cafe = readFileSync(new URL("../fixtures/cafe-shaped.md", import.meta.url), "utf8");
  await previews(["adopt", fixture(cafe)]);
});
test("unlock preview receipt", async () => {
  await previews(["unlock", fixture()]);
});

test("W282 with a single gap carries id; missingIds unchanged; several gaps carry no id", async () => {
  const one = fixture(canonical.replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", ""));
  const w = JSON.parse((await run(["check", one, "--json"])).stdout).warnings.filter((x: { code: string }) => x.code === "W282");
  expect(w).toHaveLength(1);
  expect(w[0].id).toBe("6");
  expect(w[0].missingIds).toEqual([6]);
  const two = fixture(canonical
    .replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "")
    .replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", ""));
  const w2 = JSON.parse((await run(["check", two, "--json"])).stdout).warnings.filter((x: { code: string }) => x.code === "W282");
  expect(w2[0].id).toBeUndefined();
  expect(w2[0].missingIds).toEqual([5, 6]);
});

test("W206 says how many items the merged list has", async () => {
  const text = canonical.replace("**验收判据**：重启后保持上次宽度。\n",
    "**验收判据**：\n1. 甲\n2. 乙\n\n**验收判据**：\n1. 丙\n");
  const path = fixture(text);
  const w = JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((x: { code: string }) => x.code === "W206");
  expect(w.length).toBeGreaterThan(0);
  for (const warning of w) {
    expect(warning.message.startsWith("Duplicate body label: 验收判据;")).toBe(true);
    expect(warning.message.endsWith("; read as one list of 3 items")).toBe(true);
  }
  const shown = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(shown.criteriaItems).toHaveLength(3);
});
