/** Shell-state safety: wrap an argument in single quotes so it pastes back as one word. */
export const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * A word in a hint written for a person to read (a status, `NAME=closed`):
 * quoted only when a shell would split or expand it, so CJK words stay
 * readable. Replayed commands (`next:`) use `shellWord`.
 */
export const hintWord = (text: string) => /[\s'"`$\\!*?&|;<>()[\]{}#~]/u.test(text) || text.startsWith("=") ? shellQuote(text) : text;

/**
 * A word that pastes back unchanged in sh, bash and zsh stays bare; anything
 * else is single-quoted. A leading `=` is quoted too: zsh expands `=cmd` to a path.
 */
export const shellWord = (value: string) => /^[A-Za-z0-9_@%+:,./-][A-Za-z0-9_@%+=:,./-]*$/.test(value) ? value : shellQuote(value);

/**
 * A path in a suggested command: the one quoting rule every message and the
 * `next:` replay share. A leading dash gets `./` so it is not read as an
 * option; a control character cannot be pasted safely, so the placeholder
 * stands in for it.
 */
export const pathArgument = (path: string, placeholder = "FILE") =>
  /[\u0000-\u001f\u007f]/u.test(path) ? placeholder : shellWord(path.startsWith("-") ? `./${path}` : path);

/** The ledger argument in a suggested command; stdin has no path to name. */
export const ledgerArgument = (file: string) => file === "-" ? "FILE" : pathArgument(file);

/**
 * Stands for the ledger argument in any message. Parsers, checks and planners
 * never learn the caller's path: they write `issuemd split ${LEDGER} 12`, and
 * run() renders it once with the caller's own FILE (renderLedgerArgument).
 * Private-use characters, so ledger text cannot fake it and a message that
 * skipped rendering is visible (tests assert none ever reaches a caller).
 */
export const LEDGER = "\uE000FILE\uE001";

/** The same rendering over a structured result (receipt meta): strings anywhere inside; unchanged objects keep their identity. */
export function renderLedgerArgumentDeep<T>(value: T, file: string | undefined): T {
  if (typeof value === "string") return renderLedgerArgument(value, file, false) as T;
  if (Array.isArray(value)) {
    const next = value.map((item) => renderLedgerArgumentDeep(item, file));
    return (next.some((item, index) => item !== value[index]) ? next : value) as T;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      next[key] = renderLedgerArgumentDeep(item, file);
      if (next[key] !== item) changed = true;
    }
    return (changed ? next : value) as T;
  }
  return value;
}

/** Streamed output (find): render chunk by chunk, holding back a tail that could start a LEDGER split across chunks. */
export function* renderLedgerArgumentChunks(chunks: Iterable<string>, file: string | undefined, json: boolean): Iterable<string> {
  let carry = "";
  for (const chunk of chunks) {
    const text = carry + chunk;
    let hold = 0;
    for (let size = Math.min(LEDGER.length - 1, text.length); size > 0; size--) {
      if (LEDGER.startsWith(text.slice(text.length - size))) { hold = size; break; }
    }
    carry = text.slice(text.length - hold);
    const out = renderLedgerArgument(text.slice(0, text.length - hold), file, json);
    if (out) yield out;
  }
  if (carry) yield carry;
}

/** Replace LEDGER in one command's output; JSON output gets the argument JSON-escaped. */
export function renderLedgerArgument(text: string, file: string | undefined, json: boolean): string {
  if (!text.includes(LEDGER)) return text;
  const argument = file === undefined ? "FILE" : ledgerArgument(file);
  return text.replaceAll(LEDGER, json ? JSON.stringify(argument).slice(1, -1) : argument);
}

export function clip(text: string, max = 100): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

/** Keep a one-line receipt short: a 900-character old criterion used to push `wrote` off screen. */
export function shortenNote(value: string, byteLimit = 120): string {
  if (Buffer.byteLength(value) <= byteLimit) return JSON.stringify(value);
  let bytes = 0;
  let kept = "";
  for (const char of value) {
    const width = Buffer.byteLength(char);
    if (bytes + width > byteLimit - 3) break; // leave room for the ellipsis
    bytes += width;
    kept += char;
  }
  return `${JSON.stringify(kept + "…")} (${Array.from(value).length} chars)`;
}
