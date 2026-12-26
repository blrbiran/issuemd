import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites, pinnedDate } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 37 A1 review: edge cases of reading a body from `<stem>.archive.md`.

const root = tempDir("issuemd-round37-edge-");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const closed = async (text = canonical, id = "2") => {
  const ledger = fresh(text);
  const result = await run(["close", ledger.path, id, "--criteria-from-body"]);
  expect(result.code).toBe(0);
  expect(readFileSync(ledger.path, "utf8")).toContain(`<!-- issuemd:archived kind=body key=${id} `);
  return ledger;
};
const PHENOMENON = "**现象**：侧栏固定 240px，无法拖拽。";

/** Turn the closed `| 2 |` row into `| 2, 30 |`: a multi-id row whose pointer names #2. */
const siblingRow = (path: string) =>
  writeFileSync(path, readFileSync(path, "utf8").replace("| 2 | 已修 | P1 |", "| 2, 30 | 已修 | P1 |"));

test.skipIf(!archiveWrites)("list --with-body: one problem note per pointer, also with --expand and multi-id rows", async () => {
  const { path, archive, dir } = await closed();
  siblingRow(path);
  writeFileSync(join(dir, "elsewhere.md"), readFileSync(archive));
  rmSync(archive);
  for (const extra of [[], ["--expand"]]) {
    const result = await run(["list", path, "--closed", "--json", "--with-body", ...extra]);
    expect(result.stderr.match(/#2's body was backed up/g)?.length).toBe(1);
  }
});

test.skipIf(!archiveWrites)("another ledger's archive is named, not shown, and not called missing", async () => {
  const { path, archive } = await closed();
  writeFileSync(archive, readFileSync(archive, "utf8").replace("ledger=x.md", "ledger=x"));
  writeFileSync(path.replace(/\.md$/u, ""), "");
  const shown = await run(["show", path, "2", "--json"]);
  const view = JSON.parse(shown.stdout);
  expect(view.body).toBeUndefined();
  expect(view.bodyUnavailable.problem).toContain("records ledger 'x'");
  expect(shown.stderr).toContain("records ledger 'x'");
  expect((await run(["show", path, "2", "--body-only"])).code).toBe(3);
});

test.skipIf(!archiveWrites)("two pointers for one id: no body is guessed", async () => {
  const { path } = await closed();
  const text = readFileSync(path, "utf8");
  const pointer = text.split("\n").find((line) => line.startsWith("<!-- issuemd:archived kind=body key=2 "))!;
  writeFileSync(path, text.replace(pointer, `${pointer}\n${pointer}`));
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.body).toBeUndefined();
  expect(view.bodyUnavailable.problem).toMatch(/#2 has 2 archive pointers \(L\d+, L\d+\)/);
});

test.skipIf(!archiveWrites)("a multi-id row whose pointer names a sibling id shows that body and says whose it is", async () => {
  const { path } = await closed();
  siblingRow(path);
  const shown = await run(["show", path, "30"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain(PHENOMENON);
  expect(shown.stderr).toContain("(backed up under #2)");
  const view = JSON.parse((await run(["show", path, "30", "--json"])).stdout);
  expect(view.body.id).toBe("2");
  expect(view.body.source).toBe("archive-file");
  expect(view.body.inherited).toBe(true);
  const extraction = await run(["show", path, "30", "--body-only"]);
  expect(extraction.code).toBe(1);
  expect(extraction.stdout).toBe("");
  expect(extraction.stderr).toContain("no body of its own");
  const listed = JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--expand"])).stdout);
  expect(listed.issues.find((issue: { id: string }) => issue.id === "30").body.content).toContain(PHENOMENON);
});

test("#458 closed list and show see indented labels in a kept body", async () => {
  const { path } = fresh(canonical.replace(/^(\*\*.+)$/gm, "  $1"));
  expect((await run(["close", path, "2", "--keep-body", "--criteria-from-body"])).code).toBe(0);
  const show = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  const list = JSON.parse((await run(["list", path, "--closed", "--with-body", "--fields", "all", "--json"])).stdout);
  expect(show.labels).toHaveProperty("验收判据");
  expect(list.issues.find(({ id }: { id: string }) => id === "2").labels).toEqual(show.labels);
});

test("#465 a kept body belongs only to its exact closed ID", async () => {
  const { path } = fresh();
  expect((await run(["close", path, "2", "--keep-body", "--criteria-from-body"])).code).toBe(0);
  siblingRow(path);
  const owner = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  const sibling = JSON.parse((await run(["show", path, "30", "--json"])).stdout);
  expect(owner.body.inherited).toBeUndefined();
  expect(sibling.body).toMatchObject({ id: "2", inherited: true });
  expect((await run(["show", path, "2", "--body-only"])).stdout).toContain(PHENOMENON);
  const extracted = await run(["show", path, "30", "--body-only"]);
  expect(extracted.code).toBe(1);
  expect(extracted.stdout).toBe("");
  expect((await run(["show", path, "30"])).stderr).toContain("belongs to #2");
});

test.skipIf(!archiveWrites)("a symlinked ledger reads the archive file beside its target", async () => {
  const { path } = await closed();
  const other = join(root, `link-${++seq}`);
  mkdirSync(other);
  const link = join(other, "link.md");
  symlinkSync(path, link);
  const shown = await run(["show", link, "2", "--body-only"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain(PHENOMENON);
  expect(shown.stderr).toContain("x.archive.md");
});

test.skipIf(!archiveWrites)("a torn archive tail does not hide a complete frame before it", async () => {
  const { path, archive } = await closed();
  writeFileSync(archive, readFileSync(archive, "utf8") + "\n### #9 关闭正文（issuemd 外置，勿手改）\n<!-- issuemd:archive:v1 kind=body key=9 sha256=");
  const shown = await run(["show", path, "2", "--body-only"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain(PHENOMENON);
});

test.skipIf(!archiveWrites)("label line numbers in an archive-file body are archive-file lines", async () => {
  const text = canonical.replace("**期望**：可拖拽并记忆。", "**备注**：甲\n**备注**：乙");
  const { path, archive } = await closed(text);
  const shown = await run(["show", path, "2", "--label", "备注", "--occurrence", "2"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toBe("**备注**：乙");
  const lines = readFileSync(archive, "utf8").split("\n");
  const expected = lines.flatMap((line, at) => line.startsWith("**备注**") ? [`${archive.split(/[\\/]/).at(-1)}:L${at + 1}`] : []);
  expect(shown.stderr).toContain(`(${expected.join(", ")}); showing occurrence 2 (${expected[1]})`);
});

test.skipIf(!archiveWrites)("stdin ledger: the warning asks for a real path, never 'issuemd check -'", async () => {
  const { path } = await closed();
  const child = Bun.spawn(["bun", "run", "bin/issuemd.ts", "show", "-", "2"], { stdin: Bun.file(path), stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(code).toBe(0);
  expect(stderr).not.toContain("check '-'");
  expect(stderr).toContain("pass the ledger's path instead of '-'");
  expect(stdout).not.toContain("backed up in archive file");
  expect(stdout).toContain("a ledger read from stdin cannot locate");
});
