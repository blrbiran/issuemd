/**
 * Child process for src/plan-token-pin.test.ts: previews fixed ledgers with
 * one build and prints each `plan:` token as JSON. The ledger identity (real
 * path and the directory's `<dev>:<ino>`, bound into every plan token) is
 * replaced by a constant, so the tokens are the same on every machine. The
 * module mock is process-wide, hence its own process.
 *
 *   bun tests/plan-token-pin.child.ts [BUILD_SRC]
 *
 * BUILD_SRC: a build's src directory (cli.js, body-manifest.js), default the
 * work tree's src (cli.ts, body-manifest.ts).
 */
import { mock } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

type Run = (argv: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

const root = resolve(import.meta.dir, "..");
const built = process.argv[2];
const module = (name: string) => built ? join(resolve(built), `${name}.js`) : join(root, "src", `${name}.ts`);
const identity = { real: "/pinned/ledger/x.md", parent: "1:2" };
const actual = await import(module("body-manifest"));
mock.module(module("body-manifest"), () => ({ ...actual, ledgerIdentity: () => ({ ...identity }) }));
const { run } = (await import(module("cli"))) as { run: Run };

const canonical = readFileSync(join(root, "fixtures/canonical-clean.md"), "utf8");
const derived = (from: string, to: string) => {
  if (!canonical.includes(from)) throw new Error(`fixture lacks ${JSON.stringify(from)}`);
  return canonical.replace(from, to);
};
const twoRounds = derived("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-28）**：初测失败。\n**复核记录（2026-11-30）**：复测 3 次通过。\n");
const customH2 = derived("\n## 附录\n", "\n## 设计笔记\n\n侧栏宽度方案：拖拽柄 + localStorage。\n\n### 备选\n\n固定三档宽度。\n\n## 附录\n");

const SCENARIOS: [string, string, (path: string, dir: string) => string[]][] = [
  ["close: an open id with --note", canonical, (path) => ["close", path, "2", "--status", "已修", "--note", "复核：通过"]],
  ["close: an open id with --note-file --drop-body", canonical, (path, dir) => {
    writeFileSync(join(dir, "n.md"), "第一行\n第二行\n");
    return ["close", path, "3", "--status", "已修", "--drop-body", "--note-file", join(dir, "n.md")];
  }],
  ["close: an open id with --note --keep-body", canonical, (path) => ["close", path, "4", "--status", "延后", "--keep-body", "--note", "保留正文"]],
  ["close: a closed id's note", canonical, (path) => ["close", path, "1", "--note", "复核：仍然通过"]],
  ["compact: --bodies keep-latest=1", twoRounds, (path) => ["compact", path, "--bodies", "keep-latest=1"]],
  ["compact: --section", customH2, (path) => ["compact", path, "--section", "设计笔记"]],
];

const scratch = mkdtempSync(join(tmpdir(), "issuemd-plan-token-pin-"));
try {
  const tokens: Record<string, string | null> = {};
  for (const [index, [label, ledger, argv]] of SCENARIOS.entries()) {
    const dir = join(scratch, `${index}`);
    mkdirSync(dir);
    const path = join(dir, "x.md");
    writeFileSync(path, ledger);
    const out = await run([...argv(path, dir), "--dry-run"]);
    tokens[label] = /^plan: (\S+)$/m.exec(out.stderr)?.[1] ?? null;
  }
  process.stdout.write(JSON.stringify(tokens));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
