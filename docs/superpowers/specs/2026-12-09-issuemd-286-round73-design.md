# 第七十三轮设计：语料 v2（会话重放）、自动变异退役、统一写执行器（纯规划 + 唯一执行器）

> owner 2026-12-09 裁定：目标是「整体最优、技术债最小、尽量不要人干预」，不是最省事；按 P1 → P2 → S73 → 收尾的顺序，本轮尽量做完；Windows CI 暂不修（Windows 模拟门禁照跑）；本轮末授权 merge 到 main 并 push origin main。代码减半、性能 100× 是方向不是硬限制。

## 1. 意图

#286 的终局是「一个事实只算一次；读写共享一个快照；每个写动词只是一个纯规划函数」（第七十二轮设计 §3）。本轮把**写路径**收敛到这个终局，并先把它的 oracle（黄金语料）补到能覆盖「带令牌的应用」与「多步场景」，让收敛、测试退役都能**无人值守**地以逐字差分判定。

## 2. 起点实测（2026-12-09，HEAD = 第七十二轮末）

- 基线：typecheck 通过；`TZ=UTC npm test` 2,317/0；`golden verify` 6,355/0；win32 模拟 1,882 通过 / 435 跳过 / 0 失败。
- **语料按行号映射已腐化**：语料 `sites`（`file:line`）6,700+ 个里 2,565 个已不指向 `run(` 行——第七十二轮 `--apply` 删除测试后行号整体平移。`golden-retire --list` 报 960 条「call site not in corpus」，主要是这一假阴性。
- **令牌应用未被覆盖**：`--if-plan` 令牌把台账身份（dev/ino 摘要）哈希进去，重放无法重绑（`staleToken`），于是语料里所有 `--if-plan` 应用只录到「计划已变」拒绝（不保真）。写路径重构最需要的 oracle 恰好缺这一块。
- 其余退役阻因（用例可多因）：日期相关 371、`new URL(` 非 fixtures 360、无语料 354、`.idx` 丢弃 244、不可重绑令牌 187、重放与所见不同 180、引用内部模块约 900（单元测试，不在语料职责内）。
- 写路径现状（只读调研）：`commit`/`commitFrom`/`commitWithBaseline`/`commitEditPlan`/`commitWithArchive` 五个入口 + expunge（maintenance.ts:566–631）与 adopt（adopt.ts:120–161）各自复刻的提交引擎；`--if-plan` 计算/比对 5 份；「需 `--dry-run` 再 `--if-unchanged`」守卫 12 份；手写「(no changes)」约 17 处；归档信封拼装约 8 份；`commit` 与 `commitWithArchive` 之间约 40 行重复。`cli.ts` 已统一回执/`nextCommand`/JSON 信封（`withInputSnapshot`、`withNextCommand`、`jsonWriteResult`）。

## 3. 方案（owner 已选）

| 决策 | 选项 | 取舍 | 选择 |
|---|---|---|---|
| 语料覆盖令牌与多步 | A 同测试会话重放：令牌由同沙箱重放的「生产者」调用产生再代入 | 运行时零改动；顺带修行号腐化 | **A** |
| | B 测试钩子伪造身份让令牌重放相同 | 生产代码多一个伪造身份口子；不解决行号 | 否 |
| 写执行器 | A 声明式计划 + 唯一执行器，规划可自行读文件 | 本轮易落地，但规划仍有 IO，日后去 IO 要再迁一遍 | 否 |
| | B 只合并提交函数 | 只去一半重复，扩展仍每动词接线 | 否 |
| | **C 纯规划**：`plan(snapshot, input) → WritePlan \| Refusal`，读取只经快照能力，执行器拥有全部 IO/锁/令牌/重规划/提交/回执 | 改动最大；但每动词只迁一次、重试与令牌真正通用、读写共享快照、归档读取自然收敛 | **C** |
| 退役证据 | 手写 7 个变异抽检 | 证明力取决于挑选者 | 否 |
| | **自动分层变异**：按模块自动生成，每批退役必跑 | 无人值守 | **是** |

## 4. P1 语料 v2

### 4.1 采集与运行时解耦（M1、M3）
- `src/golden-harvest.ts` 移出 `src/`（→ `tests/golden/harvest.ts`）；运行时 `run()` 只保留：`const hook = (globalThis as any)[Symbol.for("issuemd.harvest")]; if (!hook) return runCommand(...)`。不读环境变量、不动态 import。
- bun 预加载（`bunfig.toml` 的 `[test] preload`，或 `golden.mjs harvest` 传 `--preload`）在 `ISSUEMD_GOLDEN_HARVEST` 设置时安装钩子。只在 harvest 时预加载，普通测试零开销。
- 打包与 `npm pack` 内容里不再有 harvest 代码（门禁：`tests/runtime-dependencies.test.ts` 或新用例断言 bundle 与 `dist/src` 不含 `golden-harvest`）。
- 构建配置（`tsconfig.json` 的 include）随之调整；`ledgerIdentityDigest` 等仍从 `src` 引用。

### 4.2 按测试身份映射（修行号腐化）
- 每个用例记录 `test: { file, name, chain, occurrence }`（`occurrence` = 同文件同全名的第几个）与 `call: N`（该测试本次执行中第几次 `run`）。`sources`/`sites` 的行号保留作诊断，但**退役与 `--source` 选择只按测试身份**。
- `golden.mjs` 增 `--test "file::full name"` 选择；`--source FILE:LINE` 仍可用（现场解析为测试身份）。
- 现有语料迁移：用当前测试文件的 `testRanges` 重新 harvest（`--fresh`），而不是平移旧行号。

### 4.3 目录级采集与路径模板（M2、不保真）
- 采集被点名路径所在目录的**全部常规非隐藏文件**（递归一层子目录；单文件 ≤ 2 MiB、单用例 ≤ 8 MiB，超限 skip 并记原因），而不是只采点名文件 + 归档。manifest 引用的条目文件因此被采到。隐藏文件（锁）仍 skip（未点名时）。
- UTF-8 文件内容、argv 中出现的用例目录绝对路径（含 realpath 形式）在采集时模板化为 `$CASE/dN`，重放时还原为沙箱路径。重放不再按 token 改写相对路径（相对 argv 原样传，cwd 设为对应 `$CASE/dN`：采集记录 cwd 是否在某个用例目录内；不在则记 skip `cwd-outside`）。
- 二进制/非 UTF-8 文件原样。

### 4.4 会话重放（令牌）
- 采集时，同一测试执行内的调用按序编号；若一次调用的 argv 含 `--if-plan T` 或 `--if-unchanged T`，向前查找本测试内 stdout/stderr/meta 中出现过 T 的最近一次调用（**生产者**），记录 `tokenFrom: { case: <producer id>, flag, token }`。
- 重放该用例时：在本用例沙箱里先按生产者的 argv 跑一次（不比较输出），从其输出中按相同位置（同一 flag 的值，或输出中与原 T 同模式的令牌）取得新令牌 T'，把本用例 argv 中的 T 换成 T' 再跑。生产者若改动了沙箱中任一已采集文件的字节或新增文件（例如 adopt 的 `--report`），在比较前恢复采集字节（同路径写回）；若无法唯一取得 T'，本用例标 `tokenUnbound`（不可退役）。
- 生产者在用例沙箱中重放 ≡「测试在同一状态下预演再应用」；测试刻意在预演后改文件的场景，生产者在新状态下得到的是新令牌，重放结果将不同于测试所见 → 不保真 → 不退役（安全方向）。
- 现有 `--if-unchanged` 身份段改写保留为无生产者时的兜底。

### 4.5 放开的退役规则
- **日期相关**：用例 env 固定了 `ISSUEMD_TEST_DATE`（测试自己钉了日期）且保真 → 可退役；每个写入日期的动词（argv[0]）至少保留一条日期相关测试不退役（按文件名+测试名排序取第一条，保证确定）。
- **`.idx` 丢弃**：保真且测试源码不含 `.idx`/`archive-index`/`ISSUEMD_ARCHIVE_INDEX` 字样 → 可退役（保真已证明测试所见与无索引重放相同）。
- **令牌**：`tokenFrom` 成功重绑且保真 → 可退役（替代 `staleToken` 一刀切）。
- 其他规则（静态可观察性、FORBIDDEN、kit 白名单、无 skip 调用、非循环生成）不变。

### 4.6 产出与门禁
- `golden.mjs` 版本号 → 2；`verify` 兼容只读旧字段不需要（全量 `--fresh` 重新 harvest + record）。
- 重新 record 以**本轮起点构建**为冻结 oracle（`.superpowers/sdd/round73-base/build`），verify 当前 HEAD 0 差异。
- 报告：用例数、保真数、`tokenFrom` 成功数、各 skip 原因计数。

## 5. P2 自动分层变异与再退役

- `scripts/golden-mutation-check.mjs` 增 `--auto [--per-module N] [--seed S]`：对 `src/**/*.ts`（非测试、非 `*.d.ts`）中**输出相关**的位点确定性地生成变异，四类算子：
  1. 字符串/模板字面量中插入一个字符（只取含字母且长度 ≥ 4 的、位于 `err(`/`ok(`/`push(`/`return`/模板拼接里的字面量）；
  2. 比较运算翻转（`===`↔`!==`、`<`↔`<=`、`>`↔`>=`）；
  3. 退出码常量 `±1`（`err(..., N)` 的 N）；
  4. 布尔返回值取反（`return true`/`return false`）。
- 分层：每个被退役测试**实际触达**的运行时模块（以该批测试在采集时的调用覆盖为准；没有覆盖数据时用 import 图近似）至少 `N`（默认 2）个变异；种子固定，结果可复现。
- 判定（同第七十二轮）：变异下「被退役测试失败而其语料用例全部通过」= 缺口；任一缺口 → 该批中失败的测试不退役（不是整批放弃），并把该变异加入常驻 `MUTATIONS`。对照组保留。
- 构建开销：变异只改 `src`，`build.mjs --out` 到临时目录；`--jobs` 并行。目标：≤ 20 分钟/批（本机）。
- 然后：`golden-retire --list` → 变异检查 0 缺口 → `--apply` → `test-inventory compare` 0 丢失。退役后**立即**重新 harvest（测试身份映射不受行号影响，但 `retirements.json` 需记录用例 id）。

## 6. S73 统一写执行器（纯规划 + 唯一执行器）

### 6.1 类型（新模块 `src/write/`，不进包根声明）

```ts
// 只读快照：规划唯一的读取入口。全部惰性、记忆化。
interface WriteSnapshot {
  readonly file: string;
  readonly source: EditSource;            // 现有 Loaded + parse + errors/warnings
  archive(): ArchiveView;                 // 现有归档读取（archive-index/archive-file 读侧）的唯一门面
  input(path: string, how: InputPolicy): InputFile; // --body-file、manifest、条目文件；身份进令牌
  readonly argv: ParsedFlags;             // 已解析参数（只读）
  readonly today: string;                 // 日期来源（ISSUEMD_TEST_DATE 或真实日期），规划不得自取
}

type WritePlan = {
  change: { edits: readonly LineEdit[] } | { candidate: string[] } | { unchanged: true };
  frames?: FrameInput[];                  // 归档帧：执行器两阶段发布（同锁内先帧后台账）
  extraTargets?: ExtraTarget[];           // expunge --to、adopt --report：执行器在台账提交后/预演时写出
  gate: CommitOptions;                    // 现有门闸选项原样（tolerate/allowLost/…）
  apply: ApplyPolicy;                     // 见 6.2
  hooks?: { beforeLock?(): Refusal | void; beforePublish?(locked: string[], final: string[]): Refusal | void };
  replan?: { attempts: number };          // 预发布竞态时执行器重取快照并重新规划（当前仅 compact = 3）
  report?: string; receipt?: string; meta?: Partial<CliMeta>; extra?: Record<string, unknown>;
};

type ApplyPolicy =
  | { mode: "optional" }                                   // 直接写或 --if-unchanged
  | { mode: "preview-required" }                           // 须 --dry-run 再 --if-unchanged（12 份守卫）
  | { mode: "if-plan"; token: PlanTokenSpec; exclusiveWithDryRun?: true } // 5 份令牌
  | { mode: "confirm" };                                   // prune、sync 若干模式

type Planner<I> = (snapshot: WriteSnapshot, input: I) => WritePlan | Refusal;
```

- `PlanTokenSpec` 只描述「令牌版本 + 载荷」，计算仍调用现有 `manifestPlanToken`/`planToken`/`compactPlanToken`/compact v3 意图——**令牌字节不变**。
- `Refusal` = 现有 `CliResult`（code ≠ 0）。

### 6.2 执行器 `executeWrite(context, file, planner, input)`
1. 打开快照（现有 `openLedger` 语义，含 `--if-unchanged` 输入校验）；
2. 应用策略的**前置**守卫（dry-run 必需/互斥、confirm、令牌缺失）——集中一份；
3. `plan = planner(snapshot, input)`；拒绝直接返回；
4. `unchanged` → 统一 no-op 结果（预演给 `snapshotNote`，应用给 `snapshotBefore`），取代手写「(no changes)」；
5. 物化候选 → 门闸（`gateCandidate`/批量帧证明）→ 预演：diff + report + 令牌（`if-plan` 由执行器算并打印，与现文案一致）；
6. 应用：令牌比对（`if-plan` 不符 → 现有 `retryPreview(..., "plan-changed")`）→ `beforeLock` → 锁 → `lockedLedgerChange` 校验 → `beforePublish` → 归档帧发布（若有）→ 台账原子写 → `extraTargets` → 回执/信封（含归档信封两种现有形状）；
7. 预发布竞态且 `replan` → 释放锁、重取快照、回到 3（最多 attempts 次），用尽时与现 compact 行为一致。
- 现 `commit`、`commitWithArchive`、expunge 与 adopt 的私有引擎**全部**改为调用执行器内部阶段；迁移完成后删除五个入口与私有引擎，`cli-commit.ts` 只剩执行器与门闸。

### 6.3 读取门面（S74 读侧）
- `snapshot.archive()` 返回 `ArchiveView`，封装规划当前直接调用的归档读取（`archiveForReservations`、`prepareArchiveForFrames` 的读部分、`reuseSnapshot`、`planEvidenceRestore`/`planSectionRestore` 的读取、`prunableArchive`）。本轮只做门面 + 让规划经门面读取；`archive-file`/`archive-index`/`archive-body`/`archive-lost`/`archive-edit-plans` 的内部合并（帧 codec 统一）作为同轮可选尾段（§8），以剖析与净删行数决定。
- 规划内对 `node:fs`/`io.ts` 读函数的直接调用在迁移后为 0：门禁测试静态扫描 `src/write/planners/**`（或迁移后的规划模块列表）不得 import `node:fs`、`io.js` 的读写函数、`Date`、`process.env`。

### 6.4 迁移顺序（每步一个绿提交：语料 0 差异 + 全量 + win32 模拟 + typecheck；同提交删除旧路径）
1. 执行器骨架 + `status`/`priority`/`rename`（已是 `LineEdit`）；
2. `new`、`split`、`limits`、`criteria`、`narrow`；
3. `body`（replace/append/relabel/drop-block/move-evidence/from-archive/to-archive/from-manifest）；
4. `reopen`、`close`（单条/批量/criteria-to-archive/criteria-manifest/notes-to-archive/closed-note）、`section`、`compact`（含 replan）；
5. `prune`、`sync` 各模式、`unlock`（若适配；不适配则保留并写明理由）；
6. `expunge`（extraTargets）、`adopt`（预演即写报告的 extraTargets）；
7. 删除 `commit`/`commitFrom`/`commitWithBaseline`/`commitEditPlan`/`commitArchiveEditPlan`/`commitWithArchive` 公开入口与私有引擎；净删行数入 handoff。

### 6.5 不适配统一形态的行为的处置（全部保留字节行为）
- 两阶段归档发布、崩溃后帧复用、「backup frame written…」：执行器第 6 步原样承接 `commitWithArchive` 的发布段。
- 批量 close 的逐步门闸：规划内部逐步调用纯函数版门闸（`gateCandidate` 本身无 IO），最终计划带数组形 `appendedNote/appendedItems`。
- close 单条从 stderr 回解析 `plan:`：改为执行器直接把令牌放入 `meta.plan`，输出字节不变。
- `new` 的 stdout 为 id、`sync --archive-lost` 的自定 `nextCommand`：经 `meta`/`extra` 声明。
- `--from-manifest` 无快照门闸、compact 与 criteria-manifest 不接受 `--if-unchanged`：`ApplyPolicy` 的 `if-plan` 变体带 `sourceGate: false`。

## 7. 性能尾段
- `module.enableCompileCache()`（Node ≥ 22.1）在 bin 入口启用，缓存目录用 Node 默认（`NODE_COMPILE_CACHE` 可覆盖）；配对测量 15 轮，`--version` 与 `list` 端到端省 ≥ 10 ms 才采用；不可写缓存目录时静默退化（Node 行为），用例覆盖。
- 本轮重构后对 5/20 MB 合成台账的写命令（close、body、compact 预演）测端到端与 RSS，报告 vs 起点，不设门槛。

## 8. 本轮可选尾段（按剩余时间与收益，实施者判断）
- S74 帧 codec 内部合并（§6.3）。
- handoff 拆分：`docs/handoff/handoff.md` 415 KB，接手成本高——保留「一句话现状 + 最近 3 轮 + 等待用户决策」，更早轮次逐字移到 `docs/handoff/history.md`（逐字，不删内容），开头给链接。
- 第七十二轮 M 项以外的语料工具技术债（若 P1 中发现）。

## 9. 非目标 / 硬约束
- 不改任何 CLI 字节、诊断、退出码、`--json` 字段、令牌、`nextCommand`、持久格式；15 份包根声明逐字不变；不加运行时依赖；不做常驻/缓存进程。
- 真实台账只读（`probe70.sh` / `real-ledger-probe` 验 SHA 与无 `.idx`）。
- 不修 Windows CI；win32 **模拟**门禁照跑。
- 复制文件用 `/bin/cp -f`；子代理与主线并行时只做路径限定提交。

## 10. 风险与回退
- **执行器吞掉动词特例导致字节漂移**：每个迁移步骤以语料（含 P1 新增的令牌应用用例）+ 全量为门；任何差异即停在该步、修到 0 差异，不重录语料。只有 owner 明示的有意改动才重录（本轮无）。
- **P1 改变采集导致语料基数大变**：新旧语料并行一次：旧语料 verify 仍 0 差异后再替换；报告新旧用例数与保真数。
- **会话重放误配令牌**：令牌唯一性检查 + 保真检查双重兜底；误配只会让用例不保真（不退役），不会让错误退役。
- **变异生成产生不可编译代码**：tsc 失败的变异计为「无效」跳过，不计缺口；统计无效率。
- **重构半途中断**：按 6.4 每步都是可发布的绿提交，无新旧双轨。

## 11. 验收
typecheck（含测试）；`TZ=UTC npm test` 全绿；win32 模拟全量 0 失败；`golden verify` 0 差异（新语料，含 `tokenFrom` 用例）；`test-inventory compare` 0 未登记丢失；`api-probe` 15 声明 0 失败；`parity`；`growth-gate`；`real-ledger-probe` 逐字相同、SHA 不变、无 `.idx`；离线 `npm pack` 安装可用且包内无 harvest 代码；规划模块无 IO 的静态门禁通过。报告：运行时与测试代码行数（起点 vs 终点）、写命令性能。

## 12. 留给实施者的判断
- `WriteSnapshot`/`WritePlan` 字段的最终命名与拆分（以迁移中最少特例为准），但「规划无 IO」与「令牌/回执由执行器产出」不可让步。
- 迁移批次的细分与顺序微调。
- 自动变异的算子位点筛选启发式、`N` 的取值（≥ 2）。
- §8 尾段做哪些。

## 13. 独立审阅处置（优先于正文；实施者代 owner 裁定，待复核）

审阅（2026-12-09，独立代理，对照代码）：3 BLOCKER / 12 IMPORTANT / 5 MINOR，全部处置如下。

**顺序改为 P1 → S73 → P2**（I12）：先退役会让语料在最危险的重构期间成为唯一 oracle；且 S73 后再生成变异，变异定位不会被 S73 的改动打断。被退役的只能是语料完整观察的测试，所以顺序不影响正确性，只影响风险与返工——取低风险。

- **B1（`--fresh` 会删掉已退役测试的唯一 oracle）**：取消 `--fresh`。harvest 一律合并；合并时**对本次仍存在的测试，用新行号整体替换 `sources/sites`**（而非追加），修复行号腐化。之后剪枝：一个用例保留当且仅当本次 harvest 观察到它，或被 `retirements.json` 引用（1,727 例）。v2 用例格式是 v1 的超集（只加可选字段），worker 对 v1 用例按原语义重放。§4.2 的「测试身份 + call N」方案作废——不需要（I6）。
- **B2（令牌含身份，无法确定）**：在 harvest `observe()`、worker 输出两处**同一函数**归一「依赖身份的令牌片段」为占位符（v2 计划哈希、v3 校验和、S-I 的 operation 段在其 operation 含路径时；具体正则由实施者按 `body-manifest.ts`/`compact-intent.ts`/`preview-operation.ts` 写，单测覆盖每种格式）。令牌值本身不逐字校验，其正确性由「重绑后应用成功」功能性验证。归一化后用起点构建 `record --all` 全部重录（oracle 仍是起点构建，合法）。
- **B3 / I10（附加目标的位置）**：`extraTargets` 每项声明 `phase: "before-ledger" | "after-ledger" | "preview-too"` 与各自失败文案；expunge `--to` = before-ledger（保持崩溃语义与文案），adopt `--report` = after-ledger + preview-too。adopt 需要 `gate: "none"`（它自己的全错误拒绝与行号重映射）与 stdout 报告位置；回执中依赖发布结果的部分（归档信封、`createdNote`、W250/W201/escapedNote 后缀、`withStampCounts`）用计划上的 `finish(result, published)` 回调，而非静态字段。
- **I1（生产者）**：生产者只能是本测试内（同进程、同测试源）此前的 `--dry-run` 调用，且自身 argv 不含令牌（否则 `tokenUnbound`）；裸 `S`（纯内容）令牌永不重绑（同状态重放本就相同）；生产者 argv 按消费者的目录映射重新模板化（消费者的 `dirs` 取二者并集，生产者输入一并采集）；生产者跑完后：恢复已采集文件字节、删除非采集的新文件（含归档、`.idx`、报告）；生产者失败或取不到唯一 T′ → verify 报差异（不跳过）。
- **I2**：没有 `tokenFrom` 的 `--if-plan` 用例仍不可退役（篡改令牌的测试保留）。
- **I3**：`.idx` 放开规则**取消**（保持第七十二轮规则）。
- **I4**：harvest 同时记录 `ISSUEMD_TEST_HOOKS`；`dateDependent` 对所有用例计算（env 已钉日期的用例以另一日期覆盖重放一次比较）；日期规则仅在 env 同时含 DATE 与 HOOKS=1 且保真时放开，每个写日期的动词保留一条。
- **I5**：不做整目录采集（维持第七十二轮 I8）；只对 `--from-manifest`/`--criteria-manifest` 的 manifest 所在目录采集常规非隐藏文件（大小上限同上）。`cwd-outside` skip 只在 argv 含相对路径 token 且 cwd 不在任何采集目录内时生效。文件内容中的用例目录绝对路径模板化保留。
- **I6**：保留静态 `run(` 调用点检查，配合 B1 的新行号替换即可消除假阴性。
- **I7（无 IO 的边界）**：「规划无 IO」定义为：规划模块**不直接 import** `node:fs`、`io.ts` 的读写函数、`lock.ts`、`archive-file.ts`/`archive-index.ts` 的读函数，也不读 `process.env`/`Date`；这些全部经 `WriteSnapshot` 能力（台账、归档门面——含审阅列出的 `readArchivedFrame`/`readArchiveOrProblem`/`noteHistory`/`onceArchive`/`archiveForCheck`/`prepareArchive`/`archiveForReservations`/`readArchiveReservationFacts`、令牌化输入 `input()`、非令牌输入 `peek()`（expunge `--to`、adopt `--report` 探测）、`identity()`、`dates`（给定令牌日期与 `localDate()`）、`recapture()`（供锁内钩子））。经 `parseLedger`/`checkLedger` 的传递性 env 读取与 `testStage` 计数插桩允许保留。执行器**不得**增加 parse/check/open 次数（保留的计数测试是门禁）。
- **I8（引擎差异）**：执行器内部保留两条提交分支：无帧（`lockedWrite`，原文案）与有帧（`lockedLedgerChange` SHA 校验、`archiveWritesSupported` 先于门闸、预演也跑 `beforeLock`/`beforePublish`、原 stderr 顺序）。前置守卫在打开台账**之前**执行，守卫文案由策略携带（9 种变体原样）。令牌比对：简单 `if-plan`（close 带 note、closed-note、criteria-manifest、body `--from-manifest`）由执行器统一；compact 的分阶段意图检查留在其规划内（返回拒绝），执行器不重复。close `--if-plan` 的「2/3 → 4 + 前导行」包装作为策略选项。
- **I9（no-op）**：不强行统一字节。规划可返回 `{ done: CliResult }`（早退结果，非拒绝），手写 no-op 收敛为一个带显式变体参数的构造函数（有/无 `meta.diff`、notes 位置、有无 snapshotNote），由 `golden` 保证逐字。门闸后检测到的 unchanged 由执行器按现行为处理。
- **I11（变异）**：P2 改为：(a) 针对语料盲区的定点变异（身份摘要、`$CASE` 路径、日期来源、cwd 解析、令牌归一）——静态、少量、必须存在；(b) 通用算子只取「字符串字面量插字」与「退出码 ±1」（比较翻转多半双杀，无信息量，删去）；(c) 分层数据来源 = 对被退役测试文件跑 `bun test --coverage --coverage-reporter=lcov` 得到触达模块；(d) 通用变异每次运行时从当前源码生成，不写进静态列表；(e) 先测一次单变异成本，按预算定 N；(f) 「每条被退役测试至少被一个变异双杀」不作要求（证明力来自静态可观察性规则；变异是规则的抽检），但报告「无变异触达的被退役测试」数。
- **MINOR**：`sourceRoot` 深度随迁移修正，mutation-check 的临时树带上 preload 配置；worker 静态守卫：测试不得读取 `expungedTo`/`rawStdout`/`prePublishLedgerRace`（否则不可退役）；close `meta.plan` 维持仅预演且有 `plan:` 行时设置；`WritePlan` 补 `reuseSnapshot`/`archiveSummary`/`archiveRefusal`/`allowPrePublishReplan`/`validateCandidate`/`sourceGate`（实施时以 `CommitWithArchiveOptions` 原样嵌入）；编译缓存需特性检测（`module.enableCompileCache` 不存在时跳过），本机初测（负载 ~20）`--version`/`list`/`check` 各省 6–8 ms（约 11%），低负载复测后按 §7 门槛定。
- **unlock 与 adopt/expunge**：unlock 只删锁文件、不产编辑，**留在执行器外**（不是写计划）；adopt、expunge 进执行器（按 B3/I10 的能力）。
