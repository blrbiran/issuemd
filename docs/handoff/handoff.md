# issuemd 交接文档

最近更新：2026-12-23（第三十轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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

开发线版本 `0.2.0-rc.1`，尚未发布；npm 上仍是 `0.1.0`。第三十轮处理了测试者 #498，并让已关闭项不重开也能读到搬走的旧复核。发布走 GitHub Actions（第二十九轮建好）：推 `v*` tag → 完整 CI → 打包并验证 → 等 `npm` 环境批准 → 发布同一个文件。

- 本地合入与全局 CLI：分支快进合入 `main` 后运行 `npm run build`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才用新代码。测试者台账保持只读。
- 远端：第三十轮的 `origin/main` 推送授权只限该轮，此后恢复由用户手工推送。推送后按实际 SHA 核对 `test`、`windows`、`node-min` 三个 job；定时任务另查。

## 等人的事（当前）

1. **发布 `0.2.0-rc.1`（用户，有时限）**：`main` 的 CI 绿后 `git tag v0.2.0-rc.1 && git push origin v0.2.0-rc.1`，再到该次 `release` 运行页批准 `npm` 环境。npm 登记于 2026-12-23，须在 2026-12-25 前首次成功发布，否则要重新登记。版本仍是未发布的 `0.2.0-rc.1`，tag 直接打在含第三十轮的 `main` 上，不需要 rc.2。工作流的 OIDC 发布一步只有真正发布时才能验证；npm 侧登记无法只读核对。步骤见 [releasing.md](../releasing.md)。
2. **测试者复测**：#498，以及同一轮的 `show --archived`／`--label --archived` 新读法。#489–#497 与此前各条测试者已标已修。
3. **真实迁移 → 正式版**：主反馈副本仍缺原伴档及导出。按原名带齐后用 rc 先 `issuemd check FILE`，再 `issuemd compact FILE --closed-records --dry-run`；核对确有迁移项且所有跳过可解释，再发正式版 `0.2.0`（CHANGELOG 标题去掉 unreleased/draft）。
4. **机器消费者**：`check --json` 只剩 `diagnostics.errors`／`diagnostics.warnings`；`compaction.probeDenied` 已删。
5. **不做**（用户已同意）：`scripts/retirements.json` 旧条目清理；evidence 永久丢失的登记命令（等真实案例）；#495 的 W206/W275 二次告警（没有复现）。第二十八轮去掉的两项能力已确认接受。此外不扩大完整 CommonMark、原生 Windows 批量框架、无凭据的旧编号重建、缺根帧/缺伴档时强行部分发布；`--occurrence` 不跨名计数（`X` 与 `X 2` 是两个名字）。

## 已关闭项的旧复核（第三十轮）

- **#498：漏报丢失帧。** 已关闭正文所指的 evidence 帧丢失时，`check` 报 W278 而 `find` 说搜全了；经 `.idx` 的读取同样漏。根因是数据源接口里这一项可以不填，两处没填就等于“没有”。现在帧头必带 `namesEvidence`，三种来源都走 `resolveDependencies`，漏给编译不过。
- **候选列表，不是布尔。** 扫描时记下正文各行所指的摘要；全部找得到就不可能丢，不重读正文。重嵌套的 49 MB 归档上 `check` 约 1.3 s → 0.4 s，`find` 不变。
- **`--archived` 只有一个意思：按没有搬走过来读。** 开放、已关闭、整篇、`--label` 都一样，废除“已关闭项不展开，要读先 reopen”。只有搬走的轮次里有的标签，不带 `--archived` 时说明在哪并给命令，不再推荐别的轮次。
- **审阅与门禁。** 规格审阅 11 条、实现审阅 5 条，处置在[规格](../superpowers/specs/2026-12-23-round30-archived-history-one-view-design.md)第 7 节。全量 4,068 过／4 跳过／0 失败；win32 策略模拟 3,298 过／0 失败；增长门禁通过；黄金重录 3 例（仅文字），Node 24／22 各 8,829/8,829，[审计](../superpowers/audits/2026-12-23-round30-summary.md)。
- **教训。** `as` 强转会绕过必填检查（发布路径写索引处就是），加必填字段时先搜强转。

## 帧闭包、措辞与发布（第二十九轮）

- **依赖只写一处。** `src/frame-dependencies.ts` 说明每种帧依赖什么；`archive --adopt`、`check` 与 `sync --archive-lost` 的同目录伴档判断、`check` 的正文 evidence、`reopen` 都走它。以前各写一份，所以 `check` 说“全在”而 `--adopt` 拒绝。
- **缺一帧不等于丢整份。** 伴档里只缺成员时，`--adopt` 与 `--archive-lost` 都拒绝，并给出复制加改第 2 行的保留办法。比规格初稿更严，是有意的。
- **`reopen`。** 判据帧或正文引用的 evidence 帧读不到 → exit 3；复核帧读不到 → 放行、点名、保留指针和 W278。开放项丢失的复核不拦其他条目归档。`close ID --criteria TEXT --replace-archived-criteria` 在文字不变时也能去掉死指针；但伴档整体缺失或改名时不走这条路，先修文件。
- **`check` 不探测写权限（#491）。** 它是本进程的事实，不是台账的事实；写命令仍会检查并 exit 2。
- **标签与措辞。** 带日期复核的第二份叫 `… 2`，之后用全名引用；越界或未命中时列出同日其他名字。令牌占位统一 `S-I`。
- **发布。** 原定 npm 暂存发布；用户已配好 GitHub `npm` 环境与 npm 登记（允许 `npm publish`），所以改为环境审批加直接发布。只有 `publish` job 拿得到 OIDC 令牌，且不检出代码。
- **审阅与门禁。** 规格审阅 13 条、实现审阅 4 条，处置在[规格](../superpowers/specs/2026-12-23-round29-archive-closure-and-release-design.md)第 9、10 节。全量 4,047 过／4 跳过／0 失败；win32 策略模拟、增长门禁通过；黄金重录 255 例（仅文字），Node 24／22 各 8,829/8,829，[审计](../superpowers/audits/2026-12-23-round29-summary.md)。
- **教训。** `bun test` 在后台跑时会写回快照文件，更新快照前先确认没有别的测试进程；给建议文案取文件名时不能依赖当前目录，测试要在别的目录里断言。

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
