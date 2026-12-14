import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, type FrameInput } from "../../src/archive-file.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-orphan-section-read-"));
const frame: FrameInput = { kind: "section", key: "s-0123456789ab", date: "2026-12-14", title: "历史快照", payload: ["A story kept only in the archive.", "", "细节。"] };
const sha = payloadSha(frame.payload);
const other = { ...frame, title: "Different payload", payload: ["Not the requested frame."] };
const marker = `<!-- issuemd:archived kind=section key=${frame.key} sha256=${sha.slice(0, 16)} -->`;
const args = (file: string) => ["read", file, "--orphan-section", frame.key, sha];
function setup(ledger: string, frames: FrameInput[], tail = "") {
  const file = fixture(ledger);
  const path = file.replace(/\.md$/u, ".archive.md");
  const owner = file.split(/[/\\]/u).at(-1)!;
  writeFileSync(path, [...ARCHIVE_HEADER(owner), "", ...frames.flatMap((value) => [...serializeArchiveFrame(value), ""])].join("\n") + tail);
  return { file, path };
}

test("check discovers one orphan with its full hash; exact read ignores unrelated duplicates and a torn tail", async () => {
  const { file, path } = setup(canonical, [frame, other, other], "\n### Incomplete frame\n");
  const archiveBefore = readFileSync(path);
  const checked = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(checked.archive.orphanFrames).toContainEqual({ kind: "section", key: frame.key, sha16: sha.slice(0, 16), sha256: sha, title: "历史快照", frameLine: 4, code: "W279" });
  const result = await run([...args(file), "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ kind: "section", key: frame.key, sha256: sha, frameLine: 4, payloadLines: frame.payload });
  expect((await run(args(file))).stdout).toBe(`${frame.payload.join("\n")}\n`);
  expect(readFileSync(file, "utf8")).toBe(canonical);
  expect(readFileSync(path)).toEqual(archiveBefore);
  expect(existsSync(`${path}.idx`)).toBe(false);
});

test("a visible labelled pointer claims the frame but a fenced example does not", async () => {
  const husk = `\n\n### 历史快照\n\n**外移记录**：test\n${marker}\n`;
  const live = setup(canonical.trimEnd() + husk, [frame]);
  const refused = await run(args(live.file));
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("live section pointer");
  const fake = setup(canonical.trimEnd() + `\n\n\`\`\`md${husk}\`\`\`\n`, [frame]);
  const result = await run(args(fake.file));
  expect(result.code).toBe(0);
  expect(result.stdout).toBe(`${frame.payload.join("\n")}\n`);
});

test("a visible marker after a hidden label is not a live section claim", async () => {
  const hidden = `\n\n### 历史快照\n\n<!-- quoted example\n**外移记录**：hidden -->\n${marker}\n`;
  const { file } = setup(canonical.trimEnd() + hidden, [frame]);
  const result = await run(args(file));
  expect(result.code).toBe(0);
  expect(result.stdout).toBe(`${frame.payload.join("\n")}\n`);
});

test("physical duplicates and partial SHA selectors cannot return a payload", async () => {
  const { file } = setup(canonical, [frame, { ...frame, title: "Another physical copy" }]);
  const read = await run(args(file));
  expect(read.code).toBe(3);
  expect(read.stdout).toBe("");
  expect(read.stderr).toContain("2 physical frames");
  expect((await run(["read", file, "--orphan-section", frame.key, sha.slice(0, 16)])).code).toBe(2);
});

test("a literal H3 inside a counted kept body cannot own a pointer after the backup", async () => {
  const frozen = serializeKeptBodyV3("1", "登录页闪烁", ["Old body.", "", "### 历史快照", "Literal pasted heading."]);
  const { file } = setup(`${canonical.trimEnd()}\n\n${frozen.join("\n")}\n\n**外移记录**：test\n${marker}\n`, [frame]);
  const result = await run(args(file));
  expect(result.code).toBe(0);
  expect(result.stdout).toBe(`${frame.payload.join("\n")}\n`);
});

test("a frame with an all-Unicode-whitespace payload is not a complete read even when its hash matches", async () => {
  const complete = { ...frame, payload: ["placeholder"] };
  const blankSha = payloadSha([" "]);
  const malformed = serializeArchiveFrame(complete).join("\n").replace("placeholder", " ").replace(payloadSha(complete.payload), blankSha);
  const { file } = setup(canonical, [], `\n${malformed}\n`);
  const result = await run(["read", file, "--orphan-section", frame.key, blankSha]);
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
});
