/** Shell-state safety: wrap an argument in single quotes so it pastes back as one word. */
export const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Writable file argument in a suggested command, not a replay of stdin. */
export const ledgerArgument = (file: string) => file === "-" ? "FILE" : shellQuote(file.startsWith("-") ? `./${file}` : file);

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
