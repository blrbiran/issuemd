import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import * as archive from "../../src/archive-file.js";
import { planExpunge } from "../../src/expunge.js";
import { parseLedger } from "../../src/ledger.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-expunge-v2-closure-"));
const identity = { kind: "criteria", key: "1", sha256: archive.payloadSha(["Original criteria"]) };
const wanted = archive.serializeArchiveFrame({ kind: "criteria", key: "1", date: "2026-12-15", payload: ["Original criteria"] }).map((line) => line === "~~~" ? "~~~~~~" : line);
const other = archive.serializeArchiveFrame({ kind: "criteria", key: "5", date: "2026-12-15", payload: ["Unrelated payload"] });
const withArchive = (frames: string[][]) => {
  const file = fixture(canonical);
  writeFileSync(file.replace(/x\.md$/u, "x.archive.md"), [...archive.ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((lines) => [...lines, ""])].join("\n"));
  return file;
};

const envelopes = (file: string) => archive.readSelectedArchiveEnvelopes(file, [identity]);

function planWithProof(file: string, text: string) {
  const result = archive.withArchivePhysicalFacts(file, ({ manifest, loadPayload, exact }) => planExpunge(parseLedger(text), file, ["1"], {
    frames: manifest.frames,
    load: loadPayload,
    physicalCount: ({ kind, key, sha256 }) => exact(kind, key, sha256)?.count ?? 0,
  }, true));
  return "value" in result ? result.value : { code: 3, error: result.problem ?? "missing archive" };
}
const ptr = ({ kind, key, sha256 }: archive.FrameIdentity) => `<!-- issuemd:archived kind=${kind} key=${key} sha256=${sha256.slice(0, 16)} -->`;

test("the planner's closure includes owned criteria and evidence reachable only via a body", () => {
  const evidence = ["Retired exclusive evidence"];
  const evidenceId = { kind: "evidence", key: "1", sha256: archive.payloadSha(evidence) };
  const body = ["### Issue 1: preserved body", "", "**外移记录**：原正文。", ptr(evidenceId), "", "~~~", "<!-- issuemd:archived malformed example -->", "~~~"];
  const bodyId = { kind: "body", key: "1", sha256: archive.payloadSha(body) };
  const file = withArchive([other, wanted, archive.serializeArchiveFrame({ kind: "body", key: "1", date: "2026-12-15", payload: body }),
    archive.serializeArchiveFrame({ kind: "evidence", key: "1", date: "2026-12-15", label: "复核记录", blocks: 1, payload: evidence })]);
  const result = planWithProof(file, `${canonical}\n${ptr(identity)}\n${ptr(bodyId)}\n`);
  expect("error" in result ? result : result.frameProofs?.get("1")).toEqual([identity, bodyId, evidenceId]);
});

test("a visible required malformed pointer inside a kept body cannot be sealed", () => {
  const body = ["### Issue 1: preserved body", "", "**外移记录**：原正文。", "<!-- issuemd:archived kind=evidence key=1 sha256=oops -->"];
  const bodyId = { kind: "body", key: "1", sha256: archive.payloadSha(body) };
  const file = withArchive([archive.serializeArchiveFrame({ kind: "body", key: "1", date: "2026-12-15", payload: body })]);
  const result = planWithProof(file, `${canonical}\n${ptr(bodyId)}\n`);
  expect(result).toMatchObject({ code: 3, error: expect.stringContaining("malformed") });
});

test("a previously recorded loss cannot be sold as complete export evidence", () => {
  const file = withArchive([other]);
  const result = planWithProof(file, `${canonical}\n> 外移内容已丢失：kind=body key=1 sha256=1234567890abcdef（原正文）\n`);
  expect(result).toMatchObject({ code: 3, error: expect.stringContaining("loss") });
});

test("a frozen kept body with a visible loss has no complete export proof", () => {
  const file = withArchive([other]);
  const kept = serializeKeptBodyV3("1", "登录页闪烁", ["**现象**：历史记录", "", "> 外移内容已丢失：kind=evidence key=1 sha256=1234567890abcdef（原记录）"]);
  const result = planWithProof(file, `${canonical}\n${kept.join("\n")}\n`);
  expect(result).toMatchObject({ code: 3, error: expect.stringContaining("loss") });
});

test("selected frame copy preserves noncanonical-but-valid physical envelope bytes", () => {
  const result = envelopes(withArchive([other, wanted, other]));
  expect("value" in result ? result.value : result).toEqual([wanted]);
});

test("same-digest physical duplicates are ambiguous for a selected frame", () => {
  const result = envelopes(withArchive([wanted, wanted]));
  expect("problem" in result ? result.problem : undefined).toContain("2 physical frames");
  expect("value" in result).toBe(false);
});

test("an oversized unrelated physical line stops the envelope scan before copying any frames", () => {
  const large = archive.serializeArchiveFrame({ kind: "criteria", key: "5", date: "2026-12-15", payload: ["x".repeat(1024 * 1024 + 1)] });
  const result = envelopes(withArchive([large, wanted]));
  expect("problem" in result ? result.problem : undefined).toContain("budget");
  expect("value" in result).toBe(false);
});

test("unavailable exact frame has no proof even when another owner's frame exists", () => {
  const result = envelopes(withArchive([other]));
  expect("problem" in result ? result.problem : undefined).toContain("missing");
  expect("value" in result).toBe(false);
});
