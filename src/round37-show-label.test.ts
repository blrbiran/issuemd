import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 #192: `show --label MISSING --json` emits the JSON error envelope
// with the candidate labels, and a near miss suggests the label like
// `body --before` does.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-label-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};

test("--json label miss: envelope on stdout with candidates", async () => {
  const path = fresh();
  const result = await run(["show", path, "2", "--label", "不存在", "--json"]);
  expect(result.code).toBe(1);
  const body = JSON.parse(result.stdout);
  expect(body).toMatchObject({ ok: false, code: 1, command: "show", id: "2", label: "不存在" });
  expect(body.candidates).toEqual(["现象", "根因", "期望", "验收判据"]);
  expect(body.error).toContain("no label");
  expect(result.stderr).toContain("no label");
});

test("--json empty label: envelope on stdout", async () => {
  const path = fresh(canonical.replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**："));
  const result = await run(["show", path, "2", "--label", "现象", "--json"]);
  expect(result.code).toBe(1);
  const body = JSON.parse(result.stdout);
  expect(body).toMatchObject({ ok: false, code: 1, command: "show", id: "2", label: "现象" });
  expect(body.error).toContain("empty");
});

test("a label-prefix miss suggests the label (text and JSON)", async () => {
  const path = fresh();
  const text = await run(["show", path, "2", "--label", "验收"]);
  expect(text.code).toBe(1);
  expect(text.stderr).toContain("did you mean **验收判据**?");
  const json = JSON.parse((await run(["show", path, "2", "--label", "验收", "--json"])).stdout);
  expect(json.error).toContain("did you mean **验收判据**?");
  expect(json.suggestion).toBe("验收判据");
});
