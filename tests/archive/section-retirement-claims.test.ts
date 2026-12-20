import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { payloadSha, withArchivePhysicalFacts, type FrameInput } from "../../src/archive-file.js";
import * as states from "../../src/section-retirement-claims.js";
import { encodeRetirementProof } from "../../src/section-retirement-proof.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const fixture = writerInDirs(tempDir("issuemd-retired-claims-"));
const key = "s-0123456789ab";
const payload = ["Archived text."];
const child = { key, sha256: payloadSha(payload) };
const layout = encodeRetirementProof({ level: 3, title: "记录", occurrence: 1, eol: "\n", terminated: true,
  lines: ["### 记录", "", "**外移记录**：内容。", `<!-- issuemd:archived kind=section key=${key} sha256=${child.sha256.slice(0, 16)} -->`], references: [child] });
if (!("identity" in layout)) throw new Error(layout.problem);
const content: FrameInput = { kind: "section", key, title: "记录", date: "2026-12-15", payload };
const identity = layout.identity;
const control: FrameInput = { kind: "section", key: identity.key, title: "退休小节布局 v1", date: "2026-12-15", payload: [layout.line] };

function claims(frames: FrameInput[], markers: states.RetirementRecord[] = [{ line: 8, identity }], live: ReadonlySet<string> = new Set()) {
  const file = fixture(canonical);
  writeFileSync(file.replace(/x\.md$/u, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((frame) => [...serializeArchiveFrame(frame), ""])].join("\n"));
  const result = withArchivePhysicalFacts(file, (facts) => states.resolveRetiredSections(markers, facts, live));
  if (!("value" in result)) throw new Error(result.problem);
  return result.value;
}

test("an active layout proof claims only its exact ordered child", () => {
  const result = claims([control, content]);
  expect(result.problems).toEqual([]);
  expect(result.active.map(({ record, children }) => [record, children.map(({ key, sha256 }) => ({ key, sha256 }))])).toEqual([[{ line: 8, identity: layout.identity }, [child]]]);
});

test("a missing child or physical duplicate gives no active claim", () => {
  for (const frames of [[control], [control, content, content], [control, control, content]]) {
    const result = claims(frames);
    expect(result.active).toEqual([]);
    expect(result.problems).toMatchObject([{ line: 8 }]);
  }
});

test("a duplicate slot or an existing live owner prevents a retired claim", () => {
  const duplicate = claims([control, content], [{ line: 8, identity }, { line: 10, identity }]);
  expect(duplicate.active).toEqual([]);
  expect(duplicate.problems.map(({ line }) => line)).toEqual([8, 10]);
  const competing = claims([control, content], undefined, new Set([states.sectionFrameIdentity(child)]));
  expect(competing.active).toEqual([]);
  expect(competing.problems).toMatchObject([{ line: 8, problem: expect.stringContaining("live") }]);
});
