import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { __setTestHook } from "./io.js";
import { canonical, tempDir } from "../tests/kit.js";

// #196: `body --body-file` replaced the whole body silently. Dropping a whole
// `**根因**` block was indistinguishable from an intentional trim — no receipt,
// no check warning. The write now names the blocks it removed and added.

const dir = tempDir("issuemd-body-block-receipt-");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const body = (text: string) => { const p = join(dir, `b-${++seq}.md`); writeFileSync(p, text); return p; };

test("the dry-run diff shows the block receipt too", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const saved = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const checks: string[] = [];
  __setTestHook(stage => { if (stage === "check-parsed-ledger") checks.push(stage); });
  try {
    const result = await run(["body", path, "2", "--dry-run", "--body-file", body("**现象**：侧栏固定 240px。\n\n**期望**：可拖拽并记忆。\n\n**验收判据**：重启后保持上次宽度。\n")]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("removed non-empty block(s)");
    expect(readFileSync(path)).toEqual(before);
    expect(checks).toHaveLength(2); // One source check and one candidate check.
  } finally {
    __setTestHook(undefined);
    if (saved === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = saved;
  }
});

