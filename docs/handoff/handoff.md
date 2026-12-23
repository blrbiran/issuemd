# issuemd 交接文档

最近更新：2026-12-23（第二十八轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> gh run list --workflow ci.yml --event schedule --limit 3  # nightly 也要看（第十七轮前红了三晚没人发现）
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第十三轮时仍是 0.1.0）
> ```

## 一句话现状

`issuemd` 开发线 `0.2.0`，未发布 npm。第二十八轮退役了旧的单独外移写入口、`sync --criteria-items`/W274 和 `check --json` 顶层别名；旧格式全部继续可读，由 `compact FILE --closed-records` 一条命令迁移。

- 本地合入与全局 CLI：分支快进合入 `main` 后运行 `npm run build`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才用新代码。测试者台账保持只读。
- 远端：第二十八轮经用户授权推送 `origin/main`；授权只限该轮，此后恢复由用户手工推送。推送后按实际 SHA 核对 `test`、`windows`、`node-min` 三个 job；定时任务另查。

## 等人的事（当前）

1. **测试者台账**：不代改。请测试者在最新构建上复测 #475/#476/#482/#488，以及 #451 的跨行行内代码判据（特别是表格行、缩进续行和 type-7 标签）；#477/#482 的既有读取路径也可一并复测。测试者复测后才更新台账状态。#285 的机器消费者复开条件已满足，建议测试者复测单台账 depends-on/blocks；通用 supersedes 不做。第二十七轮新行为也请看一眼：缺伴档或缺导出时 `check` 只剩一条 W278／W291 且 exit 0，`--strict` 仍 exit 3；脚本若靠普通 `check` 的退出码发现导出缺失，要改用 `--strict`。
2. **真实迁移与发布**：主反馈副本仍缺原伴档及导出。按原名带齐先 `issuemd check FILE`，再 `issuemd compact FILE --closed-records --dry-run`，核对确有迁移项且所有跳过可解释，才讨论发布 0.2.0。npm 发布始终由用户做。
3. **机器消费者**：`check --json` 只剩 `diagnostics.errors`／`diagnostics.warnings`；读顶层 `errors`／`warnings` 的脚本要改。
4. **待用户判断**：(a) 退役去掉了两项能力（把长判据单元格单独缩成摘要并保留原文；单独外移重开后开放行上的旧复核记录），当时的选项文字误称“已被取代”，请确认接受；(b) `scripts/retirements.json` 有 75 行探测已失效的旧条目（本轮前就有，CI 不跑），是否另开一轮清理。
5. **不做**：不扩大完整 CommonMark、原生 Windows 批量框架、无凭据的旧编号重建及缺根帧/缺伴档时强行部分发布。

## 退役旧外移写入口（第二十八轮）

- **删了什么。** `close --criteria-to-archive/--summary/--criteria-manifest/--notes-to-archive`、`compact --criteria-manifest/--close-notes`、`sync --criteria-items`、W274、`check --json` 顶层别名。不留兼容别名，一律用法错误 exit 2；`tests/cli/retired-options.test.ts` 钉住零写入，并禁止源码和 skill 文字再提这些选项。
- **读取全保留。** 旧 `criteria`／`close-note` 指针、`（全文已外移）` 单元格照常读；冻结字节在 `tests/fixtures/legacy-archive/`，测试造旧形态用 `tests/legacy-archive.ts` 或 `ISSUEMD_TEST_CLOSED_RECORDS=off`。
- **迁移只有一条路。** 单元格已变的条目记录丢弃并列在 `staleCriteriaRecords`；合并行的有效记录照常归档；共享行点名并给 `split` 命令。单元格写着“已外移”却没有判据指针时，附录里还有条目记录的跳过（可能是唯一副本），没有的照迁，W278 一直报到单元格改写为止。
- **没做。** 导出永久丢失的登记命令（等真实案例）、TypeScript 7 升级。
- **审阅与门禁。** 独立审阅 0 Blocker／3 Important／7 Minor，处置在[规格](../superpowers/specs/2026-12-23-retire-legacy-archive-writes-design.md)第 10 节。全量 4,023 过／4 跳过／0 失败；win32 策略模拟与增长门禁通过；黄金删 517 例、剩 8,829 例，Node 24／22 全过，[审计](../superpowers/audits/2026-12-23-round28-summary.md)确认退出码和落盘字节零差异。三份真实副本除已删别名和新 JSON 字段外输出不变。

## 外部文件诊断（第二十七轮）

- **分类只看坏在哪里。** E134 只表示台账**内**的导出记录损坏（error，拦写入）；v2 导出**文件**缺失、损坏或未检查是 W291（`integrity`，`--strict` 失败，普通 `check` exit 0，写入照常）。以前同一情形下 `check` 报错而写入放行，两处口径不一致。
- **一个原因一条。** 缺失或不可读的伴档是一条 W278（`checkArchiveFile` 的 `unreachable` 收集全部指针、复核、退休小节）；导出按「登记路径 + 原因」一条 W291（v2，`unverifiedExports`）或 W287（v1）。诊断带 `file` 与 `ids`（此时没有 `id`），`strict.failures` 同样带；消息写出编号。`MISSING_ARCHIVE_ADVICE` 的展示层折叠已删，文本与 JSON 同源。逐帧问题（读得到伴档但缺某帧、指针挂错）仍逐条。
- **建议必须走得通。** `inspectRecordedExport` 按路由登记的属主验证，与 `--relocate` 同口径：内容完好且台账已改名才给 `--relocate`，否则报真实原因。有退休小节时 `missingArchiveRecovery` 不给必然被拒的 `--archive-lost`，仍给 `--adopt`。
- **#475 措辞。** `body --append` 遇判据标签时点名能一次写完的 `narrow --note-file … --add-item …`，纯判据用可重复的 `criteria --add-item`。
- **原生 Windows 教训。** 首次推送后只有 `windows` job 失败：新测试用裸路径比对打印出的命令，而含反斜杠的路径会加引号。断言命令里的路径一律用 `ledgerArgument`／`pathArgument`；本地可把 `TMPDIR` 指到带空格的目录复现，win32 策略模拟测不出。
- **没做。** 导出并入伴档、导出永久丢失的登记命令（等真实案例）。
- **审阅、门禁与对照。** 规格与实现各经独立审阅，处置在规格末两节。全量 4,105 过／6 跳过／0 失败；win32 策略模拟 3,313 过／788 跳过／0 失败；Node 24／22 黄金各 9,346/9,346（重录 43 例，仅文字）；增长与打包门禁通过。三份真实副本的诊断从 241／213／200 条降到 2／5／5 条，[审计](../superpowers/audits/2026-12-23-round27-summary.md)。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 代码里每条规则归哪个模块：[docs/architecture.md](../architecture.md)。改行为前先查这里。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 8,829 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
