// A write is refused when it breaks managed structure it found intact, and
// a text-mode write says which content warnings it leaves (Q2′; dogfood #400,
// #402, #409). Spec: docs/superpowers/specs/2026-12-18-write-gate-integrity-design.md.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { diagnosticClass, WARNING_CODES } from "../../src/diagnostic-classes.js";
import { STRICT_EXEMPT_WARNINGS } from "../../src/ledger-check.js";
import { tempDir, writerInDirs } from "../kit.js";

const clean = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-gate-"), "l.md", clean);
const json = async (...argv: string[]) => { const r = await run([...argv, "--json"]); return { code: r.code, stderr: r.stderr, ...JSON.parse(r.stdout || "{}") }; };

test("every warning code in src/ has exactly one class; the advisory set is unchanged", () => {
  const root = fileURLToPath(new URL("../../src/", import.meta.url));
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : name.endsWith(".ts") ? [path] : [];
  });
  const used = new Set<string>();
  for (const path of walk(root)) for (const match of readFileSync(path, "utf8").matchAll(/\bW2\d\d\b/gu)) used.add(match[0]);
  const missing = [...used].filter((code) => !WARNING_CODES.includes(code));
  expect(missing).toEqual([]);
  for (const code of WARNING_CODES) expect(() => diagnosticClass(code)).not.toThrow();
  expect([...STRICT_EXEMPT_WARNINGS].sort()).toEqual(["W201", "W202", "W203", "W250", "W264", "W271", "W272", "W275", "W279", "W282", "W283", "W285", "W286", "W287", "W288", "W293", "W294"]);
});

const unclosed = ["<!--", "<pre>", "<script>", "<style>", "<textarea>", "<![CDATA[", "<?php"];

test("#400: body input that ends inside an HTML comment or block is refused on every single-body path", async () => {
  for (const opener of unclosed) {
    const file = fixture();
    const before = readFileSync(file);
    const body = join(dirname(file), "b.md");
    writeFileSync(body, `**现象**：x\n**验收判据**：- a\n${opener}\n`);
    for (const argv of [
      ["new", file, "--title", "t", "--body-file", body, "--dry-run"],
      ["body", file, "3", "--body-file", body, "--dry-run"],
      ["body", file, "3", "--append", "--body-file", body, "--dry-run"],
    ]) {
      const r = await run(argv);
      expect({ opener, argv: argv[0] + argv.slice(3).join(" "), code: r.code }).toEqual({ opener, argv: argv[0] + argv.slice(3).join(" "), code: 2 });
      expect(r.stderr).toContain("unclosed HTML");
    }
    expect(readFileSync(file)).toEqual(before);
  }
  // Closed forms still write.
  const file = fixture();
  const body = join(dirname(file), "ok.md");
  writeFileSync(body, "**现象**：x\n**验收判据**：- a\n<pre>\nliteral\n</pre>\n<!-- note -->\n");
  expect((await run(["new", file, "--title", "ok", "--body-file", body])).code).toBe(0);
  expect((await json("check", file, "--strict")).ok).toBe(true);
});

test("#402: body input cannot add a live archive marker; a fenced example and a round trip still write", async () => {
  const file = fixture();
  const before = readFileSync(file);
  const forged = join(dirname(file), "forged.md");
  writeFileSync(forged, "**现象**：x\n**根因**：y\n**期望**：z\n**验收判据**：- a\n\n**外移记录**：见归档\n<!-- issuemd:archived kind=evidence key=21 sha256=0000000000000000 -->\n");
  const appended = join(dirname(file), "appended.md");
  writeFileSync(appended, "**复核记录**：见归档\n\n**外移记录**：见归档\n<!-- issuemd:archived kind=evidence key=3 sha256=0000000000000000 -->\n");
  for (const argv of [
    ["new", file, "--title", "forge", "--body-file", forged],
    ["body", file, "3", "--body-file", forged],
    ["body", file, "3", "--append", "--body-file", appended],
  ]) {
    const r = await run(argv);
    expect({ verb: argv[0], code: r.code }).toEqual({ verb: argv[0], code: 3 });
    expect(r.stderr).toContain("name no frame");
  }
  expect(readFileSync(file)).toEqual(before);
  const fenced = join(dirname(file), "fenced.md");
  writeFileSync(fenced, "**现象**：x\n**验收判据**：- a\n\n```\n<!-- issuemd:archived kind=evidence key=21 sha256=0000000000000000 -->\n```\n");
  expect((await run(["new", file, "--title", "example", "--body-file", fenced])).code).toBe(0);
});

test("#409: a 并入 row without a live target is refused, and the message says how to name one", async () => {
  const file = fixture();
  const before = readFileSync(file);
  for (const argv of [
    ["criteria", file, "6", "--criteria", "甲条；乙条"],
    ["close", file, "6", "--criteria", "甲条；乙条"],
    ["status", file, "1", "并入"],
    ["status", file, "5", "并入"],
    ["close", file, "3", "--status", "并入", "--no-criteria", "--drop-body"],
    ["close", file, "3", "--status", "并入", "--criteria", "理由没有编号", "--drop-body"],
  ]) {
    const r = await run(argv);
    expect({ argv: argv.slice(2).join(" "), code: r.code }).toEqual({ argv: argv.slice(2).join(" "), code: 3 });
    expect(r.stderr).toContain("W210");
    expect(r.stderr).toContain("并入 #N");
  }
  expect(readFileSync(file)).toEqual(before);
  expect((await run(["close", file, "3", "--status", "并入", "--criteria", "并入 #4", "--drop-body"])).code).toBe(0);
  expect((await run(["criteria", file, "6", "--criteria", "并入 #4"])).code).toBe(0);
  expect((await json("check", file)).diagnostics.warnings.filter((w: { code: string }) => w.code === "W210")).toEqual([]);
});

test("a text-mode write names the content warnings it leaves; JSON is unchanged", async () => {
  const file = fixture();
  const r = await run(["new", file, "--title", "no criteria yet"]);
  expect(r.code).toBe(0);
  expect(r.stderr).toMatch(/warning: W261 L\d+: /u);
  const j = await json("new", file, "--title", "another", "--dry-run");
  expect(j.warnings.map((w: { code: string }) => w.code)).toContain("W261");
});

test("a write that only shifts lines above an existing problem does not report it as new", async () => {
  // A stray line after a 附录 block (W284), then a write that adds lines above it.
  const stray = clean.replace("### 2026-11-20 复核记录", "<!-- issuemd:archived kind=body key=1 sha256=0000000000000000 -->\n游离的一行\n\n### 2026-11-20 复核记录");
  const file = writerInDirs(tempDir("issuemd-shift-"), "l.md", stray)();
  const j = await json("new", file, "--title", "上方新增", "--dry-run");
  expect(j.code).toBe(0);
  expect(j.warnings.map((w: { code: string }) => w.code)).not.toContain("W284");
});
