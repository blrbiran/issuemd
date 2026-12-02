import { archiveInventory, bodyBlocks, KEPT_BODY_END, KEPT_BODY_VERSION_V3, locateArchivePayload, type parseLedger } from "./ledger.js";
import { idText, parseId } from "./issue-id.js";
import { endsInFence } from "./ledger-edit.js";

/**
 * `supersedes` (round 40 §6, dogfood #264): the earlier key of the same id this
 * note corrects, as written in the marker. `supersedesInvalid` marks a relation
 * that is a W273 problem (other id, missing or later key, a key superseded more
 * than once): readers must not present it as a link.
 */
export type CloseNote = {
  id: string; key: string; date: string; line: number; lines: string[]; start: number; end: number;
  supersedes?: string; supersedesInvalid?: true;
};
type Problem = { line: number; id?: string; message: string };

const heading = /^### 关闭复核记录 #([1-9]\d*[a-z]?)（(\d{4}-\d{2}-\d{2})）$/;
const headingSignature = /^[ \t]*(?:>[ \t]*)*#{1,6}[ \t]*关闭复核记录(?=[ \t#（(]|$)/;
const ownerAfterHeading = /^[ \t]*#(\d+[a-z]?)(?![\w-])/;
// `supersedes=ID.N` is optional and sits between key and lines (round 40 §6).
const marker = /^<!-- issuemd:close-note:v1 key=([1-9]\d*[a-z]?)\.([1-9]\d*)(?: supersedes=([1-9]\d*[a-z]?\.[1-9]\d*))? lines=([1-9]\d*) -->$/;
const markerSignature = /^[ \t]*(?:>[ \t]*)*<!--[ \t]*issuemd:close-note(?=[:\s]|$)/;
const endMarker = "<!-- issuemd:close-note:end -->";

function owner(value: string | undefined): string | undefined {
  const parsed = value == null ? undefined : parseId(value);
  return parsed && idText(parsed);
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

function hasPayload(lines: string[]): boolean {
  return lines.some((line) => line.trim() !== "") && lines.every((line) => !/[\r\n]/.test(line));
}

function tildeRun(line: string): number {
  return /^ {0,3}(~{3,})/.exec(line)?.[1]?.length ?? 0;
}

export function serializeCloseNote(id: string, date: string, sequence: number, lines: string[], supersedes?: string): string[] {
  if (owner(id) !== id || !validDate(date) || !Number.isSafeInteger(sequence) || sequence < 1 || !hasPayload(lines)) {
    throw new Error("Invalid close note identifier, date, sequence, or payload");
  }
  const earlier = supersedes == null ? undefined : /^([1-9]\d*[a-z]?)\.([1-9]\d*)$/.exec(supersedes);
  if (supersedes != null && (!earlier || earlier[1] !== id || Number(earlier[2]) >= sequence)) {
    throw new Error("A close note can only supersede an earlier note of the same id");
  }
  const fence = "~".repeat(lines.reduce((length, line) => Math.max(length, tildeRun(line) + 1), 3));
  return [
    `### 关闭复核记录 #${id}（${date}）`,
    `<!-- issuemd:close-note:v1 key=${id}.${sequence}${supersedes == null ? "" : ` supersedes=${supersedes}`} lines=${lines.length} -->`,
    fence, ...lines, fence, endMarker,
  ];
}

// A canonical body fence and tail must be at the exact offsets claimed by the
// count. Never search forward for a replacement closing fence or tail marker.
function readFrame(lines: string[], line: number, count: number): { end: number; lines: string[] } | undefined {
  const fence = lines[line + 1] ?? "";
  if (!/^~{3,}$/.test(fence) || !Number.isSafeInteger(count) || count > lines.length - line - 4) return undefined;
  const close = line + 2 + count;
  if (lines[close] !== fence || lines[close + 1] !== endMarker) return undefined;
  const payload = lines.slice(line + 2, close);
  if (!hasPayload(payload) || payload.some((item) => tildeRun(item) >= fence.length)) return undefined;
  return { end: close + 2, lines: payload };
}

export function inventoryCloseNotes(ledger: ReturnType<typeof parseLedger>): { notes: CloseNote[]; problems: Problem[]; reservedIds: string[] } {
  const { lines } = ledger;
  const { archives, appendices, masks } = archiveInventory(ledger);
  const hidden = (line: number) => masks.fenced[line - 1] || masks.rawHtml[line - 1] || masks.comments[line - 1];
  // A frame printed inside a *body* code fence is an example the issue quotes
  // (dogfood #187); it cannot change the appendix. Comments and raw HTML stay
  // hidden history, and an appendix fence still claims lines. Only the body
  // fence is exempt, and only while the whole frame sits inside it.
  // Only a body whose fences all close inside it can quote a frame: an
  // unclosed body fence can swallow ## 附录 itself, and a real damaged frame
  // behind it must not pass as a quoted example (round 36 review).
  const bodyRanges = appendices.length === 0 ? [] : bodyBlocks(ledger)
    .filter(({ line, end }) => !endsInFence(lines.slice(line, end), true))
    .map(({ line, end }) => ({ start: line, end }));
  const inAppendix = (line: number) => appendices.some(({ line_start, line_end }) => line > line_start && line <= line_end);
  const bodyFenceExample = (line: number) =>
    masks.fenced[line - 1] && !inAppendix(line) && bodyRanges.some(({ start, end }) => line > start && line <= end);
  const payloads: { start: number; end: number }[] = [];
  const disputedPayloads: { start: number; end: number }[] = [];
  const uncertainAfter = new Set<number>();
  for (const { section, appendix } of archives) {
    const previous = payloads.at(-1);
    if (previous && section.line_start <= previous.end) continue;
    // A literal H3 can curtail the Markdown section of a counted v3 archive.
    // Reuse its count/visibility proof up to the enclosing appendix boundary.
    const counted = lines[section.line_start]?.trim() === KEPT_BODY_VERSION_V3;
    const bounds = counted ? { ...section, line_end: appendix.line_end } : section;
    const { range } = locateArchivePayload(ledger, bounds, masks);
    const legacyEndIsUncertain = range?.version === "legacy" && (
      lines[range.framingEnd - 1]?.trim() !== KEPT_BODY_END ||
      lines.slice(range.start - 1, range.framingEnd - 1).some((text, index) =>
        text.trim() === KEPT_BODY_END && !hidden(range.start + index))
    );
    // The archive reader permits a v3 tail inside an HTML comment. Extending
    // past an H3 to suppress potential note signatures needs a visible frame.
    if (range?.version === "v3" && range.framingEnd > section.line_end &&
        (hidden(range.framingEnd - 1) || hidden(range.framingEnd))) {
      disputedPayloads.push({ start: range.start, end: range.framingEnd });
      continue;
    }
    if (!range || legacyEndIsUncertain) {
      uncertainAfter.add(section.line_end + 1);
      continue;
    }
    payloads.push({ start: range.start, end: range.end });
  }

  const notes: CloseNote[] = [];
  const problems: Problem[] = [];
  const reserved = new Set<string>();
  const keyLines = new Map<string, Set<number>>();
  const problem = (line: number, ids: Set<string>, message: string) => {
    if (ids.size === 0) problems.push({ line, message });
    for (const id of ids) problems.push({ line, id, message });
  };

  let archive = 0;
  for (let line = 1; line <= lines.length; line++) {
    while (payloads[archive] && line > payloads[archive]!.end) archive++;
    const text = lines[line - 1]!;
    // Any note-shaped line inside an issue body's code fence is quoted text:
    // real frames live in 附录, which bodyFenceExample excludes. A heading
    // with no marker is the most common quote of a damaged frame, and the
    // body that reports such damage must be writable (dogfood #206).
    if (bodyFenceExample(line) && (headingSignature.test(text) || markerSignature.test(text) || endMarker === text.trim())) {
      continue;
    }
    const headSignature = headingSignature.exec(text);
    const markerText = headSignature ? lines[line] ?? "" : text;
    const hasMarker = markerSignature.test(markerText);
    if (!headSignature && !hasMarker) continue;
    // A nested archive cannot settle ownership inside a disputed outer range.
    const disputed = disputedPayloads.some(({ start, end }) => line >= start && line <= end);
    const payload = payloads[archive];
    if (!disputed && payload && line >= payload.start) continue;

    const ids = new Set<string>();
    const titleId = headSignature && owner(ownerAfterHeading.exec(text.slice(headSignature[0].length))?.[1]);
    if (titleId) ids.add(titleId);
    if (hasMarker) {
      const commentEnd = markerText.indexOf("-->");
      const comment = commentEnd === -1 ? markerText : markerText.slice(0, commentEnd);
      for (const match of comment.matchAll(/(?:^|[ \t])key[ \t]*=[ \t]*(\d+[a-z]?)(?![\w-])(?:\.(\d*))?/g)) {
        const id = owner(match[1]);
        if (!id) continue;
        ids.add(id);
        const sequence = Number(match[2]);
        if (!Number.isSafeInteger(sequence) || sequence < 1) continue;
        const key = `${id}.${sequence}`;
        const claims = keyLines.get(key) ?? new Set<number>();
        claims.add(line);
        keyLines.set(key, claims);
      }
    }
    for (const id of ids) reserved.add(id);

    const head = heading.exec(text);
    const meta = headSignature && marker.exec(markerText);
    const frame = meta ? readFrame(lines, line, Number(meta[4])) : undefined;
    // With exposed metadata the tilde opener starts outside any prior literal
    // block. Check that the Markdown scan covers both delimiters and the payload.
    const frameIsFenced = frame && !hidden(line) && !hidden(line + 1) && !hidden(frame.end) &&
      masks.fenced[line + 1] && masks.fenced[frame.end - 2] &&
      frame.lines.every((_, index) => masks.fenced[line + 2 + index]);
    const appendix = appendices.find((section) => line > section.line_start && line <= section.line_end);
    if (disputed) {
      problem(line, ids, "Close note signature has an ambiguous v3 archive boundary");
    } else if (!head || !meta || !frame || owner(head[1]) !== head[1] || head[1] !== meta[1] ||
        !validDate(head[2]!) || !Number.isSafeInteger(Number(meta[2]))) {
      problem(line, ids, "Malformed or truncated close note frame");
    } else if (!frameIsFenced) {
      problem(line, ids, "Close note frame is hidden or has an unproven literal fence");
    } else if (!appendix || frame.end > appendix.line_end || appendices.length !== 1 || uncertainAfter.has(line)) {
      problem(line, ids, "Close note frame has no unambiguous appendix boundary");
    } else {
      notes.push({ id: head[1]!, key: `${head[1]}.${meta[2]}`, date: head[2]!, line, start: line, ...frame, ...(meta[3] ? { supersedes: meta[3] } : {}) });
    }
    // Skip only a proven literal payload, or the already classified adjacent marker.
    if (frameIsFenced) line = frame.end;
    else if (headSignature && hasMarker) line++;
  }

  const duplicateKeys = new Set<string>();
  for (const [key, claims] of keyLines) {
    if (claims.size < 2) continue;
    duplicateKeys.add(key);
    const id = key.split(".")[0]!;
    for (const line of claims) problems.push({ line, id, message: `Duplicate close note key ${key}` });
  }
  const kept = notes.filter((note) => !duplicateKeys.has(note.key));
  // A correction must point at an earlier, existing note of its own id, and
  // each note is superseded at most once (round 40 §6/§12 R8). The frame is
  // readable either way; the relation is what is ambiguous, so W273.
  const keys = new Set(kept.map((note) => note.key));
  const supersededBy = new Map<string, CloseNote[]>();
  for (const note of kept) {
    const target = note.supersedes;
    if (target == null) continue;
    const [targetId, targetSequence] = target.split(".");
    const at = (message: string) => {
      note.supersedesInvalid = true;
      problems.push({ line: note.line, id: note.id, message: `Close note ${note.key} supersedes ${target}, ${message}` });
    };
    if (targetId !== note.id) at("which belongs to another issue");
    else if (!keys.has(target)) at("which does not exist");
    else if (Number(targetSequence) >= Number(note.key.split(".").at(-1))) at("which is not an earlier note");
    else supersededBy.set(target, [...supersededBy.get(target) ?? [], note]);
  }
  for (const [target, by] of supersededBy) {
    if (by.length < 2) continue;
    for (const note of by) {
      note.supersedesInvalid = true;
      problems.push({ line: note.line, id: note.id, message: `Close note ${target} is superseded by more than one note (${by.map((entry) => entry.key).join(", ")})` });
    }
  }
  return {
    notes: kept,
    problems: problems.sort((a, b) => a.line - b.line),
    reservedIds: [...reserved],
  };
}
