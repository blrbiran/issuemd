import { archiveWritesSupported } from "./archive-file.js";
import { ledgerArgument } from "./cli-text.js";
import type { CliResult } from "./cli-result.js";

/** Internal plain finding used in write receipts, not a JSON diagnostic field. */
export const KEPT_BODY_FACT = Symbol("kept-body-fact");

export function keptBodyReceipt(result: CliResult): CliResult {
  if (!result.meta?.warnings?.length) return result;
  return { ...result, meta: { ...result.meta, warnings: result.meta.warnings.map((warning) => {
    if (!(KEPT_BODY_FACT in warning)) return warning;
    const { [KEPT_BODY_FACT]: message, ...rest } = warning;
    return { ...rest, message: String(message) };
  }) } };
}

/** This is a preview, not a promise about the companion or the final candidate. */
export const keptBodyMovePreview = (file: string, id: string) =>
  `issuemd prune ${ledgerArgument(file)} ${id} --to-archive --dry-run`;

export function keptBodyAdvice(file: string, id: string, context: { needsSplit?: boolean; blocked?: string } = {}): string {
  if (!archiveWritesSupported()) return "this platform cannot write archive files; keep the body here or use a platform that supports archive writes";
  if (context.blocked) return `resolve the companion problem before moving this body: ${context.blocked}`;
  if (file === "-") return "run check on the named ledger file to get a move preview command";
  if (context.needsSplit) return `preview split first: issuemd split ${ledgerArgument(file)} ${id} --dry-run; check again after applying the split`;
  return `preview moving the kept body: ${keptBodyMovePreview(file, id)}`;
}

export function keptBodyNotice(id: string, preview: boolean): string {
  return `W250: ${preview ? "would keep" : "kept"} the body of #${id} in 附录\n`;
}
