// Compatibility normalization for deliberate dogfood contract changes. Only the
// named new diagnostics/preview presentation are compared under old spelling.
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

export function legacyDiagnosticText(text: string): string {
  return text
    .replace(/\. Write one criterion per line with issuemd criteria FILE [\da-z]+ --criteria-file -/gu, "")
    .replaceAll("or choose a closed status and pass reviewed criteria with --criteria", "or close with --status S and reviewed --criteria TEXT")
    .replaceAll("(not expunged); leave uncertain gaps advisory or restore deleted rows. For confirmed unused IDs, run 'issuemd sync FILE --skipped --ids LIST --dry-run'; --expunged retires the ids for good",
      "(not expunged); run 'issuemd sync FILE --expunged --dry-run' to record existing gaps; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good");
}

/** Mask only the added fields, after checking their shape, in a legacy read differential. */
export function legacyReadJson(stdout: string): string {
  if (!stdout.trimStart().startsWith("{")) return stdout;
  const report = JSON.parse(stdout);
  if (!(report.diagnostics?.warnings instanceof Array)) return stdout;
  for (const warnings of [report.diagnostics.warnings, report.warnings ?? []]) {
    for (const warning of warnings) {
      if (typeof warning.advisory !== "boolean") throw new Error("missing warning classification");
      delete warning.advisory;
      if (["W261", "W268"].includes(warning.code)) warning.message = legacyDiagnosticText(warning.message);
    }
  }
  delete report.strict;
  return JSON.stringify(report, null, 2) + (stdout.endsWith("\n") ? "\n" : "");
}
