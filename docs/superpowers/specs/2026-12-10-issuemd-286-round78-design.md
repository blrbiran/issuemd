# issuemd 第七十八轮架构与性能设计

本轮承接第七十五轮的核心抽取路线与第七十七轮的读视图/信封/回执收敛。Markdown 台账仍是事实来源；CLI 表面、公开类型、归档格式、诊断顺序、写入字节与发布顺序继续冻结。减半与 100× 仍是探索目标，验收看**删掉的重复实现、可证明减少的工作量、契约门禁与增长斜率**。

## 1. 已核实的起点（2026-12-10 本会话实测）

| 项 | 值 |
|---|---|
| 运行时（`src`+`bin` 非测试 `.ts`） | 32,986 行 / 103 文件 |
| 测试 | 37,207 行 / 239 文件；`round*` 138 文件 / 20,285 行 |
| 本地/远端 `main` 与 CI | 一致，Linux + 真实 Windows 全绿 |
| 冻结门禁 | `ISSUEMD_REQUIRE_BASE=1` 的 `check-order-contract` + `round69-equivalence` 12/12 |
| 20 MB 合成 `check --json` | 6.1 s；profile 分组：builtin 25%、散文+哈希 22%、词法扫描 21%、检查 11%、正文/标签 9% |
| 单行 1,024 引用散文扫描 | 无台账名称 48 ms，带 `Orca ledger` 194 ms（进程内 5 轮中位数，解析后计时） |
| 退役候选 | `golden-retire` 全量扫描 12 条；`--apply` 仍自行挑选，`--out` 可含 `UNREACHED` |

夹具是 51 万行、最长 159 字符的行式台账，长行优化只覆盖一部分负载；普通大台账另立 CPU/内存预算。

## 2. 目标与边界

- 收敛**同一语义的分歧实现**：开闭表定位、归档认领、多帧发布回执、散文可见性事实。
- 消除**每个引用重复整行扫描**这一已复现的二次项；有界前缀台账名称查找。
- 退役只做「由语料逐字决定且有实际变异触达」的测试，批准流程机器可复跑。
- 不做：统一全部 Markdown 词法、搬全部 WeakMap、合并四条提交分支、全量合并帧编解码、V8 编译缓存、默认 JSON 压缩、无条件搬 `round*`。
- S3b（裸 `--if-unchanged S` 的破坏性 apply）继续等 owner，不进入本轮。

## 3. 方式选择

| 方式 | 做法 | 结论 |
|---|---|---|
| A. 先做退役流水线 | 让 `--apply` 只消费机器批准清单，用 12 条候选验证 | 独立、低风险，删测试前必须先有 |
| B. 先改散文扫描 | 逐引用可见性事实 + 有界前缀 lookup | 已复现二次项，差分 oracle 就绪 |
| **本轮：A 与 B 并行，再按顺序做结构三刀** | 每个切片独立提交、独立验收 | 选定 |

理由：A 不阻塞 B；结构三刀（开闭表、认领、回执）收益是「改一处即全改」，但它们不与性能切片共享竞争条件，放在 B 之后按实测热点排。

## 4. 切片

### S78-1 退役批准门禁（W4）

`golden-retire` 增加 `approve` 子命令与 `--apply-approved FILE`：

1. 批准清单绑定：`git rev-parse HEAD` 的源树、`golden/corpus.json.gz` 的 sha256、每条候选的 `file:line`、渲染后的测试名、`cases`、替代语料。
2. 消费 `golden-mutation-check --out` 的结果，但只接受每条都**被非对照变异按自身语料触达**的条目；`UNREACHED` 条目拒绝入清单。
3. 应用前重验源树、语料摘要、每条测试仍存在且 range 未移动；在临时工作树试应用并跑 `test-inventory compare`，0 未登记丢失才写回仓库。
4. 清单本身提交，作为「为什么删」的证据。nightly 继续发现候选（验证当前候选），历史退役证据只在批准时复核。

退出条件：用现有 12 条候选走完 approve → mutation → apply 全流程并有测试；`golden-tools.test.ts` 覆盖拒绝路径（源树变化、语料变化、未触达、range 移动）；inventory 0 丢失；未批准的候选一条不删。

### S78-2 散文引用扫描（性能）

两步，各自可用 round-71 oracle 与 `prose-reference-contract.test.ts` 差分：

1. **逐引用可见性事实。** `hashRepairSkipReason` 现在为每条引用重扫整行（邮箱、URL、标签、链接、代码）；按行计算一次这些区间，再按引用位置查询。保持原有理由优先级与返回文本。
2. **有界台账上下文。** `nearestMention(before)` 目前对每条引用重扫前缀；改为随列推进维护上下文，用每行命中列表合并，不改变短前缀、`.md` 截断、竞争匹配、段落继承与句末边界。

退出条件：
- 新增密集引用增长测试（50/100/200/400/800/1600 引用/行 × 有无台账名称 × 长短前缀），记录扫描时间，斜率必须线性；旧实现对 800+ 超时。
- `ISSUEMD_TEST_HOOKS=1` 的 stage 计数证明：整行邮箱/URL 扫描次数与行数成线性，不随引用数增长。
- 语料、fixtures、三份真实台账 `references`/`literalHtml`/`tagOpen` 与 round-71 oracle 逐字相同；`check` 文本与 `--json` 字节不变。
- 同输入交替五轮报告 CPU、首字节、峰值 RSS 与 5/20 MB 整命令变化。

### S78-3 开闭表定位一份实现（W1）

`parseLedger`、`structuralView`、`tableRange` 共用「首个匹配 H2 → 区间内管道块 → 首块物理范围」的定位函数；`structuralView` 删除手写 BOM/CRLF/末尾空串拆行，改用 `ledgerLines`。各入口保留自己的契约：完整解析要求四节、候选容许缺节、`tableRange` 只取首块、错误顺序与 E112/E108/E109 语义不变。

退出条件：缺节、重复 H2、多块、坏分隔符、坏行、双 BOM、CRLF、裸 CR、无尾换行、末尾空行差分；`check-order-contract` 与冻结基线逐字相同。

### S78-4 归档认领一份规则（W1）

`foldClaims`、`ledgerClaims`、`claimedFrameIdentitiesFrom` 共用同一个「台账行 + 附录指针 + close-note 指针（仅存在该类帧）+ 载荷标记」折叠；差异只通过参数（已有载荷认领、是否计入 close-note）表达。写快照的 `reuseSnapshot` 改用共用导出，删除 `ledger-check.ts` 的两份旧导出与 facts 内重复报表。

退出条件：W279/W288、`close-note` 范围差异、短摘要/完整摘要、损坏回退、`.idx` 回退差分；`body --to-archive`、`section --to-archive`、`compact` 预演/应用字节不变。

### S78-5 多帧发布回执一份装配（W3）

`body --to-archive`、criteria 外移（单项/manifest）、`close --notes-to-archive`、`section --to-archive`、`compact` 五处成功回执共用执行器完成边界的一段装配；planner 只交业务字段。保留 `batchLine`、`plan`、字段覆盖顺序、实际发布才有的 `durable`、单帧与批量 close 的专用信封。

退出条件：预演、创建、复用、拒绝、无改动、durability 提示的 stdout/stderr/`--json` 键顺序逐字对比；`CellReceiptFacts` 的显式 `unchanged`/`ungatedPreview` 组合变成静态错误。

### S78-6 普通大台账正文诊断预算（性能，实测驱动）

只在能测出重复时合并：同一正文区间、同一遮罩、同一初态的分析执行次数用 `projectionStats` 证明；`checkBodies` 的调用链优先。全量检查不保留所有正文切片；需要保留时才保留。退出条件是 5/20 MB 的 CPU、峰值 RSS、GC 不退化，重复执行次数下降。

## 5. 每切片验收（不变量）

1. `npm run typecheck`（含测试）；`TZ=UTC npm test`；`ISSUEMD_TEST_PLATFORM=win32` 全量；`npm run golden`。
2. 冻结差分：`ISSUEMD_REQUIRE_BASE=1` 的 `check-order-contract`、执行器基线、`round69-equivalence`；`refactor-probe parity`；`real-ledger-probe` 三份真实台账 SHA 与目录不变、无 `.idx`。
3. 公开面 = `api/issuemd.d.ts.snap` 逐字不变；内部签名可收窄。
4. 性能切片同输入同输出、交替五轮中位数，分表报 e2e 与进程内 CPU、首字节、RSS、输出字节与增长斜率。
5. 每个切片记录「原职责 → 接管入口 → 删除位置 → 契约证据」与运行时行数变化。

## 6. 顺序与集成

S78-1 → S78-2（两小步）→ S78-3 → S78-4 → S78-5 → S78-6（按实测），每片一笔提交。收尾跑全部门禁，更新 handoff、`npm run build`、快进合入 `main`，按本轮临时授权推送并核对 CI。
