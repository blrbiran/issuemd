/** Shell-state safety: wrap an argument in single quotes so it pastes back as one word. */
export const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export function clip(text: string, max = 100): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}
