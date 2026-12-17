import { archiveWritesSupported } from "./archive-file.js";
import { ledgerArgument } from "./cli-text.js";

/** This is a preview, not a promise about the companion or the final candidate. */
export const keptBodyMovePreview = (file: string, id: string) =>
  `issuemd prune ${ledgerArgument(file)} ${id} --to-archive --dry-run`;

export function keptBodyAdvice(file: string, id: string, context: { needsSplit?: boolean; blocked?: string } = {}): string {
  if (!archiveWritesSupported()) return "this platform cannot write archive files; keep the body here or use a platform that supports archive writes";
  if (context.blocked) return `resolve the companion problem before moving this body: ${context.blocked}`;
  if (context.needsSplit) return `preview split first: issuemd split ${ledgerArgument(file)} ${id} --dry-run; check again after applying the split`;
  return `preview moving the kept body: ${keptBodyMovePreview(file, id)}`;
}

export function keptBodyNotice(file: string, id: string, preview: boolean): string {
  return `W250: kept the body of #${id} by moving it into 附录; ${preview ? "after applying this close, " : ""}${keptBodyAdvice(file, id)}\n`;
}
