import { isUtf8 } from "node:buffer";

/** Decode captured input without silently replacing invalid bytes or stripping a BOM. */
export function inputText(bytes: Buffer): string | undefined {
  return isUtf8(bytes) ? bytes.toString("utf8") : undefined;
}

export const invalidInputText = (source: string): string => `cannot read ${source} as UTF-8`;
