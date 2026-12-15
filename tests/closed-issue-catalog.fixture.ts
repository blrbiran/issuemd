import { writeFileSync } from "node:fs";
import { ARCHIVE_HEADER, payloadSha, serializeArchiveFrame, type FrameIdentity } from "../src/archive-file.js";
import { closedCatalogWitness, editClosedCatalog, emptyClosedCatalog } from "../src/closed-issue-catalog.js";
import { join } from "node:path";
import { canonical, tempDir } from "./kit.js";

export const heading = "### 闭项归档目录 <!-- issuemd:closed-catalog:v1 -->";
export const issueCatalog = "issue-catalog";
export const date = "2026-12-15";
export const row = "| 8a, 22 | 已修 | | exact grouped ID | checked |";
export const base = canonical.replace("## 正文", `${row}\n\n## 正文`).replace(`\n\n${row}`, `\n${row}`);

export function ptr(frame: FrameIdentity) {
  return `<!-- issuemd:archived kind=${frame.kind} key=${frame.key} sha256=${frame.sha256.slice(0, 16)} -->`;
}

export function frame(kind: "body" | "criteria" | "close-note" | "evidence", key: string, payload: string[]) {
  const identity = { kind, key, sha256: payloadSha(payload) };
  return { identity, raw: serializeArchiveFrame({ kind, key, date, payload, label: "复核记录", blocks: 1 }) };
}

export function catalog(id: string, ...members: FrameIdentity[]) {
  const planned = editClosedCatalog(emptyClosedCatalog(id), members.map((add) => ({ add })));
  if ("problem" in planned || !planned.root) throw new Error("fixture needs a directory root");
  const frames = planned.written.map(({ payload }) =>
    frame("body", id, [payload]).raw.map((line) => line.replace("kind=body ", `kind=${issueCatalog} `)));
  return { id, sha256: planned.root, frames };
}

type Root = { id: string; sha256: string };
export const pointer = ({ id, sha256 }: Root) => `<!-- issuemd:closed-catalog-root:v1 id=${id} sha256=${sha256} -->`;
export function witness(roots: readonly Root[]) {
  const committed = closedCatalogWitness(roots);
  if ("problem" in committed) throw new Error(committed.problem);
  return `<!-- issuemd:closed-catalog-witness:v1 count=${committed.count} sha256=${committed.sha256} -->`;
}

export function text(roots: readonly Root[], entries = roots.map(pointer), led = base) {
  return `${led.replace("## 怎么用", `${witness(roots)}\n\n## 怎么用`).trimEnd()}\n\n${heading}\n${entries.join("\n")}\n`;
}

export function catalogFixture(ledger: string, frames: readonly string[][]) {
  const dir = tempDir("issuemd-closed-claims-");
  const file = join(dir, "x.md");
  writeFileSync(file, ledger);
  writeFileSync(join(dir, "x.archive.md"), [...ARCHIVE_HEADER("x.md"), "", ...frames.flatMap((source) => [...source, ""])].join("\n"));
  return file;
}
