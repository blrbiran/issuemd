import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir, archiveWrites } from "../tests/kit.js";

// Round 41 H2 (#253 criterion 2): every write verb's changing --dry-run
// receipt starts with `preview: `. H3 (#245, #123): a single-gap W282 carries
// `id`; W206 says how many items the merged read view holds.

const root = tempDir("issuemd-round41-preview-");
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

test("prune preview receipt", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  await previews(["prune", path, "2"]);
});
test.skipIf(!archiveWrites)("compact preview receipt", async () => {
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
test("body --append preview receipt", async () => {
  await previews(["body", fixture(), "2", "--append", "--body-file", sideFile("**复测**：仍然复现。\n")]);
});
test("expunge preview receipt", async () => {
  const path = fixture();
  await previews(["expunge", path, "5", "--to", join(path, "..", "expunged.md")]);
});

