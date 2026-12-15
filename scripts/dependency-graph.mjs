#!/usr/bin/env node
// Read `issuemd list FILE --all --json --relations` from stdin. Feed DOT to Graphviz.
import { readFileSync } from "node:fs";

const STATES = new Set(["live", "retired", "missing", "ambiguous"]);
const EXACT = /^[1-9]\d{0,15}[a-z]?$/u;
const COLORS = new Map([["P0", "#fca5a5"], ["P1", "#fed7aa"], ["P2", "#bfdbfe"], ["P3", "#e5e7eb"]]);
const clean = (value) => value.replace(/[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}]/gu, " ");
const quoted = (value) => `"${clean(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
const brief = (value) => {
  const limit = 70;
  const parts = [...value];
  return parts.length > limit ? `${parts.slice(0, limit - 1).join("")}…` : value;
};
const requiredText = (object, fields) => object != null && fields.every((name) => typeof object[name] === "string");
const require = (truth, message) => { if (!truth) throw new Error(message); };

function toDot(view) {
  require(view && typeof view.snapshot === "string" && /^[0-9a-f]{16}$/u.test(view.snapshot), "missing a valid ledger snapshot");
  require([view.issues, view.relations, view.relationNodes].every(Array.isArray), "use list --json --relations");
  const nodes = new Map();
  const matchedRows = new Set();
  for (const node of view.relationNodes) {
    require(requiredText(node, ["id", "state"]) && EXACT.test(node.id) && STATES.has(node.state) && typeof node.selected === "boolean", "invalid dependency endpoint");
    require(!nodes.has(node.id), "duplicate dependency endpoint");
    if (node.state === "live") {
      require(requiredText(node, ["summary", "priority", "status"]), "missing live endpoint metadata");
      if (node.selected && typeof node.row === "string") matchedRows.add(node.row);
    }
    nodes.set(node.id, node);
  }
  for (const issue of view.issues) {
    require(requiredText(issue, ["id", "summary", "priority", "status"]), "invalid ledger row");
    if (nodes.has(issue.id) || matchedRows.has(issue.id)) continue;
    // A compressed shared row can be displayed without enumerating all its IDs.
    nodes.set(`row:${issue.id}`, { ...issue, state: "live", selected: true });
  }
  const number = new Map(Array.from(nodes.keys(), (key, index) => [key, `n${index}`]));
  const lines = [`// snapshot: ${view.snapshot}`, "digraph dependencies {", "  rankdir=RL;", "  node [shape=box, style=filled];"];
  for (const [key, node] of nodes) {
    const detail = node.state === "live" ? node.summary : node.state;
    const label = `${node.id} · ${brief(detail)}${node.state === "live" && !node.selected ? " (filtered)" : ""}`;
    const color = node.selected ? COLORS.get(node.priority) ?? "#f3f4f6" : "#ffffff";
    lines.push(`  ${number.get(key)} [label=${quoted(label)}, tooltip=${quoted(detail)}, fillcolor=${quoted(color)}];`);
  }
  for (const edge of view.relations) {
    require(requiredText(edge, ["from", "to", "kind"]) && edge.kind === "depends-on" &&
      EXACT.test(edge.from) && EXACT.test(edge.to) && nodes.has(edge.from) && nodes.has(edge.to), "invalid or unregistered dependency endpoint");
    lines.push(`  ${number.get(edge.from)} -> ${number.get(edge.to)};`);
  }
  lines.push(`  legend [shape=note, label=${quoted(view.relations.length
    ? "Arrow: depends on · Priority: P0 red, P1 orange, P2 blue, P3 gray"
    : "No dependency edges · Priority: P0 red, P1 orange, P2 blue, P3 gray")}];`, "}");
  return lines.join("\n") + "\n";
}

try {
  process.stdout.write(toDot(JSON.parse(readFileSync(0, "utf8"))));
} catch (error) {
  process.stderr.write(`dependency-graph: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
