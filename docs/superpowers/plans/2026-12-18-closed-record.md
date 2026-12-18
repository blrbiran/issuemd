# 闭项单指针记录（#385）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 已关闭 issue 在主台账只留闭表一行（判据列内一条记录指针），全部附件进伴档；旧台账一次受审迁移。

**Architecture:** 记录帧是附录指针块的「收拢形」。新增一对互逆变换 `collapseRecord` / `expandRecords`（`src/closed-record.ts`）；读、检查、reopen、expunge 在展开视图上沿用现有逻辑，关单与迁移在旧逻辑候选上收拢。

**Tech Stack:** TypeScript（Node 24 / bun test），现有写执行器 `src/write/executor.ts`。

**Spec:** `docs/superpowers/specs/2026-12-18-closed-record-design.md`

## Global Constraints

- 伴档帧格式 `issuemd:archive:v1` 与已有帧字节、身份不变；v1/v2 导出 digest 不变。
- 记录指针语法：`<!-- issuemd:archived kind=record key=ID sha256=<16 hex> -->`，位于闭表行判据列。
- 记录载荷：成员指针行，顺序 body、criteria、close-note（序号升序）、evidence（出现顺序）；无空行、无说明行。
- 写入只经单一写执行器；规划器只经 `WriteSnapshot` 读；`src/io.ts` 不改。
- 平台不能写伴档时不收拢，涉及记录 id 的写先展开（只改台账）。
- 测试新放 `tests/<domain>/`；TDD 先 RED。

## Review Focus

- 手改闭表行把记录指针挪到可见文字中间或删掉：前者仍解析，后者 W278 非 advisory（Task 2 测试）。
- 伴档缺失时对记录 id 关单加复核或 reopen：拒绝且零写，提示 `--archive-lost`（Task 4 测试）。
- 同一 id 新旧并存（旧写者又写了附录复核）：读合并、再次收拢吸收（Task 3/5 测试）。
- `--verify-commits` 不把记录 sha 当提交（Task 2 测试）。
- CRLF/BOM 台账上收拢与展开逐字节保真（Task 4 测试）。

---

### Task 1: 删除闭项目录实验

**Files:** 删除 `src/closed-issue-catalog.ts`、`src/write/closed-catalog-reopen.ts`、`src/write/policy.ts`、`scripts/closed-catalog-bench.mjs`、`tests/archive/closed-issue-catalog*.test.ts`、`tests/archive/closed-catalog-expunge-export.test.ts`、`tests/closed-issue-catalog.fixture.ts`；修改所有 importer（archive-check-facts、ledger-check、ledger-read、commands/read、archive-body、expunge、expunge-closure、expunge-proof、archive-file、reopen-workflow、write/snapshot、commands/archive、closed-issue-archive-claims）去掉目录分支。

- [ ] 删除模块并让 `npx tsc --noEmit && npx tsc -p tsconfig.test.json` 通过（目录分支整体移除，旧格式路径保持原样）。
- [ ] 全量 `TZ=UTC bun test tests` 与 `npm run golden`：只允许目录专属测试消失；黄金中目录相关用例若存在则记录为退役。
- [ ] Commit `refactor(archive): remove the never-enabled closed-issue catalog`。

### Task 2: 记录帧种类、行内指针解析、检查规则

**Files:** Create `src/closed-record.ts`；Modify `src/archive-file.ts`（FRAME_KINDS 加 `record`，heading）、`src/ledger.ts`（ARCHIVED_POINTER 加 `record`；闭表行 `record?: { sha16: string }`、`criteria` 去指针）、`src/archive-check-facts.ts`（`addLedgerClaims` 加行内记录指针）、`src/ledger-check.ts`（checkHashes 掩指针；W278/W279/W274 规则）、`src/archive-index*.ts` 与 `src/expunge-proof.ts` kind 白名单；Test `tests/archive/closed-record-check.test.ts`。

**Interfaces — Produces:**
- `recordPointerText(id: string, sha16: string): string`
- `serializeRecordPayload(members: RecordMember[]): string[]`；`type RecordMember = { kind: "body" | "criteria" | "close-note" | "evidence"; key: string; sha16: string }`
- `parseRecordPayload(payload: readonly string[], id: string): RecordMember[] | { problem: string }`（非规范形即 problem）
- `ClosedRow.record?: { sha16: string }`
- `withRecordCell(cell: string, pointer: string | undefined): string`（单元格组装：去掉旧记录注释，再按需追加）

- [ ] RED：手工构造记录帧与行内指针的夹具，断言：`check` 0 error；删记录帧 → W278；成员缺帧 → W278；key≠行 id → W278；多编号行带指针 → W278；行无指针但伴档有 `record key=ID` → W278 且 `--strict` 失败；非最新记录帧不报 W279；`--verify-commits` 无 W240；指针在可见文字中间仍解析；`show --json` 的 `criteria` 不含注释。
- [ ] 实现上述接口与检查；记录载荷在流式扫描中收集。
- [ ] GREEN + 受影响定向测试；Commit `feat(archive): parse and check closed-issue record pointers`。

### Task 3: 展开视图与读路径

**Files:** Modify `src/closed-record.ts`（展开）、`src/commands/read.ts`（show/list --with-body/check 入口）、`src/ledger-search.ts`（find 排除 record 载荷）；Test `tests/read/closed-record-read.test.ts`。

**Interfaces — Produces:**
- `expandRecords(lines: readonly string[], ledger: Ledger, ids: Iterable<string> | "all", readFrame: (kind: "record", id: string, sha16: string) => Frame | { problem: string }): { lines: string[]; origin: (line: number) => number; problems: { id: string; line: number; message: string }[] }` —— 删除行内指针、在附录末尾生成成员指针与标准说明行（`closeNotePointerLabel`/`closeNotePointerLine`/`archivedPointerLine`/evidence 标签函数）；`origin` 把生成行映射回闭表行。

- [ ] RED：同一闭项以旧形态与记录形态各建一份台账+伴档，断言 `show`、`show --json`（criteriaItems/closeNotes/archivedEvidence）、`show --archived`、`list --closed --with-body --json` 输出除位置字段外相等；`find` 不命中记录载荷；记录与附录旧复核并存时 closeNotes 合并、同 key 异 sha 报 W278。
- [ ] 实现：读命令与 `check` 对含记录的台账先展开再解析；诊断行号经 `origin` 映射。
- [ ] GREEN；Commit `feat(read): read closed records through the expanded view`。

### Task 4: 关单与复核直接写记录

**Files:** Modify `src/closed-record.ts`（收拢）、`src/close-workflow.ts`、`src/write/planners/close.ts`（单条、批量、`--note` on closed、`planClosedRow` 委托判据 planner）、`src/write/planners/criteria.ts`（已关闭项判据更正；`close --criteria` 开放项默认状态）；Test `tests/close/closed-record-write.test.ts`。

**Interfaces — Produces:**
- `collapseRecord(lines: string[], ledger: Ledger, id: string, date: string): { lines: string[]; frames: FrameInput[] } | { code: number; error: string }` —— 先用 `planCloseNoteArchive(…, [id], 0, date, verb)` 与判据帧序列化把内联内容转帧，再删该 id 指针与说明行、写 `record` 帧、`withRecordCell` 加指针。

- [ ] RED：关单后附录无该 id 任何行、闭表行有指针、伴档有 body/criteria/close-note/record 帧；`reopen` 往返逐字节还原（含 CRLF/BOM）；对已关闭项 `close --note` 两次 → 序号 1、2，台账仍只一行；`criteria ID --criteria-file` 改已关闭项；`close ID --criteria X` 开放项无 `--status` 成功；Windows 策略下关单回退旧形态、对记录 id `close --note` 展开为旧形态；伴档缺失时对记录 id 写入拒绝零写。
- [ ] 实现；reopen/expunge 先 `expandRecords` 选中 id。
- [ ] GREEN；Commit `feat(close): file closed issues as one record pointer`。

### Task 5: 迁移 `compact --closed-records`

**Files:** Modify `src/cli-shared.ts`/`src/cli-help.ts`（选项）、`src/compact-workflow.ts`、`src/write/planners/compact.ts`；Test `tests/compact/closed-records.test.ts`。

- [ ] RED：旧形态台账（body+criteria+3 条复核+判据记录+证据）迁移后附录清空、守恒证明通过、重复执行 `(no changes)`；W273/丢失记录/合并行 id 被跳过并点名；`--ids` 选中不可迁移的 → 整批拒绝零写；`--dry-run` 给计划令牌，`--if-plan` 应用。
- [ ] 实现：一次扫描收集附件，批量收拢，守恒按 spec 逐项比较。
- [ ] GREEN；三份真实台账副本（scratch）`--dry-run` 只读统计；Commit `feat(compact): migrate closed issues to record pointers`。

### Task 6: 文档、黄金迁移、全量门禁

- [ ] `docs/spec.md`、`skills/issuemd/references/*.md`、`SKILL.md` 同步（记录形态、迁移命令、`criteria` 对已关闭项、`close --criteria` 默认状态）。
- [ ] typecheck、全量测试、Windows 策略模拟、增长门禁、黄金双构建审计并安装（只改 expectations/meta）。
- [ ] 独立代码审阅，修复发现并补回归。
