#!/usr/bin/env node
/**
 * What a release tag must agree with before anything is packed (round 29).
 *
 *   node scripts/release-check.mjs v0.2.0-rc.1
 *
 * The tag is `v` + package.json's version, package-lock.json carries the same
 * version, and CHANGELOG.md has a section for the release (a pre-release reads
 * its base version's section, which a final release may not leave marked
 * unreleased). Prints the npm dist-tag: `next` for a pre-release, else
 * `latest`. Exit 1 with every problem on stderr.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** @returns {{ distTag: "next" | "latest", problems: string[] }} */
export function checkRelease({ tag, version, lockVersion, changelog }) {
  const problems = [];
  const parts = /^(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?$/u.exec(version);
  if (!parts) problems.push(`package.json version '${version}' is not X.Y.Z or X.Y.Z-pre`);
  if (tag !== `v${version}`) problems.push(`tag '${tag}' does not match package.json version '${version}' (expected 'v${version}')`);
  if (lockVersion !== version) problems.push(`package-lock.json has version '${lockVersion}', package.json '${version}'`);
  const base = parts?.[1] ?? version;
  const heading = changelog.split("\n").find((line) => line === `## ${base}` || line.startsWith(`## ${base} `));
  if (!heading) problems.push(`CHANGELOG.md has no '## ${base}' section`);
  else if (!parts?.[2] && /unreleased|draft/iu.test(heading)) problems.push(`CHANGELOG.md still marks ${base} as unreleased: '${heading}'`);
  return { distTag: parts?.[2] ? "next" : "latest", problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const { distTag, problems } = checkRelease({
    tag: process.argv[2] ?? "",
    version: JSON.parse(read("package.json")).version,
    lockVersion: JSON.parse(read("package-lock.json")).version,
    changelog: read("CHANGELOG.md"),
  });
  for (const problem of problems) console.error(`release-check: ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(distTag);
}
