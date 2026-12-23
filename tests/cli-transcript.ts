/**
 * A CLI session as one readable text, for committed snapshots: for each run
 * the command, exit code, stdout, stderr, and what it changed on disk.
 *
 * Only what differs between two scratch copies is masked: the directory
 * ($DIR), the ledger identity digest (<ID>), and the token segments that hash
 * them (<OP>, <HASH>, <PLAN>). Everything else is kept, in this compact form:
 *
 * - each token is listed once at the end and named <token N> where it is
 *   printed, so a changed or mismatched token still shows;
 * - a text shown earlier in the session is written `= <where>`, or
 *   `‹<where>›` inside a longer one; `[from, to)` are the characters of it;
 * - a run with no `file` part changed nothing in the ledger's directory;
 *   changed files are shown as line hunks, new ones in full, and one whose
 *   line ends are all CRLF, or are mixed, says so;
 * - `␍` is a carriage return, `<BOM>` a byte order mark, and `x{×200}` a run
 *   of one character.
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { ledgerIdentityDigest } from "../src/body-manifest.js";
import type { CliResult } from "../src/cli-result.js";

type Run = (argv: string[]) => Promise<CliResult>;
type Files = Map<string, string>;

/**
 * Replace the parts of `text` that depend on where the ledger at `path` lies.
 * `expunge` binds its --to path into the operation digest of its tokens; every
 * other verb's digest is the same everywhere and stays.
 */
export function maskPaths(text: string, path: string, verb: string | undefined): string {
  const dir = dirname(path), real = realpathSync(dir);
  // The real directory first: macOS temp directories resolve through /private.
  return text.split(real).join("$DIR").split(dir).join("$DIR").split(ledgerIdentityDigest(path)).join("<ID>")
    .replace(/(\b[0-9a-f]{16}-<ID>[0-9a-f]{16})([0-9a-f]{16})(?:(-r\d-\d{4}-\d{2}-\d{2}-)[0-9a-f]{64})?/gu, (_all, head: string, operation: string, effect?: string) => `${head}${verb === "expunge" ? "<OP>" : operation}${effect ? `${effect}<HASH>` : ""}`)
    .replace(/\b((?:v[123]|e1):(?:\d{4}-\d{2}-\d{2}:)?(?:[A-Za-z0-9_-]+:)?)[0-9a-f]{64}\b/gu, (all, head: string) => /^v1:(?:0{64}|1{64})$/u.test(all) ? all : `${head}<PLAN>`);
}

const TOKEN = /\b(?:[0-9a-f]{16}-<ID>[0-9a-f]{16}(?:<OP>|[0-9a-f]{16})(?:-r\d-\d{4}-\d{2}-\d{2}-<HASH>(?:-\d+)*)?|(?:v[123]|e1):(?:\d{4}-\d{2}-\d{2}:)?(?:[A-Za-z0-9_-]+:)?<PLAN>)/gu;
const visible = (text: string) => text.replaceAll("\uFEFF", "<BOM>").replaceAll("\r", "␍").replace(/(.)\1{199,}/gu, (run, char: string) => `${char}{×${run.length / char.length}}`);
const indented = (text: string) => {
  const lines = visible(text).split("\n");
  const ended = lines.at(-1) === "";
  if (ended) lines.pop();
  return [...lines.map((line) => `  |${line}`), ...(ended ? [] : ["  (no newline at the end)"])];
};

const lineEnds = (text: string) => !text.includes("\r") ? "" : /(?<!\r)\n|\r(?!\n)/u.test(text) ? " (mixed line ends)" : " (CRLF)";

/**
 * A transcript without what a CRLF ledger with a byte order mark shows
 * differently from its LF twin: the marks and the content snapshots. Mixed
 * line ends still show.
 */
export function likeLf(transcript: string): string {
  return transcript.replaceAll("␍", "").replaceAll("<BOM>", "").replaceAll(" (CRLF)", "").replaceAll("\\r\\n", "\\n").replace(/(?<![0-9a-f])[0-9a-f]{16}(?![0-9a-f])/gu, "<S>");
}

/** The changed lines between two texts, as `@@ old line, new line @@` hunks without context. */
function hunks(before: string, after: string): string[] {
  const a = before.split("\n"), b = after.split("\n");
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  }
  const out: string[] = [];
  let i = 0, j = 0, open = false;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; open = false; continue; }
    if (!open) out.push(`  @@ ${i + 1}, ${j + 1} @@`);
    open = true;
    if (j >= b.length || i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!) out.push(`  -${visible(a[i++]!)}`);
    else out.push(`  +${visible(b[j++]!)}`);
  }
  return out;
}

function filesIn(dir: string): Files {
  return new Map(readdirSync(dir, { withFileTypes: true }).filter((entry) => !entry.isDirectory()).map(({ name }) => name).sort()
    .map((name) => [name, readFileSync(join(dir, name)).toString("utf8")]));
}

export class Transcript {
  private readonly out: string[] = [];
  /** Where each block of lines, and each whole printed string, was first shown. */
  private readonly seen = new Map<string, string>();
  private readonly strings = new Map<string, string>();
  private runs = 0;
  private verb: string | undefined;

  constructor(private readonly runner: Run) {}

  /** A heading between copies or phases. */
  note(text: string): void { this.out.push(`## ${text}`); }

  /** Run `argv` on the ledger at `path` and record it with the files it changed. */
  async run(path: string, argv: string[]): Promise<CliResult> {
    this.verb = argv[0];
    const dir = dirname(path);
    const before = filesIn(dir);
    const result = await this.runner(argv);
    const after = filesIn(dir);
    const at = `run ${++this.runs}`;
    this.out.push("", `$ ${visible(this.mask(argv.map((arg) => /^[^\s"']+$/u.test(arg) ? arg : JSON.stringify(arg)).join(" "), path))}`, `exit ${result.code}  (${at})`);
    this.text(`${at} stdout`, "stdout", result.stdout, path);
    this.text(`${at} stderr`, "stderr", result.stderr, path);
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(name), now = after.get(name);
      if (old === now) continue;
      const ends = lineEnds(now ?? "");
      // Without its line ends only when all of them are the same, before and after.
      const plain = (text: string) => this.mask(ends === " (CRLF)" && lineEnds(old ?? now!) === ends ? text.replaceAll("\r\n", "\n") : text, path);
      const shown = now === undefined ? ["  (removed)"] : old === undefined ? indented(plain(now)) : hunks(plain(old), plain(now));
      this.once(`${at} ${name}`, `file ${name}${old === undefined ? " (new)" : ""}${ends}`, shown);
    }
    return result;
  }

  private mask(text: string, path: string): string { return maskPaths(text, path, this.verb); }

  toString(): string {
    const names = new Map<string, string>();
    const body = this.out.join("\n").trim().replace(TOKEN, (token) => {
      if (!names.has(token)) names.set(token, `<token ${names.size + 1}>`);
      return names.get(token)!;
    });
    return [body, ...(names.size ? ["", ...[...names].map(([token, name]) => `${name} ${token}`)] : []), ""].join("\n");
  }

  /** Push `lines` under `label`, or where the same lines were shown before. */
  private once(where: string, label: string, lines: string[]): void {
    const key = lines.join("\n");
    const first = this.seen.get(key);
    if (first) { this.out.push(`${label} = ${first}`); return; }
    if (key.length > 40) this.seen.set(key, where);
    this.out.push(`${label}:`, ...lines);
  }

  private text(where: string, label: string, text: string, path: string): void {
    if (text === "") return;
    if (text.startsWith("{") && text.endsWith("\n")) {
      const json = JSON.parse(text) as Record<string, unknown>;
      // Only a stdout this rendering loses nothing of is shown by its keys.
      if (`${JSON.stringify(json)}\n` === text) { this.once(where, `${label} (one JSON line)`, this.keys(where, json, path)); return; }
    }
    const shown = this.mask(text, path);
    this.once(where, label, indented(this.known(shown)));
    if (!this.strings.has(shown)) this.strings.set(shown, where);
  }

  /** An object's keys in order. */
  private keys(where: string, object: Record<string, unknown>, path: string): string[] {
    return Object.entries(object).map(([key, value]) => {
      if (typeof value !== "string") return `  ${key}: ${visible(this.mask(JSON.stringify(value), path))}`;
      const text = this.mask(value, path);
      const first = this.found(text);
      if (first) return `  ${key} = ${first}`;
      const line = `  ${key}: ${visible(JSON.stringify(this.known(text)))}`;
      this.strings.set(text, `${where} ${key}`);
      return line;
    });
  }

  /** Where a text of some length was shown before, by itself or, as characters [from, to), within another. */
  private found(text: string): string | undefined {
    if (text.length <= 40) return undefined;
    const same = this.strings.get(text);
    if (same || text.length <= 120) return same;
    for (const [earlier, where] of this.strings) {
      const from = earlier.indexOf(text);
      if (from >= 0) return `${where} [${from}, ${from + text.length})`;
    }
    return undefined;
  }

  /** `text` with the long texts shown before replaced by where they were. */
  private known(text: string): string {
    for (const [earlier, where] of [...this.strings].sort(([a], [b]) => b.length - a.length)) {
      if (earlier.length > 120 && earlier.length < text.length) text = text.split(earlier).join(`‹${where}›`);
    }
    return text;
  }
}
