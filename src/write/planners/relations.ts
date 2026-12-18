import { err } from "../../cli-result.js";
import { inventoryRelations, relationBlock, relationId, relationPreambleEnd, relationView } from "../../issue-relations.js";
import { needsFullToken } from "../text.js";
import type { Planner } from "../types.js";

const verb = "issuemd relate";
export const planRelate: Planner<{ from: string; to: string; remove: boolean }> = (snap, { from, to, remove }) => {
  const { ledger, loaded } = snap.source;
  const current = inventoryRelations(ledger);
  const first = current.problems[0];
  if (first) return err(`${verb}: E135 at L${first.line}: ${first.message}; repair the block first\n`, 3);
  if (!relationId(from) || !relationId(to)) return err(`${verb}: use two exact issue IDs (like 7 and 12a)\n`, 2);
  const existing = current.edges.some((entry) => entry.from === from && entry.to === to);
  const receipt = `#${from} ${remove ? "removed dependency on" : "depends on"} #${to}`;
  const gate = needsFullToken(verb, "dependency edit");
  if (remove !== existing) return { change: { candidate: loaded.lines }, requiresFullToken: gate, gate: { receipt } };
  if (!remove) {
    if (from === to) return err(`${verb}: #${from} cannot depend on itself (self cycle)\n`, 2);
    const { nodes } = relationView(ledger, [from, to]);
    for (const id of [from, to]) {
      const state = nodes.get(id)?.state;
      if (state !== "live") return err(`${verb}: endpoint #${id} is ${state ?? "missing"}; use two registered, unambiguous IDs\n`, state === undefined || state === "missing" ? 1 : 2);
    }
  }
  const edges = remove ? current.edges.filter((entry) => entry.from !== from || entry.to !== to) : [...current.edges, { from, to }];
  const block = relationBlock(edges);
  const lines = loaded.lines.slice();
  if (current.range) {
    lines.splice(current.range.start, current.range.end - current.range.start, ...block);
    if (block.length === 0 && lines[current.range.start] === "" && (current.range.start === 0 || lines[current.range.start - 1] === "")) lines.splice(current.range.start, 1);
  } else {
    lines.splice(relationPreambleEnd(ledger), 0, ...block, "");
  }
  return { change: { candidate: lines }, requiresFullToken: gate, gate: {
    receipt, relationBlock: block, extra: { relation: { from, to, kind: "depends-on", removed: remove } },
  } };
};
