import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveCloseNoteSpans } from "../../src/archive-claims.js";
import { registeredRemovedIds } from "../../src/ledger-check.js";
import { missingProseReferences } from "../../src/ledger-search.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical, tempDir } from "../kit.js";

// Dogfood #320 (spec 2026-12-19-suffix-part-references-design.md): a prose
// `#Ns` with no row of its own names a part of #N when #N is held and N's
// family has no suffixed ids; it is not an untracked reference.

const root = tempDir("issuemd-suffix-parts-");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const withAppendix = (prose: string, text = canonical) => text.replace("## 附录\n", `## 附录\n\n${prose}\n`);
const withPreamble = (markers: string, text: string) => text.replace("# Demo Issue 台账\n", `# Demo Issue 台账\n\n${markers}\n`);
const w271 = async (path: string) => {
  const result = await run(["check", path, "--json"]);
  return (JSON.parse(result.stdout).diagnostics.warnings as { code: string; id: string; message: string }[]).filter(({ code }) => code === "W271");
};

test("a suffixed reference to a held parent with no suffixed family is a part, not untracked", async () => {
  // 2 and 3 are open rows, 5 a closed row, 12 inside the closed range 7–20.
  // `本台账 #4c` is an explicit self-ledger mention: the same rule applies.
  const path = fresh(withAppendix("子步骤 #2d 与 #2e 属于 #2；另见 #3a、#5e、#12b 与本台账 #4c。"));
  expect(await w271(path)).toEqual([]);
});

test("a bare expunged parent holds its parts", async () => {
  const path = fresh(withPreamble("<!-- issuemd:expunged: 21 -->", withAppendix("见 #21c。")));
  expect(await w271(path)).toEqual([]);
});

test("a family that already has suffixed rows still reports an unfiled sibling, without the reuse wording", async () => {
  const text = canonical.replace("| 6 | 并入 |", "| 5b | 已修 | | 拆出的一半 | 已修 |\n| 6 | 并入 |");
  const found = await w271(fresh(withAppendix("另一半见 #5c。", text)));
  expect(found.map(({ id }) => id)).toEqual(["5c"]);
  expect(found[0]!.message).not.toContain("reserved against reuse");
  expect(found[0]!.message).toContain("new");
});

test("a suffixed reference whose parent is not held is still untracked", async () => {
  // The table max is 20, so the reference ceiling is 21: `#21e` reaches the rule
  // (a bare-parented `#Ne` above the ceiling is never a reservation at all).
  const found = await w271(fresh(withAppendix("见 #21e。")));
  expect(found.map(({ id }) => id)).toEqual(["21e"]);
  expect(found[0]!.message).not.toContain("reserved against reuse");
});

test("bare untracked references keep their wording", async () => {
  const found = await w271(fresh(withAppendix("见 #21。")));
  expect(found.map(({ id }) => id)).toEqual(["21"]);
  expect(found[0]!.message).toContain("reserved against reuse");
});

test("filing a part explicitly still says which reference it registers", async () => {
  const path = fresh(withAppendix("子步骤 #2e 待拆。"));
  const filed = await run(["new", path, "--id", "2e", "--title", "拆出的子步骤"]);
  expect(filed.code).toBe(0);
  expect(filed.stderr).toContain("registers #2e referenced at");
  expect(readFileSync(path, "utf8")).toContain("| 2e | 未决 |");
});

test("filing one part makes the family suffixed, so the other parts warn (rule b is not monotonic)", async () => {
  const path = fresh(withAppendix("子步骤 #2d 与 #2e。"));
  expect(await w271(path)).toEqual([]);
  expect((await run(["new", path, "--id", "2e", "--title", "拆出的子步骤"])).code).toBe(0);
  expect((await w271(path)).map(({ id }) => id)).toEqual(["2d"]);
});

test("an exact expunged id is never untracked, bare or suffixed", async () => {
  const path = fresh(withPreamble("<!-- issuemd:expunged: 5b,21 -->", withAppendix("见 #5b、#21 与 #5c。")));
  expect((await w271(path)).map(({ id }) => id)).toEqual(["5c"]);
});

test("a suffixed row in a moved round's table keeps its bare sibling from being called registered-and-removed", () => {
  const ledger = parseLedger(withPreamble("<!-- issuemd:high-water: 22 -->", withAppendix("见 #22。")));
  const framed = [{ start: 22, end: 22, suffix: "a" }];
  expect(registeredRemovedIds(ledger, missingProseReferences(ledger))).toEqual([22]);
  expect(registeredRemovedIds(ledger, missingProseReferences(ledger, framed), framed)).toEqual([]);
});

test("an id before 的 is not a ledger name, so later references on the line stay local", async () => {
  // Orca's `卡在 #646e 的默认开裁定上` read `e` as a possessor (`Orca 的 #N`) and
  // exempted every later `#N` on the line as another ledger's.
  const found = await w271(fresh(withAppendix("卡在 #2e 的默认，#21 未登记。")));
  expect(found.map(({ id }) => id)).toEqual(["21"]);
  // A real ASCII possessor still names another ledger.
  expect(await w271(fresh(withAppendix("Orca 的 #21 已修。")))).toEqual([]);
  // A hashtag or underscore-led run is not a whole word either, and the word
  // boundary is read from the line, not from the 40-character lookback.
  for (const prose of ["#orca 的 #21 未登记。", "_bar 的 #21 未登记。", `3${"a".repeat(40)} 的 #21 未登记。`]) {
    expect((await w271(fresh(withAppendix(prose)))).map(({ id }) => id)).toEqual(["21"]);
  }
});

test("an archived close note holds its exact owner: 22a's note neither holds 22 nor lets #22b pass as a part", () => {
  const framed = archiveCloseNoteSpans([{ kind: "close-note", key: "22a.1" }, { kind: "close-note", key: "22a.2" }]);
  expect(framed).toEqual([{ start: 22, end: 22, suffix: "a" }]);
  const ledger = parseLedger(withPreamble("<!-- issuemd:high-water: 22 -->", withAppendix("见 #22a 与 #22b。")));
  expect(missingProseReferences(ledger, framed).map(({ id }) => id)).toEqual(["22b"]);
});
