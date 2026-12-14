import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writer } from "../kit.js";

const dir = tempDir("reviewed-contracts-");
const fixture = writer(dir);
const output = (r: Awaited<ReturnType<typeof run>>) => JSON.parse(r.stdout);
const readGate = async (path: string) => output(await run(["show", path, "2", "--json"])).snapshot as string;

for (const verb of ["criteria", "narrow", "body"] as const) {
  test(`${verb} refuses an unreviewed replacement but accepts its complete preview`, async () => {
    const path = fixture(canonical);
    const input = fixture(verb === "body" ? "**验收判据**：replacement\n" : "1. replacement\n");
    const flags = verb === "body" ? ["--body-file", input, "--drop-criteria"] : ["--criteria-file", input];
    const argv = [verb, path, "2", ...flags, "--json"];
    const original = readFileSync(path);
    const preview = await run([...argv, "--dry-run"]);
    expect(preview.code).toBe(0);
    const refused = await run([...argv, "--if-unchanged", await readGate(path)]);
    expect(refused.code).toBe(4);
    expect(output(refused).reason).toBe("plan-changed");
    expect(refused.stderr).toContain("--dry-run");
    expect(readFileSync(path)).toEqual(original);
    const applied = await run([...argv, "--if-unchanged", output(preview).ifUnchanged]);
    expect(applied.code).toBe(0);
    expect(readFileSync(path, "utf8")).toContain("replacement");
  });
}

test("a reviewed criteria edit and a subsequent byte-identical update under bare CAS are allowed", async () => {
  const path = fixture(canonical);
  const argv = ["criteria", path, "2", "--criteria", "reviewed"];
  expect((await applyReviewed(argv)).code).toBe(0);
  const original = readFileSync(path);
  const repeat = await run([...argv, "--if-unchanged", await readGate(path)]);
  expect(repeat.code).toBe(0);
  expect(repeat.stdout).toBe("(no changes)\n");
  expect(readFileSync(path)).toEqual(original);
});

test.skipIf(!archiveWrites)("body archive move rejects both a bare snapshot and an archive-only change", async () => {
  const anchor = "**验收判据**：重启后保持上次宽度。\n";
  expect(canonical).toContain(anchor);
  const path = join(dir, "archival.md");
  const archive = join(dir, "archival.archive.md");
  writeFileSync(path, canonical.replace(anchor, `${anchor}\n**复核记录（2026-12-01）**：old\n\n**复核记录（2026-12-02）**：recent\n`));
  const argv = ["body", path, "2", "--to-archive", "--keep-latest", "1", "--json"];
  const original = readFileSync(path);
  const preview = await run([...argv, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect((await run([...argv, "--if-unchanged", await readGate(path)])).code).toBe(4);
  expect(readFileSync(path)).toEqual(original);
  expect(existsSync(archive)).toBe(false);
  const independent = await run(["close", path, "2", "--criteria-from-body"]);
  expect(independent.code).toBe(0);
  const archiveBytes = readFileSync(archive);
  writeFileSync(path, original); // restore only this test's owned scratch ledger, leaving its valid frame behind
  const stale = await run([...argv, "--if-unchanged", output(preview).ifUnchanged]);
  expect(stale.code).toBe(4);
  expect(readFileSync(path)).toEqual(original);
  expect(readFileSync(archive)).toEqual(archiveBytes);
  const fresh = await run([...argv, "--dry-run"]);
  expect(fresh.code).toBe(0);
  expect((await run([...argv, "--if-unchanged", output(fresh).ifUnchanged])).code).toBe(0);
});

for (const [label, argv] of [
  ["new", ["new", "--title", "empty"]],
  ["replace", ["body", "2"]],
  ["append", ["body", "2", "--append"]],
] as const) {
  test(`${label} rejects a supplied empty or whitespace-only body without writing`, async () => {
    const path = fixture(canonical);
    const original = readFileSync(path);
    for (const text of ["", "﻿ \r\n\t\n"]) {
      const result = await run([argv[0], path, ...argv.slice(1), "--body-file", fixture(text), "--dry-run"]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain(`${Buffer.byteLength(text)} bytes`);
      expect(readFileSync(path)).toEqual(original);
    }
  });
}

test("new can still request an intentionally empty body", async () => {
  const path = fixture(canonical);
  const input = fixture("");
  const result = await run(["new", path, "--title", "explicitly empty", "--body-file", input, "--allow-empty-body"]);
  expect(result.code).toBe(0);
  const id = result.stdout.trim();
  expect(output(await run(["show", path, id, "--json"])).body.content).toBe("");
});

test.skipIf(!archiveWrites)("close-note selection tolerates unrelated archive state but refuses bare CAS", async () => {
  const path = fixture(canonical);
  for (const note of ["first review", "second review"]) {
    expect((await run(["close", path, "1", "--note", note])).code).toBe(0);
  }
  const argv = ["close", path, "1", "--notes-to-archive", "--keep-latest", "1", "--json"];
  const before = readFileSync(path);
  const preview = await run([...argv, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect((await run([...argv, "--if-unchanged", await readGate(path)])).code).toBe(4);
  expect(readFileSync(path)).toEqual(before);
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  writeFileSync(path, before);
  const applied = await run([...argv, "--if-unchanged", output(preview).ifUnchanged]);
  expect(applied.code).toBe(0);
  expect(output(applied).moved).toMatchObject([{ id: "1", keys: ["1.1"] }]);
});

test.skipIf(!archiveWrites)("section and closed-criteria selections bind their archive dependencies", async () => {
  for (const mode of ["section", "criteria"] as const) {
    const path = fixture(mode === "section"
      ? canonical.replace("## 附录\n", "## 实验节\n\n旧取证。\n\n## 附录\n")
      : canonical);
    if (mode === "criteria") expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
    const argv = mode === "section"
      ? ["section", path, "实验节", "--to-archive", "--json"]
      : ["close", path, "2", "--criteria-to-archive", "--json"];
    const extraBody = fixture("**现象**：独立记录。\n\n**验收判据**：已验证。\n");
    const filed = await run(["new", path, "--title", "独立归档", "--body-file", extraBody]);
    expect(filed.code).toBe(0);
    const source = readFileSync(path);
    const preview = await run([...argv, "--dry-run"]);
    expect(preview.code).toBe(0);
    const close = await run(["close", path, filed.stdout.trim(), "--criteria-from-body"]);
    expect(close.code).toBe(0);
    const archive = readFileSync(path.replace(/\.md$/, ".archive.md"));
    writeFileSync(path, source);
    const stale = await run([...argv, "--if-unchanged", output(preview).ifUnchanged]);
    expect(stale.code).toBe(4);
    expect(output(stale).reason).toBe("inputs-changed");
    expect(readFileSync(path)).toEqual(source);
    expect(readFileSync(path.replace(/\.md$/, ".archive.md"))).toEqual(archive);
  }
});
