import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-w271-scope-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(content: string): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, content);
  return path;
}
/** The canonical fixture with a top id of 557, so the bare ceiling is 558. */
function highLedger(): string {
  return fixture(`${canonical.replace("## 正文", "| 557 | 已修 | P2 | old issue | works |\n\n## 正文")}\n`);
}
function body(content: string): string {
  const path = join(dir, `body-${++sequence}.txt`);
  writeFileSync(path, content);
  return path;
}
async function openBody(content: string): Promise<{ path: string; ids: string[] }> {
  const path = highLedger();
  expect((await run(["body", path, "2", "--body-file", body(content)])).code).toBe(0);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  const ids = checked.warnings
    .filter((warning: { code: string }) => warning.code === "W271")
    .map((warning: { id: string }) => warning.id);
  return { path, ids };
}

// `Orca 的 #446` names its source without the word 台账, so the whole class of
// natural Chinese cross-ledger references was read as a local dangling id
// (dogfood #153/#154); the same applied when the source was stated in the
// previous sentence or the line above.
test("a possessive ledger name marks the following ids as external", async () => {
  const { ids } = await openBody("**现象**：ccmem 的 #21 已记录该缺陷。\n\n**验收判据**：works\n");
  expect(ids).toEqual([]);
});

test("a source stated in the previous sentence still covers the next line's ids", async () => {
  const below = await openBody("**现象**：Orca 台账的体积分解如下。\n- #558 21,970 B\n- #600 21,732 B\n\n**验收判据**：works\n");
  expect(below.ids).toEqual([]);
});

test("a mixed local/external line resolves each id from the nearest mention", async () => {
  const { ids } = await openBody(
    "**现象**：本台账最大号 557，却因为引用了 Orca 的 #446/#453/#468 而必须跳过这些号。\n\n**验收判据**：works\n",
  );
  expect(ids).toEqual([]);
});

test("explicit self-ledger references still reserve and warn", async () => {
  const self = await openBody("**现象**：见本台账 #558 的处理。\n\n**验收判据**：works\n");
  expect(self.ids).toEqual(["558"]);
  const bare = await openBody("**现象**：见 #558 的处理。\n\n**验收判据**：works\n");
  expect(bare.ids).toEqual(["558"]);
});

test("a paragraph break ends the inherited source", async () => {
  const { ids } = await openBody("**现象**：Orca 台账 #558 的读数。\n\n这里另起一段，见 #21 的做法。\n\n**验收判据**：works\n");
  expect(ids).toEqual(["21"]);
});

test("ordinary prose possessives are not read as ledger names", async () => {
  const { ids } = await openBody("**现象**：已关闭表的 #21 与上一轮的 #22 都已处理。\n\n**验收判据**：works\n");
  expect(ids).toEqual(["21", "22"]);
});

test("a genuine dangling reference inside a paragraph that names another ledger still reports", async () => {
  const { ids } = await openBody(
    "**现象**：Orca 台账的体积分解如下。\n- #558 21,970 B\n\n本台账的约定要求登记 #21。\n\n**验收判据**：works\n",
  );
  expect(ids).toEqual(["21"]);
});

test("a source inside a fence, comment or inline code does not inherit", async () => {
  // These lines are not prose declarations; inheriting from them would
  // silently un-reserve the id (implementation review B1). A heading ends the
  // issue-body range before the reference, so it cannot leak at all.
  const fence = await openBody("**现象**：\n```\nOrca 台账的说明\n```\n见 #21 的做法。\n\n**验收判据**：works\n");
  expect(fence.ids).toEqual(["21"]);
  const comment = await openBody("**现象**：\n<!-- Orca 台账的说明 -->\n见 #21 的做法。\n\n**验收判据**：works\n");
  expect(comment.ids).toEqual(["21"]);
  const inline = await openBody("**现象**：\n`Orca 台账的说明`\n见 #21 的做法。\n\n**验收判据**：works\n");
  expect(inline.ids).toEqual(["21"]);
});

test("common ASCII words and prefixed self-references stay local", async () => {
  const bug = await openBody("**现象**：这个 bug 的 #558 已修。\n\n**验收判据**：works\n");
  expect(bug.ids).toEqual(["558"]);
  const prefixed = await openBody("**现象**：另外本台账要登记 #558。\n\n**验收判据**：works\n");
  expect(prefixed.ids).toEqual(["558"]);
});

test("check, default allocation and --id share one pre-write ceiling", async () => {
  // The same ledger must agree in three places: what check warns about, which
  // id allocation picks, and whether an explicit --id is refused.
  const path = highLedger(); // max 557 → ceiling 558
  expect((await run(["body", path, "2", "--body-file", body("**现象**：见 #558 的做法。\n\n**验收判据**：works\n")])).code).toBe(0);
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.warnings).toContainEqual(expect.objectContaining({ code: "W271", id: "558" }));
  expect((await run(["new", path, "--title", "next"])).stdout.trim()).toBe("559");
  // Round 35 (#171): explicit --id registers the referenced number (with a note).
  const explicit = await run(["new", path, "--title", "explicit", "--id", "558"]);
  expect(explicit.code).toBe(0);
  expect(explicit.stderr).toContain("registers #558");
  // 559 is above the pre-write ceiling, so it is not reserved and stays usable.
  expect((await run(["new", path, "--title", "above", "--id", "560"])).code).toBe(0);
});
