#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { corpusSha256, loadCorpus, saveCorpus } from "./golden-corpus.mjs";
import { applyToken } from "./golden-normalize.mjs";
import { replayEnvironment } from "./golden-replay.mjs";

const active = row => row.expected && row.faithful && !row.nondeterministic;
const fileOf = source => source.replace(/:\d+$/u, "");

/** Compare every execution input and observation, not simply equal digests of outputs. */
function sameReplayKey(row) {
  if (row.volatile || row.testHook || row.observedConflict) return undefined;
  const identities = Object.entries(row.identities ?? {});
  if (identities.some(([, value]) => typeof value !== "string" || !/^[a-f0-9]{16}$/.test(value))) return undefined;
  const producerArgv = row.tokenFrom?.producer.argv ?? [];
  const forms = [...row.argv, ...producerArgv, row.cwd ?? ""];
  const hasGate = applyToken(row.argv) !== undefined || applyToken(producerArgv) !== undefined ||
    forms.some(value => /^--if-(?:plan|unchanged)(?:=|$)/u.test(value));
  const used = hasGate || forms.some(value => identities.some(([, identity]) => value.includes(identity)));
  // The replay replaces old identities before inserting generated paths. When
  // none occurs in any executable input, only path and order affect the result.
  return JSON.stringify([row.argv, row.files, row.dirs, row.cwd ?? null, row.templated ?? [],
    replayEnvironment(row.env), used ? identities : identities.map(([path]) => path),
    row.tokenFrom ?? null, row.tokenMode ?? null, row.dateDependent ?? null,
    row.expected, row.expectedWin32, row.observed]);
}

export function curateCorpus(input, retired, workloads) {
  const ordered = [...input.cases].sort((a, b) => a.id.localeCompare(b.id));
  const original = new Map(ordered.map(row => [row.id, row]));
  const cuts = new Map();
  const groups = new Map();
  const excluded = new Set(input.excludedSourceFiles ?? []);
  for (const id of retired) if (!active(original.get(id) ?? {})) throw new Error(`retired case ${id} is missing or not verifiable`);
  const omit = (row, reason, details = {}) => {
    if (retired.has(row.id)) throw new Error(`cannot omit retired case ${row.id}`);
    for (const file of row.sources.map(fileOf)) excluded.add(file);
    cuts.set(row.id, { id: row.id, reason, sources: row.sources, ...details });
  };
  for (const { ids, file, reason } of workloads) {
    if (!reason || !ids.length) throw new Error("an explicit workload cut needs a live test and rationale");
    for (const id of ids) {
      const row = original.get(id);
      if (!row || !row.sources.some(source => fileOf(source) === file) || cuts.has(id)) throw new Error(`unproven workload cut ${id} for ${file}`);
      omit(row, "live-workload", { liveTestFile: file, rationale: reason });
    }
  }
  for (const row of ordered) {
    if (cuts.has(row.id)) continue;
    if (!active(row)) { omit(row, "not-verified"); continue; }
    const key = sameReplayKey(row);
    if (key !== undefined) {
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
  }
  for (const group of groups.values()) {
    const representative = group.find(row => retired.has(row.id)) ?? group[0];
    for (const row of group) if (row !== representative && !retired.has(row.id)) omit(row, "same-replay", { retained: representative.id });
  }
  const cases = ordered.filter(row => !cuts.has(row.id));
  const used = new Set(cases.flatMap(row => Object.values(row.files)));
  const blobs = Object.fromEntries([...used].sort().map(key => [key, input.blobs[key]]));
  return { corpus: { ...input, curated: true, cases, blobs, excludedSourceFiles: [...excluded].sort() }, omissions: [...cuts.values()] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, destination, registry, workloads, report, agreedDigest] = process.argv.slice(2);
  if (!agreedDigest) {
    console.error("usage: golden-curate.mjs INPUT NEW_DIRECTORY RETIREMENTS WORKLOADS NEW_REPORT REVIEWED_INPUT_SHA256");
    process.exit(2);
  }
  const sha = corpusSha256(input);
  if (sha !== agreedDigest) throw new Error("input corpus differs from the reviewed SHA-256");
  const previous = loadCorpus(input);
  const retired = new Set(JSON.parse(readFileSync(registry, "utf8")).flatMap(row => row.cases ?? []));
  const { corpus, omissions } = curateCorpus(previous, retired, JSON.parse(readFileSync(workloads, "utf8")));
  saveCorpus(destination, corpus);
  const summary = { sha, afterward: corpusSha256(destination), before: previous.cases.length, after: corpus.cases.length,
    retired: retired.size, byReason: Object.fromEntries([...new Set(omissions.map(row => row.reason))].map(reason => [reason, omissions.filter(row => row.reason === reason).length])) };
  writeFileSync(report, JSON.stringify({ ...summary, omissions }, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify(summary));
}
