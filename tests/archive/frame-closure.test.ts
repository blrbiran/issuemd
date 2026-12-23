import { expect, test } from "bun:test";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArchive, payloadSha, serializeArchiveFrame } from "../../src/archive-file.js";
import { frameDependencies, resolveDependencies, dependencyProblem, type ArchiveClaim } from "../../src/frame-dependencies.js";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";
import { ledgerVocabulary } from "../../src/vocabulary.js";

pinnedDate("2026-12-23");
const make = writerInDirs(tempDir("issuemd-frame-closure-"), "old.md");
const companion = (path: string) => path.replace(/\.md$/u, ".archive.md");
const words = ledgerVocabulary(canonical.split("\n"));

async function apply(args: string[]): Promise<void> {
  const preview = await run([...args, "--dry-run"]);
  expect(preview.stderr + preview.stdout).toContain("next:");
  expect(preview.code).toBe(0);
  const [, flag, token] = /next:.* (--if-unchanged|--if-plan) ([0-9a-z:.-]+)/iu.exec(preview.stderr)!;
  const done = await run([...args, flag!, token!]);
  expect({ code: done.code, stderr: done.code === 0 ? "" : done.stderr }).toEqual({ code: 0, stderr: "" });
}

/** Cut the one frame of `kind`/`key` out of the archive. */
function cutFrame(archive: string, kind: string, key: string): void {
  const text = readFileSync(archive, "utf8");
  const frames = parseArchive(Buffer.from(text)).frames.filter((frame) => frame.kind === kind && frame.key === key);
  expect(frames).toHaveLength(1);
  const lines = text.split("\n");
  lines.splice(frames[0]!.line - 1, frames[0]!.end - frames[0]!.line + 2);
  writeFileSync(archive, lines.join("\n"));
}

/** #2 closed with a body, two criteria items and one review note, all behind one record pointer. */
async function closed(): Promise<string> {
  const path = make(canonical);
  await apply(["criteria", path, "2", "--add-item", "条目乙"]);
  await apply(["close", path, "2", "--status", "已修", "--criteria-from-body", "--note", "复核一"]);
  expect(readFileSync(path, "utf8")).toContain("kind=record key=2");
  return path;
}

const w278 = async (path: string) => (JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings as { code: string; message: string }[])
  .filter(({ code }) => code === "W278").map(({ message }) => message);

test("one walk: pointer, record, members, a body's evidence; each frame once", () => {
  const evidence = ["old round"];
  const sha = (payload: string[]) => payloadSha(payload).slice(0, 16);
  const body = ["", "**外移记录**：1 轮", `<!-- issuemd:archived kind=evidence key=2 sha256=${sha(evidence)} -->`, "```", `<!-- issuemd:archived kind=evidence key=2 sha256=${"0".repeat(16)} -->`, "```"];
  const record = [`<!-- issuemd:archived kind=body key=2 sha256=${sha(body)} -->`];
  const store = new Map<string, { kind: string; payload: string[] }>(Object.entries({ evidence, body, record }).map(([kind, payload]) => [`${kind} 2 ${sha(payload)}`, { kind, payload }]));
  const walk = (claims: ArchiveClaim[]) => resolveDependencies(claims, (kind, key, sha16) => {
    const frame = store.get(`${kind} ${key} ${sha16}`);
    return frame ? { frame } : { missing: true as const };
  }, (frame) => frameDependencies(frame!.kind, "2", frame!.payload));
  const root = { kind: "record", id: "2", sha16: sha(record) };
  expect(walk([root, root]).map(({ claim }) => claim.kind)).toEqual(["record", "body", "evidence"]);
  store.delete(`evidence 2 ${sha(evidence)}`);
  expect(walk([root]).map(dependencyProblem)).toEqual([undefined, undefined, `evidence 2 sha256 ${sha(evidence)} has no matching frame (named by body 2)`]);
  expect(frameDependencies("record", "2", ["not a pointer"])).toEqual({ problem: "line 1 is not a member pointer" });
});

test.skipIf(!archiveWrites)("a complete companion is named by check, by --archive-lost and adopted (#489)", async () => {
  const path = await closed();
  const copy = join(dirname(path), "copied.md");
  copyFileSync(path, copy);
  const [message] = await w278(copy);
  expect(message).toContain("'old.archive.md' beside it holds every frame it points to");
  expect(message).toContain("issuemd archive ");
  const lost = await run(["sync", copy, "--archive-lost", "--dry-run"]);
  expect(lost.code).toBe(2);
  expect(lost.stderr).toContain("'old.archive.md' beside it holds every frame it points to");
  const adopt = ["archive", copy, "--adopt", companion(path)];
  const preview = await run([...adopt, "--dry-run"]);
  expect(preview.stdout).toContain("1 ledger pointer(s) verified against 4 frame(s)");
  expect((await run([...adopt, "--if-plan", /--if-plan ([\w:.-]+)/u.exec(preview.stderr)![1]!])).code).toBe(0);
  expect((await run(["check", copy, "--strict"])).code).toBe(0);
});

for (const [kind, key] of [["body", "2"], ["criteria", "2"], ["close-note", "2.1"]] as const) {
  test.skipIf(!archiveWrites)(`a companion without its ${kind} member is not adopted, not called whole, and not given up (#490)`, async () => {
    const path = await closed();
    const copy = join(dirname(path), "copied.md");
    copyFileSync(path, copy);
    cutFrame(companion(path), kind, key);
    const gap = new RegExp(`${kind} ${key.replace(".", "\\.")} sha256 [0-9a-f]{16} has no matching frame \\(named by record 2\\)`, "u");
    const adopt = await run(["archive", copy, "--adopt", companion(path), "--dry-run", "--json"]);
    expect(adopt.code).toBe(3);
    expect(JSON.parse(adopt.stdout).error).toMatch(gap);
    expect(JSON.parse(adopt.stdout).nextCommand).toBeUndefined();
    const lost = await run(["sync", copy, "--archive-lost", "--dry-run"]);
    expect(lost.code).toBe(2);
    for (const text of [(await w278(copy))[0]!, lost.stderr]) {
      expect(text).toMatch(gap);
      expect(text).not.toContain("beside it holds every frame it points to");
      expect(text).not.toContain("--adopt /");
      expect(text).not.toContain("record the loss with");
      // Whatever directory the command runs in (this one is not the ledger's).
      expect(text).toContain("copy it to 'copied.archive.md' and set its line 2 to `ledger=copied.md`");
    }
    // The way out it names works, and leaves exactly the one gap.
    writeFileSync(companion(copy), readFileSync(companion(path), "utf8").replace("ledger=old.md", "ledger=copied.md"));
    expect(await w278(copy)).toHaveLength(1);
    expect(existsSync(companion(copy))).toBe(true);
  });
}

test.skipIf(!archiveWrites)("a sibling with some of the frames is named as such, and the loss stays recordable (#489)", async () => {
  const path = await closed();
  await apply(["close", path, "3", "--status", "已修", "--criteria-from-body"]);
  const copy = join(dirname(path), "copied.md");
  copyFileSync(path, copy);
  cutFrame(companion(path), "record", "3");
  expect((await w278(copy))[0]).toMatch(/'old\.archive\.md' beside it holds only some of them \(record 3 sha256 [0-9a-f]{16} has no matching frame\)/u);
  const lost = await run(["sync", copy, "--archive-lost", "--dry-run"]);
  expect(lost.code).toBe(0);
});

test.skipIf(!archiveWrites)("reopen refuses without the criteria frame, and the exit it names works (#496)", async () => {
  for (const text of ["条目甲；条目乙", "改写后的判据"]) {
    const path = await closed();
    const cell = JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria as string;
    cutFrame(companion(path), "criteria", "2");
    const before = [readFileSync(path, "utf8"), readFileSync(companion(path), "utf8")];
    const refused = await run(["reopen", path, "2", "--dry-run", "--json"]);
    expect(refused.code).toBe(3);
    expect(JSON.parse(refused.stdout).error).toContain("no criteria frame for #2 with sha256");
    expect(JSON.parse(refused.stdout).error).toContain("--replace-archived-criteria");
    expect(JSON.parse(refused.stdout).nextCommand).toBeUndefined();
    expect([readFileSync(path, "utf8"), readFileSync(companion(path), "utf8")]).toEqual(before);
    const wanted = text === "改写后的判据" ? text : cell;
    await apply(["close", path, "2", "--criteria", wanted, "--replace-archived-criteria"]);
    expect(await w278(path)).toEqual([]);
    if (wanted === cell) expect(readFileSync(companion(path), "utf8")).not.toContain("v1 kind=criteria key=2");
    await apply(["reopen", path, "2"]);
    expect((await run(["check", path])).code).toBe(0);
  }
});

test.skipIf(!archiveWrites)("with the body and the criteria frame gone, the two exits lead to a skeleton (#496)", async () => {
  const path = await closed();
  const cell = JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria as string;
  cutFrame(companion(path), "criteria", "2");
  cutFrame(companion(path), "body", "2");
  await apply(["close", path, "2", "--criteria", cell, "--replace-archived-criteria"]);
  await apply(["reopen", path, "2", "--skeleton"]);
  expect((await run(["check", path])).code).toBe(0);
});

test.skipIf(!archiveWrites)("a readable criteria frame keeps the same-text correction a no-op", async () => {
  const path = await closed();
  const cell = JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria as string;
  const before = readFileSync(path, "utf8");
  const same = await run(["close", path, "2", "--criteria", cell, "--replace-archived-criteria"]);
  expect(same.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test.skipIf(!archiveWrites)("reopen keeps the pointer of a lost note, says so, and the ledger's archive stays writable (#496)", async () => {
  const path = await closed();
  cutFrame(companion(path), "close-note", "2.1");
  const preview = await run(["reopen", path, "2", "--dry-run"]);
  expect(preview.stderr).toMatch(/note: #2 would be open with 1 closing review note that cannot be read: close-note 2\.1 sha256 [0-9a-f]{16} has no matching frame/u);
  await apply(["reopen", path, "2"]);
  expect((await w278(path)).join()).toContain("close-note pointer 2.1 names no close-note frame");
  // One lost note must not stop another issue, or this one, from being filed.
  await apply(["close", path, "3", "--status", "已修", "--criteria-from-body"]);
  await apply(["close", path, "2", "--status", "已修", "--criteria-from-body"]);
  expect(readFileSync(path, "utf8")).toContain("kind=record key=2");
  expect((await w278(path)).join()).toContain("names a close-note frame 2.1");
  // With the file gone altogether the note still counts: no fresh archive is begun over it.
  await apply(["reopen", path, "2"]);
  rmSync(companion(path));
  expect((await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--dry-run"])).code).toBe(3);
});

test.skipIf(!archiveWrites)("evidence inside an archived body is the third layer for check, adopt and reopen", async () => {
  const path = await closed();
  // Refile #2's body with a moved round in it, as `body --to-archive` before a close leaves it.
  const archive = companion(path);
  const text = readFileSync(archive, "utf8");
  const evidence = ["**复核记录（2026-12-01）**：旧一轮"];
  const pointer = `<!-- issuemd:archived kind=evidence key=2 sha256=${payloadSha(evidence).slice(0, 16)} -->`;
  const show = JSON.parse((await run(["show", path, "2", "--json"])).stdout).body.content as string;
  const body = [...show.replace(/\n$/u, "").split("\n"), "", "**外移记录**：1 轮", pointer];
  const record = [`<!-- issuemd:archived kind=body key=2 sha256=${payloadSha(body).slice(0, 16)} -->`];
  const frames = (["body", "record"] as const).map((kind) => serializeArchiveFrame({ kind, key: "2", date: "2026-12-23", payload: kind === "body" ? body : record }, words).join("\n"));
  writeFileSync(archive, `${text.trimEnd()}\n\n${frames.join("\n\n")}\n`);
  writeFileSync(path, readFileSync(path, "utf8").replace(/kind=record key=2 sha256=[0-9a-f]{16}/u, `kind=record key=2 sha256=${payloadSha(record).slice(0, 16)}`));
  expect(await w278(path)).toEqual([expect.stringContaining("#2's archived body names an evidence frame sha256")]);
  const refused = await run(["reopen", path, "2", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("points to moved evidence that cannot be read: evidence 2 sha256");
  const copy = join(dirname(path), "copied.md");
  copyFileSync(path, copy);
  const adopt = await run(["archive", copy, "--adopt", archive, "--dry-run"]);
  expect(adopt.code).toBe(3);
  expect(adopt.stderr).toContain("has no matching frame (named by body 2)");
  writeFileSync(archive, `${readFileSync(archive, "utf8")}\n${serializeArchiveFrame({ kind: "evidence", key: "2", date: "2026-12-23", blocks: 1, label: "复核记录（2026-12-01）", payload: evidence }, words).join("\n")}\n`);
  expect(await w278(path)).toEqual([]);
  await apply(["reopen", path, "2"]);
});

test.skipIf(!archiveWrites)("a reopened issue's lost note is one gap, not a reason to give up the archive", async () => {
  const path = await closed();
  cutFrame(companion(path), "close-note", "2.1");
  await apply(["reopen", path, "2"]);
  await apply(["close", path, "3", "--status", "已修", "--criteria-from-body"]);
  const copy = join(dirname(path), "copied.md");
  copyFileSync(path, copy);
  const lost = await run(["sync", copy, "--archive-lost", "--dry-run"]);
  expect(lost.code).toBe(2);
  for (const text of [lost.stderr, (await w278(copy))[0]!]) {
    expect(text).toMatch(/holds every other frame the ledger names, but close-note 2\.1 sha256 [0-9a-f]{16} has no matching frame/u);
    expect(text).not.toContain("record the loss with");
  }
});

test("a renamed or missing archive file is repaired, not answered by dropping the criteria pointer", async () => {
  // The form before records: body and criteria pointers in 附录.
  const cell = "条目甲；条目乙";
  const text = canonical;
  const row = text.split("\n").find((line) => /^\| 1 \|/u.test(line))!;
  const cells = row.split("|");
  cells[cells.length - 2] = ` ${cell} `;
  const body = ["", "**现象**：x", "", "**验收判据**：", "1. 条目甲", "2. 条目乙", ""];
  const criteria = [cell];
  const sha = (payload: string[]) => payloadSha(payload).slice(0, 16);
  const pointers = [`<!-- issuemd:archived kind=body key=1 sha256=${sha(body)} -->`, `<!-- issuemd:archived kind=criteria key=1 sha256=${sha(criteria)} -->`];
  const path = make(text.replace(row, cells.join("|")).replace("\n## 附录\n", `\n## 附录\n\n${pointers.join("\n")}\n`));
  const frames = [{ kind: "body", key: "1", date: "2026-12-01", payload: body }, { kind: "criteria", key: "1", date: "2026-12-01", payload: criteria }] as const;
  const archive = `# zzz.md 归档\n<!-- issuemd:archive-file:v1 ledger=zzz.md -->\n\n${frames.map((frame) => serializeArchiveFrame({ ...frame, payload: [...frame.payload] }, words).join("\n")).join("\n\n")}\n`;
  const drop = ["close", path, "1", "--criteria", cell, "--replace-archived-criteria"];
  writeFileSync(companion(path), archive);
  const foreign = await run(drop);
  expect({ code: foreign.code, names: foreign.stderr.includes("ledger=old.md") }).toEqual({ code: 3, names: true });
  const reopen = await run(["reopen", path, "1", "--dry-run"]);
  expect(reopen.code).toBe(3);
  expect(reopen.stderr).toContain("ledger=old.md");
  expect(reopen.stderr).not.toContain("--replace-archived-criteria");
  rmSync(companion(path));
  expect((await run(drop)).code).toBe(3);
  expect((await run(["reopen", path, "1", "--dry-run"])).stderr).toContain("--skeleton");
  writeFileSync(companion(path), archive.replaceAll("zzz.md", "old.md"));
  expect((await run(["reopen", path, "1", "--dry-run"])).code).toBe(0);
});
