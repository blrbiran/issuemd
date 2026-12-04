# 第四十三轮多 agent 稳健性 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 外移重试复用可认领的载荷，compact 审阅过的搬移在无关修改后仍能应用，并用 advisory 暴露归档中可观察的未认领帧。

**Architecture:** 继续由 `compaction.ts` 规划块与指针，`archive-file.ts` 发布按内容识别的帧，`commitWithArchive` 在锁内复核后提交。compact 的 v3 令牌编解码单列在 `src/compact-intent.ts`，应用范围来自令牌，旧令牌仍走现有快照校验。

**Tech Stack:** TypeScript、Node 24、Bun 测试。

**Spec:** `docs/superpowers/specs/2026-12-03-round43-multi-agent-design.md`。第四十二轮 B1 提供结构化 exit 4。

## Global Constraints

- 归档只追加，已发布帧逐字不变。候选仍须通过逐字节守恒与所有写入闸门。
- 不加额外状态文件，不校验编号倒退，不拦截整份外部写回。
- v3 限 `compact`，保留 v1/v2、文件身份校验、应用日期与 exit 4 处理约定。
- 不写真实测试者台账。只在隔离夹具启用故障注入。
- 使用第四十二轮的退出码与 SKILL 字节预算。新码 W288 为 advisory。

## Review Focus

1. 被现有正文或备份正文引用的帧不可作为未认领帧重用。Task 1 验证受引用和 expunged 帧。
2. 切分外移会移动指针行号。Task 2 用中间候选证明 restore 字节保真。
3. 标题包含 `:`、`,`、`=` 和 Unicode 时 v3 可解析。Task 3 验证编解码与畸形载荷。
4. 令牌验证前后 manifest 可被替换。Task 4 复用锁内验证，加入受控冲突用例。
5. 写者发生竞争时 compact 不改变已审阅的搬移范围。Task 4 分别测无关 id 与同一个 id 的追加。

### Task 1: 未认领帧清单与 advisory（#277 / #281）

**Files:** `src/ledger-check.ts`、`src/cli.ts`、`src/round43-unclaimed.test.ts`、`docs/spec.md`、`skills/issuemd/{SKILL.md,references/check-codes.md,references/concurrency.md,references/compaction.md}`。

**Interfaces:** 从归档指针扫描提取 `claimedFrameIdentities(ledger, frames): Set<string>`，键保持 `kind\0key\0sha16`；真附录指针、已解析复核指针及原有保守标记扫描都参与。现有 W279 使用同一清单，但保留它在已关闭正文备份里查找原文的行为。`check --json.archive.unclaimedFrames` 为 `{kind,key,sha16}[]`；其原文匹配只看台账。

- [x] 写 RED，精确验证未认领且载荷仍在台账的帧触发 W288 与 JSON 字段，`--strict` 返回 0。
- [x] 用被台账以及备份正文认领、expunged、已恢复的帧夹具验证边界。对同 id 且载荷相同的开放 `body`，分别测 close 中断、正常 reopen、真 body 指针已认领；只匹配不同 id 时不报。测关闭复核帧的 W288 正例，`criteria` 维持原口径。
- [x] 将新清单接到 `check`，文案可描述恢复与中断两种状态。同步四处 advisory 与外部写回契约。
- [x] 跑 `bun test src/round43-unclaimed.test.ts src/round36-small.test.ts`、typecheck，审 diff 后按路径提交。

### Task 2: 复用块对齐的证据与整节帧（#281）

**Files:** `src/compaction.ts`、`src/cli.ts`、`src/round43-frame-reuse.test.ts`、`skills/issuemd/references/compaction.md`。

**Interfaces:** 在候选生成前应用 `reuseEvidenceRuns(ledger, plans, archive): EvidencePlan[]` 与 `reuseSectionRun(ledger, move, archive): SectionRun[]`。让候选、回读与归档发布都使用同一归档快照；`commitWithArchive` 必须接用或按 SHA 和文件身份验证该快照，不跳过任何 `reliedPointers` 检查。把 `plannedFrames` / `PublishedFrame.appended` 用于回执，保留可识别的 sha。

- [x] 写 RED：模拟发布 39 个块的帧后台账未写成功，新增同 id 一轮，再预演并应用 40 个块。断言原帧未重复写、差异帧只含新增载荷、W288 从有到无、`--from-archive` 内容逐字恢复。
- [x] 新增中间复用三段、两个重叠帧、超集、同 sha16 歧义以及同标题 H2 / 附录 H3 的用例。三段还原后第二次 compact 仍能正常搬；重叠中落选帧、未复用超集分别断言 W279 点名。第一次 section 外移缺指针时以唯一可定位的标题与连续载荷比较，审阅与恢复均能定位到原节。
- [x] 用受控钩子只改变归档而不改变台账：在快照采样/选择后，同字节换 inode 或实际改字节，应用须 exit 4，不新写帧、不改台账。正常无复用路径与基线比对台账和归档字节。
- [x] 块切分按照原 `PlannedRun.from/to` 中的已排序 `RoundBlock` 边界，内部间隔按原 run 保留。切分边界未进入任何帧的行原位保留。对整节仅用从首行连续的 section 帧前缀复用，当分段会改变下一次 `planSectionMove` 的可见边界时保留原路径。普通无复用路径字节不变。
- [x] 用实际 swaps 验证候选中新指针与归档能逐字回填，断言活指针不出现重复元组。用整节连续两段相同载荷测试回退或拒绝。复跑 `round37-compact`、`round37-body-archive-cli` 与现有守恒测试。验证 `show --archived` / `read --archived` 读视图及两个恢复动词的确切字节。
- [x] 单次故障场景与已知限制写入 compaction.md，复核文案后提交。

### Task 3: compact 令牌 v3 编解码（#279）

**Files:** `src/compact-intent.ts`、`src/round43-intent-token.test.ts`。

**Interfaces:** `CompactIntentItem` 含 `kind`、`selector`、`labels`、`sha256`、`pointers`。`encodeCompactIntent(date, {snapshot, items}, bindings): string`，`decodeCompactIntent(token): DecodedCompactIntent | undefined`，`verifyCompactIntent(decoded, bindings): boolean`。`bindings` 含文件身份、规范化选项和 manifest 摘要。比较以选择器下的有序条目为单位，提供 `changed/gone/added` 细节；证据 run 扩展时用 occurrence-aware 标签比较点名新增的块，重复标签按出现次数计数。

- [x] 写 RED：Unicode 标题往返，校验合法日期与当天及前一天窗口，文件身份或 manifest 摘要变化使校验不通过，sha256 或 payload 改动被发现。
- [x] 添加非法 base64url、非数组、未知 kind 和超限载荷的解析用例。JSON schema 严格而复用现有日历校验，完整 SHA-256 比较。
- [x] 验证大小上限与复制粘贴。超过上限时预演继续提供旧版快照令牌并显示原因。
- [x] 跑聚焦测试与 typecheck，审 diff 后提交。

### Task 4: compact 应用路径限定范围并重试（#279）

**Files:** `src/cli.ts`、`src/round43-compact.test.ts`、`src/round37-compact.test.ts`、`src/round39-plan-date.test.ts`、`src/round40-plan-path.test.ts`、`docs/spec.md`、`skills/issuemd/references/compaction.md`。

**Interfaces:** compact 专用分派调用 `decodeCompactIntent`。从原始逻辑计划（切分重用之前）生成意图项与快照，在新字节上限定规划 ID 或 section。`planAllOpenEvidence` 新增可选白名单。`planCloseNoteArchive` 复用其 `ids` 参数。`retry` 给 `reason: "plan-changed"` 与 `changed`。旧令牌沿用 `compactPlanToken`。

- [x] 写 RED：在 canonical 副本预演 #3，修改 #4 再应用，验证新写入与已审阅搬移都在，文本/JSON 可读到 `applied on newer bytes`；预演后新增原范围外的候选，验证该候选仍在正文；修改、删除、增加目标块分别命中结构化变化原因且不写盘。同一个 evidence run 因新增一块而变长时项数不变，也要报新增块 `added`。用故障注入验证崩溃后只追加无关 id 时，原令牌仍能重试。
- [x] 测 `--close-notes`（从 `ID.N` 导出白名单 ID，重排完整历史）、section 改名与重名、移动指针变化、恢复到相同指针/计划后窗口内可重放、次日应用仍用预演日期、过期令牌、另一个文件、manifest 锁内替换以及 v1/v2 对照。用 `round40-criteria-pointer` 的认领夹具测试预演后只改源单元格空格或连接符，断言 `changed` 与两文件不变。混合计划中未搬的节后来新增正文应留在原位。`nextCommand` 仍可原样执行，同步 `round38-compaction-skip` / `round39-next-command` 里硬编码的 v2 预期。
- [x] 应用先校验身份与选项，再按目标限制重规划。保留 `freedIds`、最新归档指针与守恒；锁外对最终 gated candidate 用相同 manifest 子集做 `compactConservation`，锁内只按原始字节和稳定身份复查 ledger、manifest、归档。仅在明确未发布归档的 E130 后放锁重来，最多三次总尝试。用钩子分别制造锁内预发布冲突（无关更新成功/目标更新退出 4）和发布后冲突（不内重试）。
- [x] 跑专门的 600 KB 并发夹具，连续 20 次用计划外 id 作为追加对象：compact 成功至少 18 次，每次 `check` 0 error，逐字核对所有新增内容；记录追加方 exit 4 比例（不劣于基线）和持锁时长的实测上限。故障恢复与性能验证串行进行。
- [x] 同步 `--help` 和 compaction.md，保留 v2 语义说明。跑聚焦套件、typecheck，审 diff 后提交。

### 收尾

- [x] 核对 D3→T1、D1→T2、D2→T3/T4 的每条验收与任务台账后，独立终审覆盖本分支全部改动与约定偏离，并复核所依赖的第四十二轮接口。
- [x] `TZ=UTC npm test`、`npm run typecheck`、`npm run build`。三份真实台账只读取 SHA、诊断、W288 计数与 compaction 输出，前后比对（本机缺归档，因此 W288 计数不可观测；用有归档夹具验证）。
- [x] 更新 handoff 的新轮次、验证记录、测试者复测清单和仍待 owner 事项。以 git 查询说明基线，避免写死 HEAD。
