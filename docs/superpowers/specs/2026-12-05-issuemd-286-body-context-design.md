# #286 共享正文判据诊断

独立审阅后的范围：共享同一正文的判据诊断输入。承接[架构路线图](2026-12-05-issuemd-286-architecture-roadmap-design.md)，与[等价扫描](2026-12-05-issuemd-286-scan-work-design.md)分别立证。

## 依据

密集 `find` 在冻结构建复测中，写出前约 136 ms、结构诊断约 59 ms（5 次中位）；抽样看 `checkBodies` 是该段最大子阶段。无归档 553 正文夹具的 `check --json`，临时插桩记录 7,772 `scanFences`、6,068 `bodyVisibility`、6,117 `fencedLines`、1,106 `labelBlocksIn`。这些是调用总数，包含不同语义与非诊断步骤，不等于完整围栏状态机运行数。归档密集 `check` 的 8,000 次 `framePseudo` 是另一负载，未混计。剖析产物位于本地 `.superpowers/sdd/round52-find-profile/` 与 `.superpowers/sdd/round52-bodyctx/`。

## 设计和不变量

- `checkBodies` 已有原始局部 `fenced`；`ParseIndex` 当前实现给出同一 extent、同一无掩码规则。由它计算一次 `bodyVisibility` 并与 duplicate-label 扫描、判据诊断共享。W270 的 ignored scan 只用于 `.unclosed`：独立审阅确认原始视图与掩码视图在 `<pre>` 里的围栏可不同，混用会额外出现 W268。
- W268 和 W290 在各自原有 guard 之后读取同一正文的诊断专用 view；factory 闭包延迟计算并只在该正文期间使用。算法、扫描起点 1/2、块内坐标、HTML raw-text 规则不变；没有跨命令缓存。通用调用仍走原有独立路径。
- `ledger-edit.d.ts` 经 `ledger-read.d.ts` 从包根可达。保留原声明为 overload；新 overload 与 factory 使用现有 `stripInternal`，不增减任何包根可达声明内容。内部可共享的是掩码与诊断输入，不是把所有模式合为同一规则。
- 测试包含软预算的工作量回归、现有 W268/W281/W290 和围栏/HTML 行为、双基线逐字节及离线包装。真实台账只读，归档格式、交易顺序、令牌、错误与输出均不变。

## 后续切片（本轮未实施）

- 不把四个 CLI 全局字段简单合成一个全局。独立审阅在测试钩子同步重入时复现外层 `limits --dry-run` 的令牌被嵌套 `check` 改写。先加 RED，再显式传递单次调用的 `RunContext`，涵盖 `retry`、`loadWritable`、预演渲染、提交测试入口和写命令等全部持有者。普通“预演后读命令”不会读取有关字段，不是有效回归。
- 若拆分 `find`，将实际命令依赖分成自身 imports 与少量 CLI 适配；依赖环测试应以 CLI 或新命令模块为入口，不能只依赖现有语法模块入口。优先拆已迁写工作流，不以搬文件计净减量。
- 仍保留归档 payload 回读/复验：复测为约 7/12 ms，已有描述符内变更检测。没有提出等价替代证明，不删除。