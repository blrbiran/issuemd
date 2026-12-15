import { expect, test } from "bun:test";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { __setTestHook } from "../../src/io.js";
import { encodeRetirementProof } from "../../src/section-retirement-proof.js";
import { retirementSlot } from "../../src/section-retirement-layout.js";
import { run } from "../../src/cli.js";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame } from "../../src/archive-file.js";
import { archiveWrites, canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-15");
const fixture = writerInDirs(tempDir("issuemd-retirement-cli-"));
const key = "s-0123456789ab";
const title = "历史证据";
const payload = ["Original section evidence.", "Second line."];
const pointer = `<!-- issuemd:archived kind=section key=${key} sha256=${payloadSha(payload).slice(0, 16)} -->`;
const source = canonical.trimEnd() + `\n\n### ${title}\n\n**外移记录**：已逐字保留正文和登记指针。\n${pointer}\n\n`;

function inputs() {
  const file = fixture(source);
  const archive = file.replace(/x\.md$/u, "x.archive.md");
  const original = [...ARCHIVE_HEADER("x.md"), "", ...serializeArchiveFrame({ kind: "section", key, title, date: "2026-12-15", payload }), ""].join("\n");
  writeFileSync(archive, original);
  return { file, archive, original };
}

async function preview(args: string[]) {
  const result = await run([...args, "--dry-run", "--json"]);
  expect(result.code, `${JSON.stringify(args)} ${result.stderr || result.stdout}`).toBe(0);
  const data = JSON.parse(result.stdout);
  expect(data.plan).toMatch(/^v2:/u);
  return data;
}

test.skipIf(!archiveWrites)("retirement verifies and keeps content readable before exact byte restoration", async () => {
  const f = inputs();
  const retire = ["section", f.file, `### ${title}`, "--retire"];
  const dry = await preview(retire);
  expect(readFileSync(f.file, "utf8")).toBe(source);
  expect(readFileSync(f.archive, "utf8")).toBe(f.original);
  const done = await run([...retire, "--if-plan", dry.plan]);
  expect(done.code, done.stderr).toBe(0);
  const retired = readFileSync(f.file, "utf8");
  expect(Buffer.byteLength(retired)).toBeLessThan(Buffer.byteLength(source));
  expect(retired).not.toContain(pointer);
  const archive = readFileSync(f.archive, "utf8");
  expect(archive).toStartWith(f.original);
  const checked = await run(["check", f.file, "--strict", "--json"]);
  expect(checked.code, checked.stdout || checked.stderr).toBe(0);
  const [slot] = JSON.parse(checked.stdout).archive.retiredSections;
  expect(slot.title).toBe(title);
  expect(slot.key).toMatch(/^s-[a-f0-9]{12}$/u);
  expect(slot.sha256).toMatch(/^[a-f0-9]{64}$/u);
  const content = await run(["read", f.file, `### ${title}`, "--archived"]);
  expect(content.code, content.stderr).toBe(0);
  expect(content.stdout).toBe(payload.join("\n") + "\n");
  expect(readFileSync(f.file, "utf8")).toBe(retired);
  const searched = await run(["find", f.file, "issuemd:section-retirement", "--json"]);
  expect(JSON.parse(searched.stdout).matches).toEqual([]);
  const restore = ["section", f.file, slot.key, slot.sha256, "--restore-retired"];
  const back = await preview(restore);
  expect((await run([...restore, "--if-plan", back.plan])).code).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(source);
  expect(readFileSync(f.archive, "utf8")).toBe(archive);
  const after = await run(["check", f.file, "--strict"]);
  expect(after.code, after.stdout || after.stderr).toBe(0);
});

test.skipIf(!archiveWrites)("a replacement archive after proof publication preserves the live layout and is reusable", async () => {
  const f = inputs();
  const original = readFileSync(f.file);
  const retire = ["section", f.file, `### ${title}`, "--retire"];
  const dry = await preview(retire);
  const old = __setTestHook((stage) => {
    if (stage !== "verified") return;
    writeFileSync(`${f.archive}.replacement`, readFileSync(f.archive));
    renameSync(`${f.archive}.replacement`, f.archive);
  });
  try {
    const refused = await run([...retire, "--if-plan", dry.plan]);
    expect(refused.code, refused.stderr).toBe(4);
    expect(readFileSync(f.file)).toEqual(original);
  } finally { __setTestHook(old); }
  const archive = readFileSync(f.archive);
  const retry = await preview(retire);
  expect((await run([...retire, "--if-plan", retry.plan])).code).toBe(0);
  expect(readFileSync(f.archive)).toEqual(archive);
  renameSync(f.archive, `${f.archive}.original`);
  const unchanged = readFileSync(f.file);
  const ordinary = await run(["priority", f.file, "2", "P0"]);
  expect(ordinary.code, ordinary.stderr).toBe(3);
  expect(readFileSync(f.file)).toEqual(unchanged);
  const missing = await run(["check", f.file, "--strict", "--json"]);
  expect(missing.code).toBe(3);
  expect(JSON.parse(missing.stdout).warnings.some(({ code }: { code: string }) => code === "W278")).toBe(true);
});

test.skipIf(!archiveWrites)("a failure after ledger replacement reports that retirement landed", async () => {
  const f = inputs();
  const retire = ["section", f.file, `### ${title}`, "--retire"];
  const plan = await preview(retire);
  const old = __setTestHook((stage) => { if (stage === "ledger-renamed") throw new Error("injected sync failure"); });
  try {
    const result = await run([...retire, "--if-plan", plan.plan]);
    expect(result.code).toBe(2);
    expect(readFileSync(f.file, "utf8")).toContain("issuemd:section-retired:v1");
    expect(result.stderr).toContain("the ledger was already replaced");
    expect(result.stderr).not.toContain("the ledger was not changed");
  } finally { __setTestHook(old); }
});

for (const priorRetirement of [false, true]) test.skipIf(!archiveWrites)(`a historical pointer cannot compete with a ${priorRetirement ? "retired" : "live"} owner`, async () => {
  const f = inputs();
  const other = "另一节";
  const otherKey = "s-0123456789ac";
  const otherPayload = ["**外移记录**：另一节的历史指针。", pointer];
  const otherPointer = `<!-- issuemd:archived kind=section key=${otherKey} sha256=${payloadSha(otherPayload).slice(0, 16)} -->`;
  writeFileSync(f.file, `${source}### ${other}\n\n**外移记录**：其余内容。\n${otherPointer}\n`);
  writeFileSync(f.archive, f.original + "\n" + serializeArchiveFrame({ kind: "section", key: otherKey, title: other, date: "2026-12-15", payload: otherPayload }).join("\n") + "\n");
  if (priorRetirement) {
    const retire = ["section", f.file, `### ${title}`, "--retire"];
    const plan = await preview(retire);
    expect((await run([...retire, "--if-plan", plan.plan])).code).toBe(0);
  }
  const ledgerBefore = readFileSync(f.file);
  const archiveBefore = readFileSync(f.archive);
  const refused = await run(["section", f.file, `### ${other}`, "--from-archive", "--dry-run"]);
  expect(refused.code, refused.stderr).not.toBe(0);
  expect(readFileSync(f.file)).toEqual(ledgerBefore);
  expect(readFileSync(f.archive)).toEqual(archiveBefore);
});

for (const order of [[0, 1], [1, 0]]) test.skipIf(!archiveWrites)(`adjacent retired sections with the same title restore in order ${order}`, async () => {
  const f = inputs();
  const secondKey = "s-0123456789ad";
  const secondPayload = ["The other section with this title."];
  const secondPointer = `<!-- issuemd:archived kind=section key=${secondKey} sha256=${payloadSha(secondPayload).slice(0, 16)} -->`;
  const original = `${source}### ${title}\n\n**外移记录**：相邻的第二份，原版正文和指针已完整保留在伴随归档中。\n${secondPointer}\n`;
  writeFileSync(f.file, original);
  writeFileSync(f.archive, f.original + "\n" + serializeArchiveFrame({ kind: "section", key: secondKey, title, date: "2026-12-15", payload: secondPayload }).join("\n") + "\n");
  const retire = ["section", f.file, `### ${title}`, "--retire", "--occurrence", "1"];
  for (const _ of order) {
    const plan = await preview(retire);
    const applied = await run([...retire, "--if-plan", plan.plan]);
    expect(applied.code, applied.stderr).toBe(0);
  }
  const check = await run(["check", f.file, "--strict", "--json"]);
  expect(check.code, check.stdout).toBe(0);
  const slots = JSON.parse(check.stdout).archive.retiredSections;
  expect(slots).toHaveLength(2);
  const ambiguous = await run(["read", f.file, `### ${title}`, "--archived"]);
  expect(ambiguous.code).toBe(2);
  for (const { key, sha256 } of slots) expect(ambiguous.stderr).toContain(`--retired-section ${key} ${sha256}`);
  for (const index of order) {
    const slot = slots[index];
    const restore = ["section", f.file, slot.key, slot.sha256, "--restore-retired"];
    const plan = await preview(restore);
    const restored = await run([...restore, "--if-plan", plan.plan]);
    expect(restored.code, restored.stderr).toBe(0);
  }
  expect(readFileSync(f.file, "utf8")).toBe(original);
});

test("ordinary pointers cannot read or restore a verified retirement control frame", async () => {
  const f = inputs();
  const lines = [`### ${title}`, "**外移记录**：原文。", pointer];
  const layout = encodeRetirementProof({ level: 3, title, occurrence: 1, eol: "\n", terminated: true, lines, references: [{ key, sha256: payloadSha(payload) }] });
  if ("problem" in layout) throw new Error(layout.problem);
  const exposed = `${canonical.trimEnd()}\n\n### Other\n\n**外移记录**：这里是普通指针。\n<!-- issuemd:archived kind=section key=${layout.identity.key} sha256=${layout.identity.sha256.slice(0, 16)} -->\n`;
  writeFileSync(f.file, exposed);
  writeFileSync(f.archive, f.original + "\n" + serializeArchiveFrame({ kind: "section", key: layout.identity.key, title: "退休小节布局 v1", date: "2026-12-15", payload: [layout.line] }).join("\n") + "\n");
  for (const args of [["read", f.file, "### Other", "--archived"], ["section", f.file, "### Other", "--from-archive", "--dry-run"]]) {
    const refused = await run(args);
    expect(refused.code, refused.stderr || refused.stdout).toBe(3);
    expect(refused.stdout).toBe("");
    expect(readFileSync(f.file, "utf8")).toBe(exposed);
  }
});

test("a fixture's exact retired layout can be restored with a read-only companion", async () => {
  const f = inputs();
  const heading = `### ${title}`;
  const lines = source.slice(source.indexOf(heading)).split("\n").slice(0, -1);
  const layout = encodeRetirementProof({ level: 3, title, occurrence: 1, eol: "\n", terminated: true, lines, references: [{ key, sha256: payloadSha(payload) }] });
  if ("problem" in layout) throw new Error(layout.problem);
  const archive = f.original + "\n" + serializeArchiveFrame({ kind: "section", key: layout.identity.key, title: "退休小节布局 v1", date: "2026-12-15", payload: [layout.line] }).join("\n") + "\n";
  writeFileSync(f.archive, archive);
  const retired = source.slice(0, source.indexOf(heading)) + retirementSlot(layout.identity) + "\n";
  writeFileSync(f.file, retired);
  const exact = await run(["read", f.file, "--retired-section", layout.identity.key, layout.identity.sha256, "--json"]);
  expect(exact.code, exact.stderr).toBe(0);
  expect(JSON.parse(exact.stdout).parts).toEqual([payload]);
  const restore = ["section", f.file, layout.identity.key, layout.identity.sha256, "--restore-retired"];
  const dry = await preview(restore);
  const saved = `${f.archive}.same-bytes`;
  writeFileSync(saved, archive);
  const old = __setTestHook((stage) => { if (stage === "commit-check") renameSync(saved, f.archive); });
  try {
    const drift = await run([...restore, "--if-plan", dry.plan]);
    expect(drift.code, drift.stderr).toBe(4);
    expect(readFileSync(f.file, "utf8")).toBe(retired);
  } finally { __setTestHook(old); }
  chmodSync(f.archive, 0o444);
  const fresh = await preview(restore);
  const done = await run([...restore, "--if-plan", fresh.plan]);
  expect(done.code, done.stderr).toBe(0);
  expect(readFileSync(f.file, "utf8")).toBe(source);
  expect(readFileSync(f.archive, "utf8")).toBe(archive);
  chmodSync(f.archive, 0o644);
});
