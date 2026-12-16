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
 *
 * The manifest verbs bind a second identity: each captured manifest and item
 * file's real path and the `<dev>:<ino>` of its directory, taken inside
 * body-manifest. Its three capture functions are wrapped to report the
 * scenario's directory as a constant path and `1:3`.
 */
import { mock } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

type Run = (argv: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

const root = resolve(import.meta.dir, "..");
const built = process.argv[2];
const module = (name: string) => built ? join(resolve(built), `${name}.js`) : join(root, "src", `${name}.ts`);
const identity = { real: "/pinned/ledger/x.md", parent: "1:2" };
// A copy: the namespace object itself turns into the mock once it is installed.
const actual = { ...(await import(module("body-manifest"))) };
type Captured = { path: string; parentIdentity: string };
let scenarioDir = "";
// captureManifest may reach captureJsonManifest through the mock; only the outer call is pinned.
let depth = 0;
const unpin = (path: string) => path.replace("/pinned/dir", scenarioDir);
const pin = <T extends Captured>(captured: T): T => ({ ...captured, path: captured.path.replace(scenarioDir, "/pinned/dir"), parentIdentity: "1:3" });
mock.module(module("body-manifest"), () => ({
  ...actual,
  ledgerIdentity: () => ({ ...identity }),
  capturePlanManifestBytes: (path: string) => pin(actual.capturePlanManifestBytes(unpin(path))),
  captureJsonManifest: (path: string, ledgerPath: string) => {
    const captured = actual.captureJsonManifest(unpin(path), ledgerPath);
    return depth > 0 ? captured : { ...captured, manifest: pin(captured.manifest) };
  },
  captureManifest: (path: string, ledgerPath: string) => {
    depth++;
    const captured = (() => { try { return actual.captureManifest(unpin(path), ledgerPath); } finally { depth--; } })();
    return {
      ...captured,
      manifestPath: captured.manifestPath.replace(scenarioDir, "/pinned/dir"),
      manifestParentIdentity: "1:3",
      items: captured.items.map(pin),
    };
  },
}));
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
  ["body --from-manifest: two items", canonical, (path, dir) => {
    const files = [["2", "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n"], ["4", "**现象**：滚动 60fps。\n\n**验收判据**：2000 行滚动不低于 50fps。\n"]] as const;
    const items = files.map(([id, text]) => {
      writeFileSync(join(dir, `body-${id}.md`), text);
      return { id, file: `body-${id}.md`, allowRemove: ["根因", "期望"] };
    });
    writeFileSync(join(dir, "m.json"), JSON.stringify({ version: 1, items }));
    return ["body", path, "--from-manifest", join(dir, "m.json")];
  }],
  ["close --criteria-manifest: auto and given summaries", canonical, (path, dir) => {
    writeFileSync(join(dir, "m.json"), JSON.stringify([{ id: "1", summary: null }, { id: "5", summary: "只支持常青浏览器" }]));
    return ["close", path, "--criteria-manifest", join(dir, "m.json")];
  }],
  ["compact: --bodies keep-latest=1", twoRounds, (path) => ["compact", path, "--bodies", "keep-latest=1"]],
  ["compact: --section", customH2, (path) => ["compact", path, "--section", "设计笔记"]],
];

const scratch = mkdtempSync(join(tmpdir(), "issuemd-plan-token-pin-"));
try {
  const tokens: Record<string, string | null> = {};
  for (const [index, [label, ledger, argv]] of SCENARIOS.entries()) {
    const dir = join(realpathSync(scratch), `${index}`);
    mkdirSync(dir);
    scenarioDir = dir;
    const path = join(dir, "x.md");
    writeFileSync(path, ledger);
    const args = argv(path, dir);
    const out = await run([...args, "--dry-run"]);
    tokens[label] = /^plan: (\S+)$/m.exec(out.stderr)?.[1] ?? null;
    const legacy = process.env.ISSUEMD_PINNED_COMPACT_TOKEN;
    if (legacy && label === "compact: --bodies keep-latest=1") {
      const applied = await run([...args, "--if-plan", legacy]);
      if (applied.code !== 0) throw new Error(`the previous evidence token did not apply: ${applied.stderr}`);
      if (!readFileSync(path, "utf8").includes("kind=evidence key=2") || (await run(["check", path, "--strict"])).code !== 0) {
        throw new Error("the previous evidence token did not land its verified move");
      }
    }
  }
  process.stdout.write(JSON.stringify(tokens));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
