# issuemd 交接文档

最近更新：2026-12-24（第三十一轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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

`main` 在 `0.2.0-rc.1` 之后继续开发，暂不发版；npm 上 `latest` 是 `0.1.0`，`next` 是 `0.2.0-rc.1`。第三十一轮把 `expunge` 的导出并入伴档，一份台账只有一个伴档。发布流程见 [releasing.md](../releasing.md)：推 `v*` tag → 完整 CI → 打包并验证 → 等 `npm` 环境批准 → 发布同一个文件。

- 本地合入与全局 CLI：分支快进合入 `main` 后运行 `npm run build`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才用新代码。测试者台账保持只读。
- 远端：第三十一轮的 `origin/main` 推送授权只限该轮，此后恢复由用户手工推送。推送后按实际 SHA 核对 `test`、`windows`、`node-min` 三个 job；定时任务另查。

## 等人的事（当前）

1. **发版由用户决定。** 用户 2026-12-24：不要频繁打 tag、发版本，做稳定了再考虑。每轮只合入 `main`，CHANGELOG 继续累积在 `0.2.0 — unreleased (draft)`，不升版本号。npm 上 `latest` 是 `0.1.0`，`next` 是 `0.2.0-rc.1`（2026-12-23 起的流程已成功跑通一次）。注意 `main` 的 `package.json` 仍写 `0.2.0-rc.1`，内容已比已发布的 rc.1 新。
2. **测试者复测**：第三十一轮的变化（见下节）。测试者台账 0 开放。
3. **cafe、orca 两份台账缺伴档**（W278），所以没有迁移、也不能 `expunge`；需要持有者把原 `<stem>.archive.md` 放回，或确认丢失后用 `sync FILE --archive-lost`。
4. **不做**：重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#371、#328、#445；把旧导出文件导入伴档；`scripts/retirements.json` 旧条目清理；完整 CommonMark；原生 Windows 归档写入。

## 只有一个伴档（第三十一轮）

- **行也进伴档。** `expunge FILE ID…` 把已关闭行先收成关闭记录，再逐字搬进 `<stem>.archive.md` 的 `row` 帧；`show` 照读，`reopen` 搬回，其他写入给出 `reopen` 命令。`--to`、`--relocate`、`sync --repair-export`、`find --include-expunged`、小节退役、W291、E134 都删了，`src` 净减约 3,200 行。
- **旧导出只认标记。** `src/legacy-exports.ts` 只读号和路径，文件不在时报 W287；不打开、不核对、不搜索。它们只出现在开发期版本里（0.1.0 没有 `expunge`）。
- **一条命令迁移旧台账。** `compact --closed-records` 也收附录里的 `--keep-body` 正文，并把 v2 导出标记缩成一行一个文件。
- **兼容承诺**（README、CHANGELOG）：稳定版只保证 0.1.0 格式与“关闭记录 + 伴档”格式；开发期中间格式目前可读，不长期承诺。
- **有意的取舍。** 附录里有写出的 `### Evidence from Issue #N`、有丢失记录行或损坏复核的号不能 `expunge`；编号标记统一用“只看围栏”的可见性；损坏的旧 v2 标记不再拦写入。
- **审阅与试用。** 规格审阅 15 条（规格第 8 节）；实现审阅约 1,130 份随机台账往返，修了两处严重问题：标记重复时 `reopen` 丢其他行指针、`并入` 目标丢失后 `--archive-lost` 走不通。只看 README 和 skill 的新用户试用另修 5 处。
- **门禁。** 全量 3,801 过／3 跳过；win32 策略模拟通过（一条并发测试在机器高负载时超时，单独重跑两次通过）；增长门禁、打包门禁通过；黄金删 185 例、重录 52 例，Node 24／22 各 8,644/8,644，[审计](../superpowers/audits/2026-12-24-round31-summary.md)。真实台账副本搬走 502 行，抽查的 `show` 全部一致。
- **留下没做的。** 未迁移的大台账第一次收拢耗时随条数平方增长（1,000 条约 65 秒，本轮前就如此，每份台账只付一次）；`list` 不列搬走的行，只提示数量；英文标题配中文正文开的新账会报 W293；`archive --adopt` 不说旧伴档怎么处理。
- **脚本测试。** `node --test scripts/*.test.mjs` 不在 CI 里，`refactor-probe` 的 3 条因 `TEMPLATE.md` 改英文而坏了一阵，已修。`refactor-probe` 的 `parity` 模式仍跑不通（旧夹具过不了 E112），用途已被黄金回放取代；要用再修，否则可删。
- **教训。** 两个可选参数同类型时，删掉前一个而调用方没跟上，`tsc` 不报错（`closeNoteHistoryKept` 就这样漏过一次）；删参数时逐个看调用点。

## 已关闭项的旧复核（第三十轮）

- **#498：漏报丢失帧。** 已关闭正文所指的 evidence 帧丢失时，`check` 报 W278 而 `find` 说搜全了；经 `.idx` 的读取同样漏。根因是数据源接口里这一项可以不填，两处没填就等于“没有”。现在帧头必带 `namesEvidence`，三种来源都走 `resolveDependencies`，漏给编译不过。
- **候选列表，不是布尔。** 扫描时记下正文各行所指的摘要；全部找得到就不可能丢，不重读正文。重嵌套的 49 MB 归档上 `check` 约 1.3 s → 0.4 s，`find` 不变。
- **`--archived` 只有一个意思：按没有搬走过来读。** 开放、已关闭、整篇、`--label` 都一样，废除“已关闭项不展开，要读先 reopen”。只有搬走的轮次里有的标签，不带 `--archived` 时说明在哪并给命令，不再推荐别的轮次。
- **审阅与门禁。** 规格审阅 11 条、实现审阅 5 条，处置在[规格](../superpowers/specs/2026-12-23-round30-archived-history-one-view-design.md)第 7 节。全量 4,068 过／4 跳过／0 失败；win32 策略模拟 3,298 过／0 失败；增长门禁通过；黄金重录 3 例（仅文字），Node 24／22 各 8,829/8,829，[审计](../superpowers/audits/2026-12-23-round30-summary.md)。
- **教训。** `as` 强转会绕过必填检查（发布路径写索引处就是），加必填字段时先搜强转。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 代码里每条规则归哪个模块：[docs/architecture.md](../architecture.md)。改行为前先查这里。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 8,644 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定；不频繁打 tag、发版本，稳定后再说。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
