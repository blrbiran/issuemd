import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

test("only the stage job can mint a token, and nothing publishes directly", () => {
  const text = readFileSync(`${root}.github/workflows/release.yml`, "utf8");
  const jobs = text.slice(text.indexOf("\njobs:"));
  expect(jobs.match(/id-token: write/g)).toHaveLength(1);
  expect(jobs.indexOf("id-token: write")).toBeGreaterThan(jobs.indexOf("\n  stage:"));
  const stage = jobs.slice(jobs.indexOf("\n  stage:"));
  expect(stage).not.toContain("actions/checkout");
  expect(jobs).toContain("npm stage publish");
  expect(jobs).not.toMatch(/npm publish/);
  expect(text).not.toContain("NPM_TOKEN");
});
