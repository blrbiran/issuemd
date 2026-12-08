import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

const dir = tempDir("issuemd-preamble-");
let seq = 0;
async function issueWithBody(text: string): Promise<string> {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, canonical);
  const body = join(dir, `${seq}-body.md`);
  writeFileSync(body, text);
  expect((await run(["new", path, "--title", `preamble ${seq}`, "--body-file", body])).code).toBe(0);
  return path;
}

test("a kept-body archive still exposes its preamble after close", async () => {
  const path = await issueWithBody("archived preface\n\n**验收判据**：y\n");
  expect((await run(["close", path, "21", "--status", "已修", "--keep-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preamble).toBe("archived preface");
});