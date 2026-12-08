#!/usr/bin/env node
/**
 * Replay worker for scripts/golden.mjs (round 72): loads BUILD's in-process
 * `run()` once and replays the cases it is sent, one JSON line in, one JSON
 * line out. In-process replay sees what the tests saw: exit code, stdout,
 * stderr and `meta` (which the bin never prints), plus the files left behind.
 * The replay itself is scripts/golden-replay.mjs.
 *
 *   node scripts/golden-worker.mjs BUILD      (stdin: {item, blobs} lines)
 */
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createReplay } from "./golden-replay.mjs";

const build = process.argv[2];
const { run } = await import(pathToFileURL(join(build, "src/cli.js")).href);
const { ledgerIdentityDigest } = await import(pathToFileURL(join(build, "src/body-manifest.js")).href);
// `--version` names the build directory; any two builds differ there.
const replay = createReplay({ run, ledgerIdentityDigest, buildDir: realpathSync(build) });

// One JSON document per "\n" (JSON.stringify escapes every "\n" inside a
// string; readline would also split on "\r" and U+2028, which it does not).
const line = (value) => JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + "\n";
let buffer = "";
for await (const chunk of process.stdin.setEncoding("utf8")) {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const text = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!text) continue;
    const { item, blobs, extraEnv, views } = JSON.parse(text);
    process.stdout.write(line({ id: item.id, result: await replay(item, blobs, extraEnv, views) }));
  }
}
