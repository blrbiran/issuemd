# 第四十二轮实现计划：删除闸门、脚本契约与精简可用性

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让删除动词不再静默丢数据，让脚本只靠 `--json` 就能判断成功/失败/怎么重试，让 `check` 的读数与写入、预演同口径，并给台账精简补上可用的出口。

**Architecture:** 全部是对现有模块的定点修改：`src/cli.ts`（动词与派发层）、`src/ledger-read.ts`（读视图）、`src/ledger-check.ts`（诊断）、`src/drop.ts`（删块规划）、`src/expunge.ts`（规划）、`src/compaction.ts`（轮次排序）、`src/ledger.ts`（marker 与共用判定）、`src/stray-appendix.ts`（附录读数）。新增两个小模块：`src/blank-lines.ts`（附录空行归一与 W286 判定）、`src/expunge-to.ts`（去向记录行的编解码）。每个任务一个测试文件 `src/round42-<topic>.test.ts`，夹具写法沿用 `src/round41-preview-verbs.test.ts`（`run` from `./cli.js`、`fixtures/canonical-clean.md`、`mkdtempSync`）。

**Tech Stack:** TypeScript，bun test，node 构建（`scripts/build.mjs`）。

**Spec:** `docs/superpowers/specs/2026-12-03-round42-contracts-and-hygiene-design.md`

## Global Constraints

- 退出码语义不变：0 ok，1 无此项，2 用法/输入，3 结构拒绝，4 过期/并发（唯一可重试）。
- 逐字节写入：除 spec 明确的改写外不动任何其他字节；不改现有 marker / 帧格式，只新增 `issuemd:expunged-to:` 行。
- 新诊断码只有 W286、W287，都是 advisory；加入 `STRICT_EXEMPT_WARNINGS`、SKILL.md 的 advisory 清单、`references/check-codes.md`、`check --help`（`#207` 测试把它们绑定）。
- 每个写动词的预览→应用契约不变：`--dry-run` 给 `next:` / `nextCommand`，应用用 `--if-unchanged S-I` 或 `--if-plan TOKEN`。
- 行为变化同步 `docs/spec.md`（`--help` 文本在 `src/cli.ts` 的 `COMMANDS` / `HELP`）与 `skills/issuemd/references/*.md`；SKILL.md + references 的行长与总预算测试（`round36-small`）必须过。
- 不写 `/Users/biran/code/skills/orca/` 下三份真实台账；需要时只读或拷到临时目录。
- 每个任务：先 RED 再 GREEN；提交前跑 `npm run typecheck`、聚焦测试和待改契约的相关既有测试。每一组或合并前跑一次全量 `TZ=UTC npm test`；正文步骤里的「全量」可在该组验收时统一执行，避免重复重建与并发污染。单独提交，信息结尾 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。
- 单测命令：`bun test src/round42-<topic>.test.ts`。

## Review Focus

1. **legacy kept-body 与缩进代码块**：`--blank-lines` 与删块合并都不能改它们内部的空行（Task 4 用无 end marker 的 kept-body 和 4 空格代码块逐字节断言）。
2. **证据链接的可见性**：围栏/行内代码/注释里的同串不算入口；引用式与 `<a href>` 要拦（Task 1）。
3. **区间行的 note 归属**：`show '7–20'` 必须看到 7、9、20 的 note 且各带 `id`；坏帧时 `closeNotesComplete:false` 必须伴随解释性诊断（Task 3）。
4. **预览令牌跨副本**：`S-I` 应用到同内容另一份台账必须 exit 4；裸 `S` 仍兼容（Task 7）。
5. **`limits --id` 的派发层分叉**：它不能走 `jsonWriteResult`，否则拿到写回执形状（Task 16）。
6. **`--keep-latest` 单章号的方向判定**：同章号内有多个头时不得搬走中间轮（Task 14）。

---

### Task 1: `body --drop-block` 预览闸门与证据入口保护（#283）

**Files:**
- Modify: `src/cli.ts:7256`（`bodyDropBlock`）、`src/drop.ts:465`（`planBlockDrop`）
- Create: `src/visible-links.ts`（可见链接与锚点扫描）
- Test: `src/round42-drop-block.test.ts`

**Interfaces:**
- Consumes: `planBlockDrop(ledger, idText, requested, occurrence?, archive?)` 现有签名。
- Produces:
  - `visibleAnchorLinks(lines: string[], from: number, to: number): { anchor: string; line: number }[]` —— 0 基 `[from, to)` 范围内的可见活动链接指向的片段锚点。
  - `anchorDefinedOutside(lines: string[], anchor: string, except: { from: number; to: number }): boolean`
  - `planBlockDrop` 返回新增拒绝形态 `{ code: 3, error: string }`（沿用 `DropRefusal`）。

- [ ] **Step 1: 写失败的测试**

```ts
// src/round42-drop-block.test.ts
// 裸调用 exit 2；--dry-run 给 nextCommand；照抄应用成功；旧快照 exit 4；
// --move-evidence 后删含链接的块 exit 3；围栏里的同串不拦。
test("bare --drop-block refuses without touching bytes", async () => {
  const path = fixture(); const before = readFileSync(path);
  const r = await run(["body", path, "1", "--drop-block", "根因"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("--drop-block deletes a block; preview with --dry-run");
  expect(readFileSync(path)).toEqual(before);
});
test("preview gives nextCommand and the apply drops only the block", async () => {
  const path = fixture();
  const dry = JSON.parse((await run(["body", path, "1", "--drop-block", "根因", "--dry-run", "--json"])).stdout);
  const applied = await run(["body", path, "1", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain("dropped **根因**");
  expect(readFileSync(path, "utf8")).not.toContain("**根因**");
});
test("stale snapshot refuses", async () => {
  const path = fixture();
  const dry = JSON.parse((await run(["body", path, "1", "--drop-block", "根因", "--dry-run", "--json"])).stdout);
  writeFileSync(path, readFileSync(path, "utf8").replace("**现象**：甲", "**现象**：甲改"));
  expect((await run(["body", path, "1", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged])).code).toBe(4);
});
test("the only link to a moved-evidence anchor blocks the drop", async () => {
  const path = fixture();
  await run(["body", path, "1", "--move-evidence", "现场"]);
  const r = await run(["body", path, "1", "--drop-block", "现场", "--dry-run"]);
  expect(r.code).toBe(3);
  expect(r.stderr).toContain("holds the only link to #issuemd-evidence-1");
  expect(r.stderr).toContain("issuemd body");
});
test("the same string inside a fence is not a link", async () => {
  const path = fixture(buildLedger({ body: "**现场**：x\n\n```\n[移动证据](#issuemd-evidence-1)\n```\n" }));
  expect((await run(["body", path, "1", "--drop-block", "现场", "--dry-run"])).code).toBe(0);
});
test("reference-style and <a href> links count", async () => {
  for (const body of ["**现场**：见 [记录][ev]\n\n[ev]: #issuemd-evidence-1\n", "**现场**：<a href=\"#issuemd-evidence-1\">x</a>\n"]) {
    const path = fixture(buildLedger({ body, anchor: true }));
    expect((await run(["body", path, "1", "--drop-block", "现场", "--dry-run"])).code).toBe(3);
  }
});
```

- [ ] **Step 2: 跑测试确认 RED**

Run: `bun test src/round42-drop-block.test.ts` — 期望第一条失败于 `code === 0`（当前直接写盘）。

- [ ] **Step 3: 实现**

`bodyDropBlock` 开头（在 `openLedger` 之前）加闸门：

```ts
if (!v["dry-run"] && v["if-unchanged"] == null) {
  return err("issuemd body: --drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n", 2);
}
```

`src/visible-links.ts` 用 `fencedLines` / `bodyVisibility` 已有的遮罩，扫内联 `](#A)`、`[x][r]` + `^\[r\]:\s*#A`、`<a ... href="#A">`；锚点定义认 `id="A" | id='A' | id=A | {#A}`（与 `move-evidence.ts` `moveAnchor` 同集合）。`planBlockDrop` 在 `finish` 之前调用二者；命中时返回：

```ts
{ code: 3, error: `**${wanted}** holds the only link to #${anchor}; append a link elsewhere first: issuemd body FILE ${idText} --append --body-file -` }
```

（`FILE` 由 `bodyDropBlock` 把真实路径拼进去，或让 `planBlockDrop` 收 `file` 参数。）

- [ ] **Step 4: 跑测试至 GREEN，并跑既有相关测试**

Run: `bun test src/round42-drop-block.test.ts src/round35-drop.test.ts src/round37-labels.test.ts src/round37-marker-guard.test.ts src/round38-label-miss.test.ts src/round38-stamps.test.ts`
把裸调用类旧用例改为先预览（spec §A1 第 3 条的清单）。

- [ ] **Step 5: 同步文档与提交**

`COMMANDS.body` usage 的 `--drop-block` 分支改为 `(--dry-run | --if-unchanged S)`；`docs/spec.md` 对应段；`references/writing.md` 快速参考。

```bash
git add src/round42-drop-block.test.ts src/visible-links.ts src/drop.ts src/cli.ts docs/spec.md skills/issuemd/references/writing.md src/round35-drop.test.ts src/round37-*.test.ts src/round38-*.test.ts
git commit -m "feat(body): --drop-block requires a preview and keeps the last link to a moved-evidence anchor (#283)"
```

---

### Task 2: `expunge` 拒绝悬空的「并入 #N」（#276）

**Files:**
- Modify: `src/expunge.ts:66`（`planExpunge`）、`src/ledger-check.ts:348`（抽出 W210 判定）
- Test: `src/round42-expunge-merge.test.ts`

**Interfaces:**
- Produces: `mergeTargetOf(row: LedgerRow): IdSpan | undefined`（放 `ledger.ts`，W210 与 expunge 共用；只有 `并入` 行才读取判据里的第一个 `#N`，保留后缀）。`planExpunge` 返回现有拒绝形态 `{ code: 2, error }`。

- [ ] **Step 1: 写失败的测试**

```ts
test("expunging a merge target alone is refused", async () => {
  const path = fixture(mergedLedger());           // | 91 | 并入 | … | 并入 #98 | 与 | 98 | 已修 | … |
  const before = readFileSync(path);
  const r = await run(["expunge", path, "98", "--to", join(dirname(path), "rows.md"), "--dry-run"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("#91 is merged into #98");
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(join(dirname(path), "rows.md"))).toBe(false);
});
test("expunging target and dependent together succeeds", async () => {
  const path = fixture(mergedLedger());
  expect((await applyExpungePreview(path, ["91", "98"])).code).toBe(0);
  expect((await run(["check", path])).stdout).not.toContain("W210");
});
test("expunging only the dependent succeeds", async () => {
  const path = fixture(mergedLedger());
  expect((await applyExpungePreview(path, ["91"])).code).toBe(0);
});
```

- [ ] **Step 2: RED** — `bun test src/round42-expunge-merge.test.ts`

- [ ] **Step 3: 实现**

`mergeTargetOf` 复用当前 W210 解析规则：只读 `并入` 行判据里第一个 `#N`，用 `parseId` 保留后缀，不扩张到其它字段或裸编号。`planExpunge` 在 id 校验后扫描留下的关闭行。若 `mergeTargetOf(row)` 所指编号因为本次删除不再被任一 open 或 closed 行覆盖，拒绝（W210）；沿用 `spanCovers`，不枚举区间。用已现存的悬空关系和 #98a 夹具验证不新增误拒。`applyExpungePreview` 先 `--dry-run --json`，取 `ifUnchanged ?? snapshot`，再走应用。另用裸内容快照直走应用测试悬空关系仍拒绝。

- [ ] **Step 4: GREEN + 全量**

Run: `bun test src/round42-expunge-merge.test.ts src/round40-expunge.test.ts && TZ=UTC npm test`

- [ ] **Step 5: 提交**

```bash
git commit -m "fix(expunge): refuse a move that would leave a 并入 #N row dangling (W210)"
```

---

### Task 3: 区间行的 close note 归属与完整性（#275）

**Files:**
- Modify: `src/ledger-read.ts:940-985`（`viewIssue`）、`src/ledger-read.ts:868`（`IssueView.closeNotes` 元素加 `id`）
- Test: `src/round42-range-notes.test.ts`

**Interfaces:**
- Produces: `IssueView.closeNotes[i].id: string`（新增字段）。
- Consumes: `covers(span, candidate)`（`issue-id.ts`）。

- [ ] **Step 1: 写失败的测试**

```ts
test("a clean range row is complete and has no notes", async () => {
  const json = JSON.parse((await run(["show", canonicalPath(), "7–20", "--json"])).stdout);
  expect(json.closeNotes).toEqual([]);
  expect(json.closeNotesComplete).toBe(true);
  expect((await run(["show", canonicalPath(), "7–20"])).stderr).toBe("");
});
test("notes inside a range row are a union with their owner id", async () => {
  const path = fixture();           // split 7 → close 7 --note → 9 → 20，再合并回 | 7–20 |
  const json = JSON.parse((await run(["show", path, "7–20", "--json"])).stdout);
  expect(json.closeNotes.map((n: any) => [n.id, n.key])).toEqual([["7", "7.1"], ["9", "9.1"], ["20", "20.1"]]);
  expect(json.closeNotesComplete).toBe(true);
  const single = JSON.parse((await run(["show", path, "7", "--json"])).stdout);
  expect(single.closeNotes[0].text).toBe(json.closeNotes[0].text);
});
test("a real bad frame makes it false and says why", async () => {
  const path = fixtureWithBadNoteFrame();
  const json = JSON.parse((await run(["show", path, "7–20", "--json"])).stdout);
  expect(json.closeNotesComplete).toBe(false);
  expect(json.diagnostics.warnings.map((w: any) => w.code)).toContain("W273");
});
```

- [ ] **Step 2: RED**

- [ ] **Step 3: 实现**

区间选择器用 `found.row.ids.some((span) => covers(span, parsedNoteId))`，涵盖 `problem.id`、`unreadable.id` 和 `movedOut`；单号选择器仍仅匹配该号（即使处在区间行内）。`closeNotes` 每项加 `id: note.id`。完整性用区间交集检测重复占用与 unreadable，不枚举范围内每个编号；加入极大区间用例。正文继承行为保持不变，归档指针读取与缺失诊断一起测。

- [ ] **Step 4: GREEN + `round14` 回归**

Run: `bun test src/round42-range-notes.test.ts src/round14.test.ts src/round40-note-*.test.ts`

- [ ] **Step 5: 提交**

---

### Task 4: 附录空行——写入侧不变量、W286 读数、`sync --blank-lines`（#271）

**Files:**
- Create: `src/blank-lines.ts`
- Modify: `src/cli.ts:3731`（`insertNoteFrames`）、`src/cli.ts:~8976/8989`（`sync --criteria-items`）、`src/cli.ts`（`sync` 分派与 `COMMANDS.sync`）、`src/ledger-check.ts`（W286 与 `size.blankRunLines`）
- Test: `src/round42-blank-lines.test.ts`

**Interfaces:**
- Produces:
  - `type BlankRun = { from: number; to: number; lines: number }`（0 基 `[from,to)`）
  - `blankRuns(ledger): BlankRun[]` —— 附录内、全部排除区之外、连续 ≥2 个 `trim() === ""` 行。
  - `collapseAround(lines: string[], at: number): string[]` —— 把 `at` 左右相邻空行 run 各收成 1 个，只收不加。
  - `collapseBlankRuns(ledger, runs): { lines: string[]; removed: number }`
- 排除区：受管帧（各 `*:begin/end`、`*:v1 … :end` 与无 end 的 legacy kept-body 段）、围栏、HTML 注释、raw HTML、缩进代码块（≥4 空格或 tab）。

- [ ] **Step 1: 写失败的测试**

```ts
test("two ids closed in a row leave one blank line between frame groups", async () => {
  const path = fixture();
  await run(["close", path, "2", "--note", "a", "--status", "已修", "--if-unchanged", await preview(["close", path, "2", "--note", "a", "--status", "已修"])]);
  // 简化：直接走 commit 的默认路径（不带预览的 close 允许），见下
  const appendix = readFileSync(path, "utf8").split("## 附录")[1]!;
  expect(appendix).not.toMatch(/\n\n\n/);
});
test("six blank lines get W286 and --blank-lines collapses them", async () => {
  const path = fixture(insertBlanks(canonical, "## 附录", 6));
  expect((await run(["check", path])).stdout).toContain("W286");
  expect((await run(["check", "--strict", path])).code).toBe(0);
  const dry = JSON.parse((await run(["sync", path, "--blank-lines", "--dry-run", "--json"])).stdout);
  expect(dry.diff).toContain("→ 1");
  await run(["sync", path, "--blank-lines", "--if-unchanged", dry.ifUnchanged]);
  expect((await run(["check", path])).stdout).not.toContain("W286");
});
test("legacy kept-body and indented code keep their blank lines", async () => {
  const text = legacyKeptBodyWithBlanks();
  const path = fixture(text);
  const dry = JSON.parse((await run(["sync", path, "--blank-lines", "--dry-run", "--json"])).stdout);
  expect(dry.noChanges ?? dry.diff ?? "").not.toContain("~~~");   // 具体断言：应用后逐字节相同
  if (dry.ifUnchanged) { await run(["sync", path, "--blank-lines", "--if-unchanged", dry.ifUnchanged]); }
  expect(readFileSync(path, "utf8")).toBe(text);
});
```

- [ ] **Step 2: RED**

- [ ] **Step 3: 实现**

`blank-lines.ts` 由 `archiveInventory(ledger).masks` + 帧区间 + `fencedLines` + 缩进规则构造排除 mask。写入侧：`insertNoteFrames` 的顶部插入改为 `insertLines(lines, at, insertBlankAware(lines, at, frames))`（相邻已是空行则不再加）；删除路径（prune / compact --close-notes / expunge / 帧外移）改用 `collapseAround`。W286 文案与 `--json.size.blankRunLines` 按 spec。`sync --blank-lines` 用 `commit`，预演报告逐段 `L<a>–L<b>: <n> → 1`。

- [ ] **Step 4: GREEN + `round35-batch` / `round40-*` 回归**

Run: `bun test src/round42-blank-lines.test.ts src/round35-batch.test.ts && TZ=UTC npm test`

- [ ] **Step 5: 文档与提交**

`COMMANDS.sync` usage 加 `--blank-lines`；`STRICT_EXEMPT_WARNINGS` 加 W286；SKILL 清单、`check-codes.md`、`check --help` 的 advisory set。

---

### Task 5: `size:` 与 W201 同一字节口径（#274）

**Files:**
- Modify: `src/ledger-read.ts:751`、`src/ledger-check.ts:151`
- Create: 在 `src/ledger-read.ts` 导出 `bodyBytesOf(lines: string[], line: number, end: number, finalNewline?: boolean): number`
- Test: `src/round42-body-bytes.test.ts`

**Interfaces:**
- Produces: `bodyBytesOf(lines, line, end)` = `Buffer.byteLength(lines.slice(line, end).join("\n"))`，与 `checkBodySize` 一致（`line` 为 1 基标题行号，切片跳过标题）。`checkBodySize` 改调它。

- [ ] **Step 1: 测试**：构造正文使含标题 20,500 B、不含 20,300 B（限额 20,480）：`size.openBodies.largest` 该条 ≤ 20480 且无 W201；再加 200 B 后两者同时越线且数字相等。
- [ ] **Step 2: RED** — 第一条现在会失败（largest 是 20500）。
- [ ] **Step 3: 实现** — `perBody.bytes = bodyBytesOf(ledger.lines, block.line, block.end)`。
- [ ] **Step 4: GREEN + 全量**（`round36-size*`、`round41-size*` 里的数字若变化，按新口径更新并在 handoff 记「有意行为变化」）。
- [ ] **Step 5: 提交**

---

### Task 6: `expunge` 记录去向、W287（#280）

**Files:**
- Create: `src/expunge-to.ts`
- Modify: `src/cli.ts`（`cmdExpunge`、`show` 的 expunged 分支、`new`/`reopen` 的 expunged 文案）、`src/expunge.ts`（cons 放行）、`src/ledger-check.ts`（W287 + `--json.expunged`）
- Test: `src/round42-expunge-to.test.ts`

**Interfaces:**
- Produces:
  - `type ExpungeRecord = { ids: number[]; path: string }`
  - `encodeExpungeTo(record): string` → `<!-- issuemd:expunged-to: 3,5-7 path="…" -->`（百分号编码 `%`、`"`、`<`、`>`、控制字符）
  - `decodeExpungeTo(line): ExpungeRecord | undefined`
  - `expungeRecords(ledger): ExpungeRecord[]`（扫整个 preamble）
- `setExpungeTo(lines, ledger, record): string[]` — 新增或合并，移除旧记录中移到新目标的 id。

- [ ] **Step 1: 测试**：expunge 后台账含记录行、`show 3` 给出路径；路径含 `>`、空格、中文时仍单行且 `check` 不报 W202；目标改名 → W287 + `--json.expunged[].exists === false`；二次 expunge 文案带路径；旧台账只 marker → 无新 warning、`show` 说 `destination not recorded`；同一 id 换目标 → 旧记录不再含它；`check` 从 stdin 不报 W287。
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
- [ ] **Step 4: GREEN + `round40-expunge` / `round39-expunge-*` 回归**
- [ ] **Step 5: 文档与提交**（W287 进 advisory 四处；`COMMANDS.expunge` usage 提到记录行）

---

### Task 7: 预览令牌绑定文件身份（#213）

**Files:**
- Modify: `src/cli.ts:1817`（`IF_UNCHANGED`、`parseIfUnchanged`、`inputDigest` 调用处、`inputsRefusal`、`withInputSnapshot`、`snapshotNote`）、`src/body-manifest.ts`（导出 `ledgerIdentityDigest`）
- Test: `src/round42-token-identity.test.ts`

**Interfaces:**
- Produces:
  - `ifUnchangedToken(loaded: Loaded, file: string, inputs: string | undefined): string` → `${snapshot}-${identity8}${inputs ? inputs.slice(0, 8) : inputDigest([]).slice(0, 8)}`
  - `parseIfUnchanged` 不变（仍是 16+16 hex）
  - `ledgerIdentityDigest(path: string): string`（8 hex）
- 语义：`I` 前半 = 文件身份，后半 = 输入摘要。校验分别比较。

- [ ] **Step 1: 测试**
```ts
test("a preview token does not apply to a same-content copy", async () => {
  const a = fixture(); const b = join(dirname(a), "b.md"); copyFileSync(a, b);
  const dry = JSON.parse((await run(["status", a, "2", "观察", "--dry-run", "--json"])).stdout);
  expect(dry.ifUnchanged).toMatch(/^[0-9a-f]{16}-[0-9a-f]{16}$/);
  const r = await run(["status", b, "2", "观察", "--if-unchanged", dry.ifUnchanged, "--json"]);
  expect(r.code).toBe(4);
  expect(JSON.parse(r.stdout).reason).toBe("wrong-file");
  expect((await run(["status", a, "2", "观察", "--if-unchanged", dry.ifUnchanged])).code).toBe(0);
});
test("a bare snapshot from a read view still applies (compatibility)", async () => {
  const path = fixture();
  const snap = JSON.parse((await run(["list", path, "--json"])).stdout).snapshot;
  expect((await run(["status", path, "2", "观察", "--if-unchanged", snap])).code).toBe(0);
});
test("a changed input names expected and actual", async () => { /* E132 信封带 inputs.expected/actual */ });
```
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**：预览一律产 `S-I`；`inputsRefusal` 收 `{ file }` 并区分前后半；`wrong-file` 由 Task 8 的 `retry()` 带出（本节先只保证 exit 4 与文案，若 Task 8 未完成则用临时文案）。
- [ ] **Step 4: GREEN + 改 `round39-input-snapshot`、`round39-next-command`、`round40-expunge:67`**
- [ ] **Step 5: 文档与提交**（`concurrency.md`、`--help`、`docs/spec.md:415`）

---

### Task 8: 统一 exit 4 信封（#282 / #251 / #279 判据 4）

**Files:**
- Modify: `src/cli.ts`（新增 `retry()`；替换 20 余处 `err(…, 4)`；`jsonWriteResult` 转发 `reason` / `snapshot` / `changed` / `inputs` / `lock`）
- Test: `src/round42-retry.test.ts`

**Interfaces:**
- Produces:
```ts
type RetryReason = "ledger-changed" | "plan-changed" | "wrong-file" | "inputs-changed" | "lock-held" | "lock-lost" | "input-unstable";
type RetryDetail = { snapshot?: string | null; inputs?: { expected: string; actual: string; read: { flag: string; path: string }[] }; lock?: { path: string; pid?: number; host?: string; ageSeconds?: number }; changed?: { id: string; label: string; why: "changed" | "gone" | "added" }[] };
function retry(message: string, reason: RetryReason, detail?: RetryDetail): CliResult   // 写 meta.retry
```
- `jsonWriteResult` 在 `code === 4` 时输出 `reason`、`snapshot`、按 reason 附 `inputs` / `lock` / `changed`；文本模式追加 `snapshot: S (current; re-run the preview)`（除锁类）。

- [ ] **Step 1: 测试**：每个 reason 一个用例；`snapshot` 等于当时磁盘 SHA 前 16 位；文本行尾；`unlock` 与 `stale` 归 `lock-lost`。
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**：`retry()` 计算当前快照（一次 `readRaw`，失败给 `null`）；逐处替换。
- [ ] **Step 4: GREEN + 全量**
- [ ] **Step 5: 文档与提交**（`concurrency.md` 的 reason 表；`docs/spec.md`）

---

### Task 9: 读命令的 `--json` 失败信封（#272）

**Files:**
- Modify: `src/cli.ts:900-945`（`run` 的派发与 parse 失败分支）、`cmdList` 的单点包装、`show` id-miss
- Test: `src/round42-read-envelope.test.ts`

**Interfaces:**
- Produces: `jsonReadFailure(command: string, result: CliResult): CliResult`（`code≠0 && stdout === ""` 时包 `{ok:false,code,command,error}`）。
- `COMMANDS[cmd].options.includes("json")` 取代 `WRITE_COMMANDS.has(word)`。

- [ ] **Step 1: 测试**：`counts` / `find` / `check` / `show` × {文件缺失、E120、未知选项} 的 stdout 可 `JSON.parse` 且 `code === rc`；`list` 与 `show` id-miss 信封逐字节不变；文本模式不变。
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**
- [ ] **Step 4: GREEN + 全量**
- [ ] **Step 5: 提交**

---

### Task 10: 写回执的 `snapshotBefore` 与 help 语义（#268）

**Files:**
- Modify: `src/cli.ts:430`（`WriteMeta` 加 `snapshotBefore`）、`jsonWriteResult`、`commit`（成功应用时填 `loaded.snapshot`）、`COMMANDS`/`HELP` 的 `--if-unchanged` 文案、`src/cli.ts:~8971/9049`（`--confirm needs --if-unchanged ${loaded.snapshot}` 改用预演令牌）
- Test: `src/round42-snapshot-before.test.ts`

- [ ] **Step 1: 测试**：`body --append` / `close` / `status` / `rename` 的 `--json` 有 `snapshotBefore === sha256(before).slice(0,16)`，`snapshot` 等于写后；`--dry-run` 无 `snapshotBefore`；照 `--help` 用 `S-I` 跨副本 exit 4。
- [ ] **Step 2: RED** — [ ] **Step 3: 实现** — [ ] **Step 4: GREEN** — [ ] **Step 5: 提交**

---

### Task 11: `list --json --ids-only` 与 reading 对照表（#269）

**Files:**
- Modify: `src/cli.ts`（`COMMANDS.list` options 加 `ids-only`；`cmdListRows` 的 json 分支）、`skills/issuemd/references/reading.md`
- Test: `src/round42-list-ids.test.ts`

- [ ] **Step 1: 测试**：`list F --json --ids-only` → `{file, snapshot, ids:[…]}`，与 `issues[].id` 相同；与 `--with-body` 合用 exit 2；reading.md 的示例路径在 canonical 夹具上产出非空。
- [ ] **Step 2: RED** — [ ] **Step 3: 实现** — [ ] **Step 4: GREEN** — [ ] **Step 5: 提交**

---

### Task 12: `adopt` / `unlock` 的 `receipt`（#253 判据 2）

**Files:**
- Modify: `src/cli.ts`（`cmdAdopt`、`cmdUnlock` 的 meta）、`src/round41-preview-verbs.test.ts`（补 7 个动词）
- Test: `src/round42-receipts.test.ts`

- [ ] **Step 1: 测试**：`adopt --dry-run --json`、`unlock --dry-run --json` 的 `receipt` 以 `preview: ` 开头；应用路径以动词名开头；`new` / `rename` / `body --append` / `body --drop-block` / `expunge` 同。
- [ ] **Step 2: RED** — [ ] **Step 3: 实现** — [ ] **Step 4: GREEN** — [ ] **Step 5: 提交**

---

### Task 13: `sync --blank-lines` 的文档与 W286 登记收尾

（若 Task 4 已一并完成，本任务只做 `check-codes.md` / SKILL / `--help` 三处与守护测试。）合并进 Task 4，不单列。

### Task 14: `--keep-latest` 单章号方向（#278）

**Files:**
- Modify: `src/compaction.ts:418`（`stampDirection` 与 `provablyOlder`）
- Test: `src/round42-keep-latest.test.ts`

**Interfaces:**
- 不变：`rankRoundBlocks(blocks, keepLatest, keep)`。

- [ ] **Step 1: 测试**
```ts
test("one stamped round still moves an unstamped older round", async () => {
  const path = fixture(twoRounds({ old: "第六十七轮", new: "第八十一轮" }));
  const r = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(r.stderr).toContain("move 1 blocks");
});
test("a block newer than every stamped round stays", async () => {
  const path = fixture(twoRounds({ old: "第九十九轮", new: "第八十一轮" }));
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"])).stderr).toContain("may be newer");
});
test("a middle round under two heads of one stamp stays", async () => { /* 60、81 同章 + 无章 70 */ });
test("contradicting round and date evidence stays", async () => {});
test("two-or-more stamps behave exactly as before", async () => { /* base 构建逐字 */ });
```
- [ ] **Step 2: RED**
- [ ] **Step 3: 实现**：`provablyOlder` 在 `direction === undefined` 时走新分支：`round` 须 `< Math.min(...stampedRounds)`；`date` 须 `< earliestDate`；两者都有且任一不满足 → false；位置条件不参与。
- [ ] **Step 4: GREEN + `round38-order` 回归 + 三份台账副本只读**
- [ ] **Step 5: 文档与提交**（`docs/spec.md` 的方向规则段、`compaction.md`；一致性回归：`check.compaction.bytes === --all-open` 预演 move 字节）

---

### Task 15: `--all-open --to-archive` 批次汇总与 JSON 文档（#270）

**Files:**
- Modify: `src/cli.ts`（`cmdBody` 的 `--all-open` 分支）、`skills/issuemd/references/compaction.md`
- Test: `src/round42-batch-summary.test.ts`

- [ ] **Step 1: 测试**：`--dry-run` 文本最后一行 `batch: move <B> bytes in <R> runs from #a, #b; kept <K> ids unchanged; skipped <S>`；`--json.batch` 同源；单 id 输出不变；`compaction.md` 的字段清单与 jq 示例路径在夹具上非空。
- [ ] **Step 2: RED** — [ ] **Step 3: 实现** — [ ] **Step 4: GREEN** — [ ] **Step 5: 提交**

---

### Task 16: `limits --id`（#267 判据 1）

**Files:**
- Modify: `src/cli.ts`（`COMMANDS.limits` options 加 `id`；`run` 的派发层把 `limits --id` 当读命令；`cmdLimits` 分叉）、`docs/spec.md`
- Test: `src/round42-limits-id.test.ts`

**Interfaces:**
- Produces: `cmdLimitsForId(file: string, id: string, v: Values): CliResult`，输出 `{file, snapshot, id, bodyBytes, bodyLines, limits:{bodyBytes,bodyLines}, remaining:{bodyBytes,bodyLines}}`。

- [ ] **Step 1: 测试**：数字与 W201 一致；id 不存在 exit 3 且 stdout 是信封；与 `--body-bytes` 合用 exit 2；`--json` 不含 `nextCommand`、`dryRun`。
- [ ] **Step 2: RED** — [ ] **Step 3: 实现** — [ ] **Step 4: GREEN** — [ ] **Step 5: 提交**

---

### Task 17: 越限预算提示与 `wouldExceed`（#267 判据 2）

**Files:**
- Modify: `src/cli.ts`（`body --append` / `--body-file` / `new --body-file` 的越限提示与 meta.extra）、`src/ledger-check.ts`（W201 提示语与出口）
- Test: `src/round42-budget.test.ts`

- [ ] **Step 1: 测试**：超限 append 的 `--dry-run` 文本含 `after … / limit …, over by …` 与可照抄下一步；`--json` 带 `wouldExceed:true`、`after`、`limit`、`over`；无可搬轮次时给 trim 出路；照下一步做后 W201 消失；未超限输出不变。
- [ ] **Step 2: RED** — [ ] **Step 3: 实现** — [ ] **Step 4: GREEN** — [ ] **Step 5: 提交**

---

## 自评记录

- Spec 覆盖：A1→T1、A2→T2、A3→T3、A4→T4、A5→T5、A6→T6、B1→T8、B2→T9、B3→T7、B4→T10、B5→T11、B6→T12、C1→T14、C2→T15、C3→T16+T17。无遗漏。
- 顺序：T7（令牌）先于 T8（信封），因为 T8 的 `wrong-file` 依赖 T7 的前后半校验。
- 已知风险：T4 触及最多写入路径，是全分支终审重点；T7 改动对外令牌形状，凡是钉死裸 `S` 的测试都要一并改。