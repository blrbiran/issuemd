import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-ignore: a plain .mjs script without declarations
import { checkRelease } from "../../scripts/release-check.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const draft = "# Changelog\n\n## 1.2.0 — unreleased (draft)\n";
const facts = (version: string, extra: object = {}) => ({ tag: `v${version}`, version, lockVersion: version, changelog: draft, ...extra });

test("a pre-release goes to next and may read an unreleased changelog section", () => {
  expect(checkRelease(facts("1.2.0-rc.1"))).toEqual({ distTag: "next", problems: [] });
});

test("a final release goes to latest and needs its changelog section released", () => {
  expect(checkRelease(facts("1.2.0", { changelog: "## 1.2.0 — 2027-01-05\n" }))).toEqual({ distTag: "latest", problems: [] });
  expect(checkRelease(facts("1.2.0")).problems.join()).toContain("still marks 1.2.0 as unreleased");
});

test("a tag, lockfile or changelog that disagrees is named", () => {
  expect(checkRelease(facts("1.2.0-rc.1", { tag: "v1.2.0" })).problems.join()).toContain("expected 'v1.2.0-rc.1'");
  expect(checkRelease(facts("1.2.0-rc.1", { lockVersion: "1.1.0" })).problems.join()).toContain("package-lock.json");
  expect(checkRelease(facts("1.2.0-rc.1", { changelog: "## 1.2.01\n" })).problems.join()).toContain("no '## 1.2.0' section");
  expect(checkRelease(facts("1.2")).problems.join()).toContain("is not X.Y.Z");
});

test("the repository's own version could be tagged as it stands, or says why not", () => {
  const { version } = JSON.parse(readFileSync(`${root}package.json`, "utf8"));
  const good = spawnSync(process.execPath, ["scripts/release-check.mjs", `v${version}`], { cwd: root, encoding: "utf8" });
  if (version.includes("-")) expect({ status: good.status, out: good.stdout }).toEqual({ status: 0, out: "next\n" });
  const bad = spawnSync(process.execPath, ["scripts/release-check.mjs", "v0.0.0"], { cwd: root, encoding: "utf8" });
  expect(bad.status).toBe(1);
  expect(bad.stdout).toBe("");
});

test("only the publish job can mint a token, and it waits for the npm environment", () => {
  const text = readFileSync(`${root}.github/workflows/release.yml`, "utf8");
  const jobs = text.slice(text.indexOf("\njobs:"));
  expect(jobs.match(/id-token: write/g)).toHaveLength(1);
  const publish = jobs.slice(jobs.indexOf("\n  publish:"));
  expect(publish).toContain("id-token: write");
  // The name is half of the npm registration; without it there is no approval.
  expect(publish).toContain("\n    environment: npm\n");
  expect(publish).toContain("if: github.event_name == 'push' && github.ref_type == 'tag'");
  expect(publish).not.toContain("actions/checkout");
  expect(jobs.match(/npm publish/g)).toHaveLength(1);
  expect(publish).toContain("npm publish ./package-out/*.tgz");
  expect(text).not.toContain("NPM_TOKEN");
});
