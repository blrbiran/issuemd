import { withArchivePhysicalFacts, validFrameKey, type FrameMeta } from "../archive-file.js";
import { err, ok, type CliResult } from "../cli-result.js";
import { jsonPayload } from "../cli-envelope.js";
import { ledgerFilePath, loadFile, type Values } from "../cli-shared.js";
import { retirementArchiveState, sectionFrameIdentity } from "../section-retirement-claims.js";
import type { parseLedger } from "../ledger.js";
import type { SectionFrameRef } from "../section-retirement-proof.js";

type Ledger = ReturnType<typeof parseLedger>;

export function readRetiredByTitle(file: string, ledger: Ledger, title: string): CliResult | undefined {
  return readRetired(file, ledger, { title });
}

export function cmdReadRetired(rest: string[], v: Values): CliResult {
  const [file, key, sha256] = rest;
  if (!file || file === "-" || !key || !validFrameKey("section", key) || !sha256 || !/^[a-f0-9]{64}$/u.test(sha256) ||
      rest.length !== 3 || v.archived || v.occurrence != null || v["orphan-section"]) {
    return err("issuemd read --retired-section: pass a ledger path, the exact proof key and the full lowercase SHA-256\n", 2);
  }
  const document = loadFile(file);
  if ("code" in document) return document;
  return readRetired(file, document.parsed(), { key, sha256 }, v.json) ?? err("issuemd read --retired-section: no verified active slot matches that proof\n", 1);
}

function readRetired(file: string, ledger: Ledger, wanted: { title: string } | SectionFrameRef, json = false): CliResult | undefined {
  const verb = "issuemd read retired section";
  try {
    const archive = withArchivePhysicalFacts(ledgerFilePath(file), (facts) => {
      const { active, problems } = retirementArchiveState<FrameMeta>(ledger, facts.manifest.frames, facts);
      const matching = active.filter(({ record, layout }) => "title" in wanted ? layout.title === wanted.title :
        sectionFrameIdentity(record.identity) === sectionFrameIdentity(wanted));
      if (matching.length === 0) return problems.length ? err(`${verb}: no verified match; ${problems[0]!.problem} (see check W278)\n`, 3) : undefined;
      if (matching.length > 1) {
        const choices = matching.map(({ record }) => `  L${record.line} --retired-section ${record.identity.key} ${record.identity.sha256}`).join("\n");
        return err(`${verb}: several verified retired sections share this title\n${choices}\n`, 2);
      }
      const { record, children, layout } = matching[0]!;
      const parts = children.map((frame) => facts.loadPayload(frame));
      return json ? ok(jsonPayload({ title: layout.title, line: record.line, ...record.identity, archiveFile: facts.manifest.name, parts }))
        : { code: 0, stdout: parts.map((lines) => lines.join("\n")).join("\n\n") + "\n",
          stderr: `${facts.manifest.name}: retired section at ledger L${record.line}; proof ${record.identity.key} ${record.identity.sha256}\n` };
    });
    return "value" in archive ? archive.value : err(`${verb}: ${archive.problem ?? "companion archive unavailable"}\n`, 3);
  } catch (error) {
    return err(`${verb}: ${(error as Error).message}\n`, 3);
  }
}
