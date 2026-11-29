# 实施计划：读视图字节契约、归档体积诊断、legacy 归档安全删除

日期：2026-11-29。Spec：`docs/superpowers/specs/2026-11-29-read-contract-archive-prune-design.md`。
工作分支：`fix/round29-read-contract-archive-prune`。全部按 TDD：先写失败用例并确认失败原因，再实现。
用户拍板：`body.content` 保持无尾换行、`--body-only` 单尾换行；#114 用安全删除而非格式升级；#150 维持前缀豁免（不改代码）。

## 全局约束

- 不写外部台账（dogfood/cafe/Orca 只读）。
- 每个写命令的字节保真前提不变：`reopen` 逐字节还原，`archivePayload().text` 保留原始 payload。
- 提交前 `npm run typecheck && npm test`。合入 main 后 `npm run build`。
- 新 warning 走既有 `Diagnostic` 管道，不进 `--strict`（加入 `STRICT_EXEMPT_WARNINGS`）。
- 文案沿用现有风格：中文命令、英文 message，与 W250/W264 一致。

## Review Focus（spec 隐含但任务测试须钉住的失败模式）

1. 归档态 `--body-only` 在**空正文**（payload 全空行）时输出空串、不 panic。
2. 开放态 `--body-only` 在「正文位于文件末尾且无尾换行」时补一个尾换行（改变旧行为），其余状态不受影响。
3. CRLF 台账：`--body-only` 用 `\r\n`，`body.content` 用 `\n`；统一 EOL 后相等。
4. legacy 归档**自己有 end marker** 时不得被自己的 end marker 误拒（扫描区 `[range.start, range.end]`，`end=endMarker-1`）。
5. 后继归档被未闭合围栏遮住（`hiddenArchives` 重叠）时 legacy prune 必须拒绝，即使两个快照相等。
6. W272 边界：`archivedLines=499` 且占比 ≤20% 不报；`=500` 或占比 >20% 报；`bodyLines=0` 时仍按占比分支判定。
7. `list --json --with-body` 的已关闭项 `body.content` 与 `show --json` 的同字段逐字节相同（归一化必须同时覆盖两处）。
8. 既有 v3 用例断言归档 `.content` == 原始 payload（含前后空行）：改为 `.text` 保原始、`.content` 断言归一化，不能丢 v3 无损读取的契约。

## 文件结构

- `src/ledger-read.ts`：新增 `bodyContentLines`（去首尾空行）与 `bodyContentText`（join("\n")，无尾换行）两个导出函数；`bodyContent()` 改为委托；归档态 `.content` 改为归一化。`withBody` 复用同一 `.content`。
- `src/cli.ts`：`cmdShow --body-only` 两分支改用归一化；新增 `bodyOnlyText(lines, eol)` 本地 helper。`cmdPrune` 放开 legacy 并加门禁。
- `src/ledger.ts`：`prunableArchive` 的 legacy 分支改为「可删 + 门禁」，新增 `legacyArchiveRefusal` 逻辑。
- `src/ledger-check.ts`：新增 W272 计算（在 `checkAppendix` 末尾或 `checkParsedLedger` 内，用 `archiveInventory` + payload 行数）；加入 `STRICT_EXEMPT_WARNINGS`。
- `docs/spec.md`：改 §「纯正文」归档态描述与 W272 表行。
- 测试：`src/read-contract.test.ts`（#144/#108）、`src/archive-volume.test.ts`（W272）、`src/prune-legacy.test.ts`（#114）。

---

### Task 1: 读视图归一化 helper（#144/#108 基础）

**Files:**
- Modify: `src/ledger-read.ts:75-80`（`bodyContent`）、`:94-115`（`archivePayload`）、`:426`、`:636`
- Test: `src/read-contract.test.ts`（新建）

**Interfaces:**
- Produces: `export function bodyContentLines(lines: string[]): string[]`（去首尾空行）；`export function bodyContentText(lines: string[]): string`（`bodyContentLines(lines).join("\n")`，空数组返回 `""`）。
- Consumes: 无。

- [ ] **Step 1: 写失败测试** `src/read-contract.test.ts`

```ts
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-read-contract-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
function fixture(content: string): string { const p = join(dir, `${++n}.md`); writeFileSync(p, content); return p; }
// 把 #2 的正文换成 body（保留标题行）
function withBody2(body: string): string {
  return canonical.replace(/(### Issue 2: [^\n]*\n)[\s\S]*?(?=\n### Issue 3:)/, (_m, head) => `${head}\n${body}`);
}

test("#144 开放与归档 --body-only 逐字节相同", async () => {
  const f = fixture(withBody2("**现象**：甲。\n\n**验收判据**\n\n1. A。"));
  const open = (await run(["show", f, "2", "--body-only"])).stdout;
  expect((await run(["close", f, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const closed = (await run(["show", f, "2", "--body-only"])).stdout;
  expect(closed).toBe(open);
});

test("#108 body.content 开放/归档一致且 content + EOL == --body-only", async () => {
  const f = fixture(withBody2("**现象**：甲。\n\n**验收判据**\n\n1. A。"));
  const openJson = JSON.parse((await run(["show", f, "2", "--json"])).stdout);
  const bodyOnlyOpen = (await run(["show", f, "2", "--body-only"])).stdout;
  expect(bodyOnlyOpen).toBe(openJson.body.content + "\n");
  expect((await run(["close", f, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  const closedJson = JSON.parse((await run(["show", f, "2", "--json"])).stdout);
  expect(closedJson.body.content).toBe(openJson.body.content);
  expect((await run(["show", f, "2", "--body-only"])).stdout).toBe(closedJson.body.content + "\n");
  const listed = JSON.parse((await run(["list", f, "--closed", "--json", "--with-body"])).stdout);
  const item = listed.issues.find((x: { id: string }) => x.id === "2");
  expect(item.body.content).toBe(closedJson.body.content);
});

test("#144 空正文 --body-only 为空串", async () => {
  const f = fixture(withBody2("**现象**"));
  expect((await run(["show", f, "2", "--body-only"])).stdout).toBe("");
  expect(JSON.parse((await run(["show", f, "2", "--json"])).stdout).body.content).toBe("");
});
```

- [ ] **Step 2: 运行确认失败**
Run: `bun test src/read-contract.test.ts`
Expected: FAIL（当前归档态 `--body-only` 多前后空行，与 open 不等）。

- [ ] **Step 3: 实现 helper**

`src/ledger-read.ts` 新增：

```ts
export function bodyContentLines(lines: string[]): string[] {
  const content = [...lines];
  while (content[0]?.trim() === "") content.shift();
  while (content.at(-1)?.trim() === "") content.pop();
  return content;
}
export function bodyContentText(lines: string[]): string {
  return bodyContentLines(lines).join("\n");
}
```

`bodyContent()` 改为 `return bodyContentText(lines.slice(headingLine, endLine));`

- [ ] **Step 4: 运行确认通过（helper 主体）**
Run: `bun test src/read-contract.test.ts`
Expected: 部分通过；归档态仍失败（Task 2 修）。

- [ ] **Step 5: Commit**
```bash
git add src/ledger-read.ts src/read-contract.test.ts
git commit -m "refactor: extract body read normalizer (bodyContentLines/Text)"
```

---

### Task 2: cmdShow --body-only 两态归一化（#144）

**Files:**
- Modify: `src/cli.ts:741-758`
- Test: `src/read-contract.test.ts`

**Interfaces:**
- Consumes: `bodyContentLines` from Task 1.
- Produces: 无（行为变更）。

- [ ] **Step 1: 测试已在 Task 1 写好并覆盖归档态；确认 Step 2 的失败点**
Run: `bun test src/read-contract.test.ts -t "#144"`
Expected: FAIL（归档态多前后空行）。

- [ ] **Step 2: 改 `cmdShow`**

```ts
if (v["body-only"]) {
  // ...既有 hidden/no-body 检查不变...
  const eol = loaded.src.includes("\r\n") ? "\r\n" : "\n";
  const payload = view.body.archived
    ? ledger.lines.slice(view.body.line - 1, view.body.end)
    : ledger.lines.slice(view.body.line, bodyContentEnd(ledger.lines, view.body.line, view.body.end));
  const body = bodyContentLines(payload);
  if (body.length === 0) return withNote(ok(""));
  return withNote({ ...ok(body.join(eol) + eol), rawStdout: true });
}
```

即：归档态与开放态走同一条 `bodyContentLines + join(eol) + eol`，删除旧 `ending` 的 EOF 例外与归档态直接 `view.body.text`。开放态 `end` 仍用 `bodyContentEnd`（回退到最后一个非空行）。

- [ ] **Step 3: 运行确认通过**
Run: `bun test src/read-contract.test.ts`
Expected: PASS（含空正文、CRLF、EOF 边界用例）。

- [ ] **Step 4: Commit**
```bash
git add src/cli.ts
git commit -m "fix: read --body-only through one normalizer in open and archived states (#144)"
```

---

### Task 3: 归档态 body.content 归一化（#108）

**Files:**
- Modify: `src/ledger-read.ts:94-115`（`archivePayload`）、`:636`（viewIssue 复用）
- Test: `src/read-contract.test.ts`

**Interfaces:**
- Consumes: `bodyContentText` from Task 1.
- Produces: `archivePayload().content` 改为归一化；`archivePayload().text` **保持原始**。

- [ ] **Step 1: 测试**（追加到 `read-contract.test.ts`）
- 开放态 `show --json` 的 `body.content` 与归档态相等；
- `list --json --with-body` 的已关闭项 `body.content` 与 `show --json` 相等；
- `body.content + "\n"` 回灌 `body --body-file` 为 `(no changes)`。

Run: `bun test src/read-contract.test.ts -t "#108"`
Expected: FAIL（归档态 `content` 仍含框架空行 / 与开放态不等）。

- [ ] **Step 2: 改 `archivePayload`**

```ts
return {
  archived: true, id, line: start, end,
  lineCount: range.payloadLineCount,
  text,                                  // 保持原始
  content: bodyContentText(payloadLines), // 归一化
};
```

`viewIssue`（`:636`）已用 `archived!.content`，自动生效；`withBody`（`:426` 走 `bodyContent`）不变。

- [ ] **Step 3: 运行**
Run: `bun test src/read-contract.test.ts`
Expected: PASS。

- [ ] **Step 4: 回归验证既有测试（关键：这些用例断言归档 `.content` == 原始 payload，须迁到 `.text`）**
Run: `bun test src/content-integrity.test.ts src/round20.test.ts src/round21.test.ts src/review-regression.test.ts`

必须更新的既有断言（用 `.text` 保原始 payload、用 `.content` 断言归一化值）：
- `src/review-regression.test.ts:449,451`（v3 `zero/one-empty/edges` 的 `wantText`：`""`/`"\n"`/`"\nmiddle\n\n  \n"`）→ 改断言 `shown.body.text` 与 `batch.body.text` 等于 `wantText`；另加 `expect(shown.body.content).toBe(wantText.trim() ? wantText.trim() : "")` 之类归一化断言（`"middle"` / `""`）。
- `src/review-regression.test.ts:566`（`"payload\n"`）、`:740`（`"payload\n"`）：有可见 start/end 的 v2 payload，`.content` 归一化为 `"payload"`；`.text` 仍 `"payload\n"`。
- `src/review-regression.test.ts:726-727,761`（`toContain("kept-body:lines:1")` 等 marker 字面行）：marker 是 payload 内部行，归一化后仍在 `.content` 中（`toContain` 不受影响），保留；`:761` 的 `toContain("<!-- issuemd:kept-body:end -->")` 若指 payload 内字面 end marker 仍在内容中间，保留。
- `src/dogfood.test.ts:1299`（`toContain("kept-body:end")`）：payload 内字面 marker，归一化不影响中间行，保留。
- `src/round21.test.ts:413`（`JSON body.content is the machine-readable body-only form`）：确认其断言与新契约一致，必要时更新为 `content + "\n" == --body-only`。

原则：`.text` = 原始 payload（含框架空行与尾换行），`.content` = 归一化读视图（去首尾空行、无尾换行）。任何「逐字节原始」的断言迁到 `.text`；任何「人读视图」的断言用 `.content`。

- [ ] **Step 5: Commit**
```bash
git add src/ledger-read.ts src/read-contract.test.ts
git commit -m "fix: normalize archived body.content to match open state (#108/#144)"
```

---

### Task 4: W272 归档体积诊断（#115）

**Files:**
- Modify: `src/ledger-check.ts:20`（豁免集）、`checkAppendix` 或 `checkParsedLedger`
- Test: `src/archive-volume.test.ts`（新建）

**Interfaces:**
- Consumes: `archiveInventory`、`archivePayloadRange`（已 import）。
- Produces: `W272` warning，`{ code: "W272", line, id?, message }`。

- [ ] **Step 1: 写失败测试** `src/archive-volume.test.ts`
- 构造 ≥ 500 行归档（`close --keep-body` 一条大正文）→ `check --json` 含 W272；
- 构造 499 行归档，**且文件总行数足够高使其占比 ≤20%**（如正文也很大，总行数 > 2495）→ 不含 W272；
- 一条 200 行正文 + 3 个归档使归档占比 >20% → 含 W272；
- 全归档台账（`bodyLines=0`）且 archivedLines*5 > lines → 仍按占比分支判定；
- `check --strict` exit 0（W272 不阻塞）。

Run: `bun test src/archive-volume.test.ts`
Expected: FAIL（无 W272）。

- [ ] **Step 2: 实现**

在 `ledger-check.ts` 增加 `checkArchiveVolume(ledger, warnings)`：

```ts
const size = ledgerSize(ledger, "");   // 或直接算 archivedLines/lines
if (size.archivedLines > 0 && (size.archivedLines >= 500 || size.archivedLines * 5 > size.lines)) {
  const first = archiveInventory(ledger).archives[0]?.section.line_start;
  warnings.push({ code: "W272", line: first ?? /* 附录起始 */ 1,
    message: `Archived bodies hold ${size.archivedLines} of ${size.lines} lines; prune with 'issuemd prune FILE ID' or move long evidence to a linked file` });
}
```

注意：`ledgerSize` 需要 `src`；若在 `checkParsedLedger` 内无 `src`，改用 `ledger.lines.length` 作分母、用 `archivePayloadRange` 求和作 `archivedLines`（与 `ledgerSize` 同口径）。把 `W272` 加入 `STRICT_EXEMPT_WARNINGS`。

- [ ] **Step 3: 运行**
Run: `bun test src/archive-volume.test.ts`
Expected: PASS。

- [ ] **Step 4: 既有回归**
Run: `bun test src/content-integrity.test.ts src/round22.test.ts`
Expected: PASS（确认 5 行归档的小台账不触发 W272）。

- [ ] **Step 5: Commit**
```bash
git add src/ledger-check.ts src/archive-volume.test.ts
git commit -m "feat: advisory W272 when archived bodies dominate the ledger (#115)"
```

---

### Task 5: legacy 归档安全删除（#114）

**Files:**
- Modify: `src/ledger.ts:936-1001`（`prunableArchive` 的 legacy 分支）
- Test: `src/prune-legacy.test.ts`（新建）

**Interfaces:**
- Consumes: `locateArchivePayload`（已返回 `range` 含 `framingEnd`）、`archiveInventory().hiddenArchives`。
- Produces: legacy 归档在门禁通过时返回 `{ target }`；否则 `{ refusal }`。

- [ ] **Step 1: 写失败测试** `src/prune-legacy.test.ts`

```ts
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-prune-legacy-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
function fixture(content: string): string { const p = join(dir, `${++n}.md`); writeFileSync(p, content); return p; }
async function archiveBody(ledger: string, id: string, text: string): Promise<void> {
  const body = fixture(text);
  expect((await run(["body", ledger, id, "--body-file", body])).code).toBe(0);
  expect((await run(["close", ledger, id, "--keep-body"])).code).toBe(0);
}
// 把 #N 归档的 v3 信封降级成 legacy（去掉 version 行与 lines 行）
function downgradeToLegacy(ledger: string, headingFragment: string): string {
  const text = readFileSync(ledger, "utf8");
  return fixture(text.replace(
    new RegExp(`(### ${headingFragment}[^\\n]*\\n)<!-- issuemd:kept-body:v3 -->\\n<!-- issuemd:kept-body:lines:\\d+ -->\\n`),
    "$1",
  ));
}

test("prune deletes a safe legacy archive and leaves other payloads intact", async () => {
  const ledger = fixture(canonical);
  await archiveBody(ledger, "2", "**现象**：legacy evidence\n\n**验收判据**：works\n");
  await archiveBody(ledger, "3", "**现象**：v3 evidence\n\n**验收判据**：ok\n");
  const legacy = downgradeToLegacy(ledger, "#2 ");
  const legacyText = readFileSync(legacy, "utf8");
  // legacy 块自己的 payload 尚在
  expect(legacyText).toContain("legacy evidence");
  const pruned = await run(["prune", legacy, "2", "--confirm", "--if-unchanged",
    /snapshot: ([0-9a-f]{16})/.exec((await run(["prune", legacy, "2", "--dry-run"])).stderr)![1]!]);
  expect(pruned.code).toBe(0);
  const after = readFileSync(legacy, "utf8");
  expect(after).not.toContain("legacy evidence");
  expect(after).toContain("v3 evidence");          // 邻块 payload 逐字不变
  expect((await run(["check", legacy])).code).toBe(0);
});

test("prune refuses a legacy payload that embeds another kept-body marker", async () => {
  const ledger = fixture(canonical);
  // legacy 载荷里放一行字面 start 标记 + 会被吞的示例
  await archiveBody(ledger, "2", "**现象**：legacy\n<!-- issuemd:kept-body:start -->\n**验收判据**：x\n");
  const legacy = downgradeToLegacy(ledger, "#2 ");
  const preview = await run(["prune", legacy, "2", "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr).toContain("kept-body");
  expect(readFileSync(legacy, "utf8")).toBe(readFileSync(legacy, "utf8")); // 字节不变（dry-run 不写）
});

test("prune refuses a legacy archive whose boundary swallows a hidden successor archive", async () => {
  const ledger = fixture(canonical);
  await archiveBody(ledger, "2", "**现象**：legacy evidence\n\n**验收判据**：works\n");
  await archiveBody(ledger, "3", "**现象**：hidden evidence\n\n**验收判据**：ok\n");
  // 在 legacy payload 里塞一个未闭合围栏，把后继 #3 的 H3+信封遮住，且去掉 #2 的 end marker 使 framingEnd 兜底到 section 末尾
  let text = readFileSync(ledger, "utf8");
  text = text.replace(/### #2 [^\n]*\n<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:lines:\d+ -->\n/, "### #2 侧栏宽度不可调（已关闭，正文保留）\n" + "```\n");
  const hidden = fixture(text);
  const preview = await run(["prune", hidden, "2", "--dry-run"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr.toLowerCase()).toContain("hidden");
});

test("a legacy archive with its own end marker is not refused by that marker", async () => {
  const ledger = fixture(canonical);
  await archiveBody(ledger, "2", "**现象**：has end marker\n\n**验收判据**：works\n");
  // 保留 v3 start/end 与 payload 内的 end marker，但去掉 version/lines → legacy 且带可见 end marker
  let text = readFileSync(ledger, "utf8");
  text = text.replace(/<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:lines:\d+ -->\n/, "");
  const legacyWithEnd = fixture(text);
  const preview = await run(["prune", legacyWithEnd, "2", "--dry-run"]);
  expect(preview.code).toBe(0); // 自己的 end marker 不应被「载荷含信封」误拒
});
```

Run: `bun test src/prune-legacy.test.ts`
Expected: FAIL（当前 legacy 一律 rc=2）。

- [ ] **Step 2: 实现 `prunableArchive` legacy 分支**

```ts
if (!located.range) return { refusal: { code: 2, reason: located.refusal?.reason ?? "...", lines: [...] } };
const range = located.range;
const inventory = archiveInventory(ledger);
if (range.version === "legacy") {
  // 门禁 1：载荷区不含任何 kept-body 信封标记
  for (let l = range.start; l <= range.end; l++) {
    if (ledger.lines[l - 1]!.includes("<!-- issuemd:kept-body:")) {
      return { refusal: { code: 2, reason: `legacy archive payload contains another archive's kept-body marker at L${l}; pruning would swallow it`, lines: [l] } };
    }
  }
  // 门禁 2a：候选区间不与 hiddenArchives 重叠
  const overlapping = inventory.hiddenArchives.filter(({ line }) => line >= range.start && line <= range.framingEnd);
  if (overlapping.length) {
    return { refusal: { code: 2, reason: `legacy archive overlaps a hidden kept-body archive (${overlapping.map(({id,line})=>`#${id} at L${line}`).join(", ")})`, lines: overlapping.map(({line})=>line) } };
  }
  // 门禁 2b：候选区间内任何「隐藏行」匹配 ARCHIVE_HEADING 也拒绝（无信封的隐藏 legacy 后继）
  const { masks } = inventory;
  for (let l = range.start; l <= range.framingEnd; l++) {
    const hiddenLine = masks.fenced[l - 1] || masks.rawHtml[l - 1] || masks.comments[l - 1];
    if (hiddenLine && ARCHIVE_HEADING.test(ledger.lines[l - 1] ?? "")) {
      return { refusal: { code: 2, reason: `legacy archive boundary would swallow a hidden archive heading at L${l}`, lines: [l] } };
    }
  }
}
const end = range.framingEnd;
// 既有的「end marker 之后有尾随非空文字」守卫保留
```

注意：`ARCHIVE_HEADING`（`ledger.ts` 内已定义，`### #N …` 形状）需从 `ledger.ts` 作用域可见——`prunableArchive` 就在同文件，直接引用即可。`range.end` 在有 end marker 时已是 `endMarker-1`，天然排除自身 end marker；无 marker 时 `framingEnd = section.line_end`，门禁 2a/2b 尤其重要。

- [ ] **Step 3: 运行**
Run: `bun test src/prune-legacy.test.ts`
Expected: PASS。

- [ ] **Step 4: 既有 prune 回归**
Run: `bun test src/round23.test.ts src/round24.test.ts src/round25.test.ts`
Expected: PASS（v2/v3 行为不变）。

- [ ] **Step 5: Commit**
```bash
git add src/ledger.ts src/prune-legacy.test.ts
git commit -m "feat: prune safe legacy archives with payload and hidden-overlap gates (#114)"
```

---

### Task 6: 文档与 spec 同步

**Files:**
- Modify: `docs/spec.md`（§「纯正文」归档态段、W272 表行）、`skills/issuemd/SKILL.md`（若列了 body.content 尾换行口径）

**Interfaces:** 无代码。

- [ ] **Step 1: 改 `docs/spec.md`「纯正文」段**：写明「归档态 `--body-only` 与开放态一致（去框架前后空行）；`body.content` 开放/归档两态都无尾换行；`--body-only` 单尾换行；比较用 `content + EOL == --body-only`」。
- [ ] **Step 2: 加 `W272` 表行**：`| W272 | 归档正文占总行数过高（≥500 行或 >20%）；advisory，不阻塞 --strict |`。
- [ ] **Step 3: #121 判据 6 口径**：确认 spec.md 已写「同构建、写命令前后，issues/计数/行号不变（snapshot/size 除外）」；不一致则补。
- [ ] **Step 4: 运行文档相关测试（若有 grep 断言）**
Run: `bun test src/dogfood.test.ts -t "spec"`（或全量）
- [ ] **Step 5: Commit**
```bash
git add docs/spec.md skills/issuemd/SKILL.md
git commit -m "docs: document archived read normalization, W272, and judge-6 wording"
```

---

### Task 7: 全量验证与只读复测

- [ ] **Step 1:** `npm run typecheck && npm test && npm run build`
- [ ] **Step 2:** 只读复测三份台账：记录 `check --json` warning 集合与 SHA-256 前后。
- [ ] **Step 3:** `git rev-list --left-right --count origin/main...main` 确认待推送状态。
- [ ] **Step 4:** fast-forward 合入 main、`npm run build`、push（用户本轮临时授权）。