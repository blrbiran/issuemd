// Compatibility normalization for deliberate dogfood contract changes. Only the
// named new diagnostics/preview presentation are compared under old spelling.
import { ledgerArgument, shellQuote } from "../../src/cli-text.js";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Suggested commands now spell the ledger with the caller's own argument
 * (ledgerArgument) where older builds wrote `FILE`, a single-quoted path or
 * the raw path. Map every spelling that follows `issuemd VERB ` back to
 * `FILE`, also inside JSON strings (once or twice escaped). The replay
 * (`next:`, `nextCommand`) keeps its path, spelled the current way. Apply it
 * to both sides.
 */
export function legacyLedgerArgument(text: string, file: string): string {
  const escaped = (form: string) => {
    const once = JSON.stringify(form).slice(1, -1);
    return [form, once, JSON.stringify(once).slice(1, -1)];
  };
  const pattern = (forms: string[]) => [...new Set(forms.flatMap(escaped))].filter((form) => form !== "FILE")
    .sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  const end = "(?![\\w@%+=/-]|\\.\\w)";
  // The `next:` replay and `nextCommand` always named the path: compare them
  // under the current spelling instead of hiding the path.
  const replay = new RegExp(`(next: |nextCommand(?:\\\\)*":(?:\\\\)*")(issuemd [a-z][a-z-]* )(?:${pattern([shellQuote(file)])})${end}`, "gu");
  const command = new RegExp(`(?<!next: |nextCommand(?:\\\\)*":(?:\\\\)*")(issuemd [a-z][a-z-]* )(?:${pattern([shellQuote(file), ledgerArgument(file), file])})${end}`, "gu");
  const current = escaped(ledgerArgument(file));
  return text
    .replace(replay, (_match, lead: string, verb: string) => `${lead}${verb}${lead.startsWith("next: ") ? current[0] : lead.includes("\\\\") ? current[2] : lead.includes("\\") ? current[1] : current[0]}`)
    .replace(command, "$1FILE");
}

export function normalizePreviewReceipt(receipt: string, diff: unknown, noChanges: unknown): string {
  if (!receipt.startsWith("preview: ")) return receipt;
  if (diff === "(no changes)" || noChanges === true) return "preview: no changes";
  const before = receipt.slice("preview: ".length);
  const rules: [RegExp, string][] = [
    [/^(#[\d,a-z #]+) closed as (.+)$/, "$1 close as $2"],
    [/^(#\S+) renamed$/, "rename $1"],
    [/^(#\S+) reopened as (.+)$/, "$1 reopen as $2"],
    [/^(#\S+) split into (.+)$/, "split $1 into $2"],
    [/^(#\S+) narrowed$/, "narrow $1"],
    [/^(#\S+) acceptance criteria updated$/, "update acceptance criteria for $1"],
    [/^(#\S+) body appended, (\d+) bytes$/, "append $2 bytes to $1"],
    [/^(#\S+) body replaced, (\d+) bytes$/, "replace with $2 bytes for $1"],
    [/^(#\S+) archive pruned$/, "prune archive for $1"],
    [/^(#\S+) criteria items record dropped$/, "drop criteria items record for $1"],
    [/^recorded criteria items for (.+)$/, "record criteria items for $1"],
    [/(^sync --blank-lines: )collapsed /, "$1collapse "],
    [/^(#\S+) evidence moved to (.+)$/, "$1 move evidence to $2"],
    [/^(#\S+) kept body moved to (.+)$/, "$1 move kept body to $2"],
    [/^(#\S+) evidence restored from (.+)$/, "$1 restore evidence from $2"],
    [/^(section "[^"]+") restored from (.+)$/, "restore $1 from $2"],
    [/^(#\S+ L\d+) relabeled /, "$1 relabel "],
    [/^(dropped) (\*\*|section )/, "drop $2"],
    [/^(#[^:]+: )criteria moved to (.+)$/, "$1move criteria to $2"],
    [/^(#[^:]+: |compact: |section "[^"]+": )(\d+ (?:close note frame\(s\)|evidence run\(s\)|frame\(s\)|lines)) moved to (.+)$/, "$1move $2 to $3"],
    [/^expunged (.+)destination recorded in issuemd:expunged-to\)$/, "expunge $1record destination in issuemd:expunged-to)"],
    [/^limits cleared$/, "clear limits"],
    [/^limits marker updated$/, "update limits marker"],
    [/^sync --archive-lost: (.+) recorded as lost$/, "sync --archive-lost: record $1 as lost"],
    [/^adopted ledger$/, "adopt ledger"],
  ];
  for (const [pattern, next] of rules) if (pattern.test(before)) return `preview: ${before.replace(pattern, next)}`;
  return receipt;
}

export function legacyKeptBodyAdvice(text: string): string {
  return text
    .replace(/W250: (?:would keep|kept) the body of #(\d+[a-z]?) in 附录/gu,
      "W250: kept the body of #$1 by moving it into 附录; remove with 'issuemd prune FILE ID' when reopen is no longer needed")
    .replace(/(Issue body kept in 附录 by close --keep-body \(closed row L\d+\)); [^\n]*/gu,
      "$1; remove with 'issuemd prune FILE ID' when reopen is no longer needed")
    .replace(/^(Issue body kept in 附录 by close --keep-body \(closed row L\d+\))$/gmu,
      "$1; remove with 'issuemd prune FILE ID' when reopen is no longer needed")
    .replace(/; (?:after applying this close, )?(?:preview moving the kept body: issuemd prune [^\n]+? --to-archive --dry-run|this platform cannot write archive files; keep the body here or use a platform that supports archive writes)/gu,
      "; remove with 'issuemd prune FILE ID' when reopen is no longer needed");
}

const legacyW261Advice = (text: string) => text.replace(/(?:\. Write (?:criteria as a Markdown list such as '- item'|the criteria) in a file, then preview with issuemd criteria .*? --criteria-file PATH --dry-run \(use a Markdown list such as '- item' for multiple criteria\)|\. Preview adding them with issuemd criteria .*? --criteria 'TEXT' --dry-run \(several items: --criteria-file PATH with a Markdown list such as '- item'(?:; FILE is the ledger path)?\))/gu, "");

/**
 * 2026-12-19: a diagnostic message no longer repeats its own line (the
 * renderer prints it). Put the old self-reference back, keyed on the
 * rendered location, so older builds compare equal.
 */
const AT = String.raw`L(\d+)(?::\d+)?(?: #\S+)?(?: W\d{3})?: `;
export function legacyOwnLine(text: string): string {
  return text
    .replace(new RegExp(`(${AT})(?=prose between criteria|bold sentence \\*\\*|standalone bold label|code fence after the criteria list|a later list may contain criteria|complex HTML|\\*\\*关闭时判据\\*\\* differs)`, "gu"),
      (all, _at, line: string) => `${all}L${line}: `)
    .replace(new RegExp(`(${AT}Open issue has no non-empty \\*\\*[^*]+\\*\\*; \`close --criteria-from-body\` will refuse it\\. )(?!Write the criteria|Preview adding them)`, "gu"),
      (_all, prefix: string, line: string) => `${prefix}L${line}: `)
    .replace(new RegExp(`(${AT}Possible additional criteria block is not included in the canonical criteria: )review`, "gu"),
      (_all, prefix: string, line: string) => `${prefix}L${line}: review`)
    .replace(new RegExp(`(${AT}criteria list continues under \\*\\*[^*]+\\*\\* \\()"`, "gu"),
      (_all, prefix: string, line: string) => `${prefix}L${line}: "`)
    .replace(new RegExp(`(${AT}## 附录) is hidden inside`, "gu"),
      (_all, prefix: string, line: string) => `${prefix} at L${line} is hidden inside`)
    .replace(new RegExp(`(${AT}#\\S+ was skipped by new) but is cited here;`, "gu"),
      (_all, prefix: string, line: string) => `${prefix} (cited at L${line});`)
    .replace(new RegExp(`(${AT})(\\d+) line\\(s\\) \\((\\d+) with text\\) through L(\\d+), `, "gu"),
      (_all, prefix: string, line: string, total: string, text: string, end: string) => `${prefix}L${line}–L${end}: ${total} line(s) (${text} with text), `);
}

/** The same, for one JSON diagnostic (its line is a field, not text). */
export function legacyOwnLineMessage(line: number, message: string): string {
  return legacyOwnLine(`L${line}: ${message}`).slice(`L${line}: `.length);
}

/** Round 11 §1: list/show print English prose in a Chinese ledger too (the ledger's own words stay). */
export function legacyDisplayText(text: string): string {
  return text
    .replaceAll("(closed, no body kept)", "(已关闭，无保留正文)")
    .replaceAll("(no body block)", "(无正文块)")
    .replaceAll("close reviews incomplete; run check", "关闭复核记录不完整；请运行 check")
    .replace(/body belongs to #(\S+) \(same row; this id has no body of its own\)/gu, "正文属于 #$1（同一行；本号没有自己的正文块）");
}

export function legacyDiagnosticText(text: string): string {
  return legacyDiagnosticBody(legacyOwnLine(text));
}

function legacyDiagnosticBody(text: string): string {
  return legacyE120(legacyKeptBodyAdvice(legacyW261Advice(text)))
    // Heading model (2026-12-19): W262 names the structural headings it hides.
    .replace(/Unclosed HTML comment hides .*? from rendering, but (?:it is|they are) still structure to issuemd\. Close the comment with a line starting with --> before (?:it|them)/gu,
      "Unclosed HTML comment; following free-form issue tables remain reserved")
    .replace(/L(\d+): \*\*关闭时判据\*\* differs from .*$/gmu,
      (_line, line: string) => `L${line}: **关闭时判据** differs from **验收判据**; closing from the body would use 验收判据 — update 验收判据 (issuemd criteria FILE ID --criteria-file F), preview dropping the old line (issuemd body FILE ID --drop-block 关闭时判据 --dry-run), or close with reviewed --criteria TEXT`)
    .replace(/outside the canonical criteria \(W290\)/gu, "outside 验收判据 (W290)")
    .replace(/\. Write one criterion per line with issuemd criteria FILE [\da-z]+ --criteria-file -/gu, "")
    .replaceAll("or choose a closed status and pass reviewed criteria with --criteria", "or close with --status S and reviewed --criteria TEXT")
    .replace(/"gapScope":"(?:ledger-only|archive-absent|archive-checked|archive-incomplete)",/gu, "")
    .replace(/ids missing from the tables: ([\d,-]+) \(not expunged\); (?:companion not verified; .*?; )?leave uncertain gaps advisory or restore deleted rows\. For confirmed unused IDs only, replace CONFIRMED_IDS with your selection: issuemd sync .*? --skipped --ids CONFIRMED_IDS --dry-run; --expunged retires IDs for good/gu,
      (_message, ranges: string) => {
        const ids: number[] = [];
        let count = 0;
        for (const range of ranges.split(",")) {
          const [start, end = start] = range.split("-").map(Number);
          count += end! - start! + 1;
          for (let id = start!; id <= end! && ids.length < 20; id++) ids.push(id);
        }
        return `ids missing from the tables: ${ids.join(", ")}${count > ids.length ? `, … ${count - ids.length} more` : ""} (not expunged); run 'issuemd sync FILE --expunged --dry-run' to record existing gaps; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good`;
      })
    .replaceAll("(not expunged); leave uncertain gaps advisory or restore deleted rows. For confirmed unused IDs, run 'issuemd sync FILE --skipped --ids LIST --dry-run'; --expunged retires the ids for good",
      "(not expunged); run 'issuemd sync FILE --expunged --dry-run' to record existing gaps; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good");
}

/** Mask only the added fields, after checking their shape, in a legacy read differential. */
/** First run (2026-12-19): E120 names the next step, and an empty file says so (text or JSON). */
function legacyE120(text: string): string {
  return text
    .replace(/(Canonical ledger sections missing: [^;"\n]*); to convert an existing Markdown ledger, preview issuemd adopt .*? --dry-run/gu, "$1")
    .replace(/the file is empty; issuemd new .*? --title \\?"…\\?" lays out a new ledger in it/gu, "Canonical ledger sections missing: 索引, 已关闭, 正文");
}

export function legacyReadJson(stdout: string, oldProjectedOrder = false): string {
  stdout = legacyE120(stdout);
  if (!stdout.trimStart().startsWith("{")) return stdout;
  const report = JSON.parse(stdout);
  if (!(report.diagnostics?.warnings instanceof Array)) return stdout;
  for (const warnings of [report.diagnostics.warnings, report.diagnostics.warnings ?? []]) {
    for (const warning of warnings) {
      if (typeof warning.advisory !== "boolean") throw new Error("missing warning classification");
      delete warning.advisory;
      if (warning.code === "W282" && warning.gapScope !== undefined) {
        if (!["ledger-only", "archive-absent", "archive-checked", "archive-incomplete"].includes(warning.gapScope)) throw new Error("invalid W282 scope");
        delete warning.gapScope;
      }
      if (typeof warning.line === "number") warning.message = legacyOwnLineMessage(warning.line, warning.message);
      if (["W250", "W261", "W268", "W282"].includes(warning.code)) warning.message = legacyDiagnosticBody(warning.message);
      if (oldProjectedOrder && warning.code === "W290") {
        const { candidates } = warning;
        delete warning.candidates;
        warning.candidates = candidates;
      }
    }
  }
  delete report.strict;
  return JSON.stringify(report, null, 2) + (stdout.endsWith("\n") ? "\n" : "");
}
