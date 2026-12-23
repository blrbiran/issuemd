# issuemd 交接文档

最近更新：2026-12-23（第二十九轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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

开发线版本 `0.2.0-rc.1`，尚未发布；npm 上仍是 `0.1.0`。第二十九轮处理了测试者 #489–#497，并建好基于 GitHub Actions 的发布：推 `v*` tag → 完整 CI → 打包并验证 → 等 `npm` 环境批准 → 发布同一个文件。

- 本地合入与全局 CLI：分支快进合入 `main` 后运行 `npm run build`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才用新代码。测试者台账保持只读。
- 远端：第二十九轮的 `origin/main` 推送授权只限该轮，此后恢复由用户手工推送。推送后按实际 SHA 核对 `test`、`windows`、`node-min` 三个 job；定时任务另查。

## 等人的事（当前）

1. **发布 `0.2.0-rc.1`（用户，有时限）**：`main` 的 CI 绿后 `git tag v0.2.0-rc.1 && git push origin v0.2.0-rc.1`，再到该次 `release` 运行页批准 `npm` 环境。npm 登记须在登记后 2 天内首次成功发布，否则要重新登记。工作流的 OIDC 发布一步只有真正发布时才能验证；npm 侧登记无法只读核对。步骤见 [releasing.md](../releasing.md)。
2. **测试者复测**：#489–#497，以及此前的 #475/#476/#482/#488、#451。测试者复测后才更新台账状态。#495 所说的 W206/W275 二次告警没有复现，需要能复现的样本。
3. **真实迁移 → 正式版**：主反馈副本仍缺原伴档及导出。按原名带齐后用 rc 先 `issuemd check FILE`，再 `issuemd compact FILE --closed-records --dry-run`；核对确有迁移项且所有跳过可解释，再发正式版 `0.2.0`（CHANGELOG 标题去掉 unreleased/draft）。
4. **机器消费者**：`check --json` 只剩 `diagnostics.errors`／`diagnostics.warnings`；`compaction.probeDenied` 已删。
5. **待用户判断**：(a) 第二十八轮退役去掉了两项能力（把长判据单元格单独缩成摘要并保留原文；单独外移重开后开放行上的旧复核记录），请确认接受；(b) `scripts/retirements.json` 有 75 行探测已失效的旧条目（CI 不跑），是否另开一轮清理；(c) 已关闭正文引用的 evidence 帧永久丢失时没有登记出口，只能找回文件，是否等真实案例再做。
6. **不做**：不扩大完整 CommonMark、原生 Windows 批量框架、无凭据的旧编号重建、缺根帧/缺伴档时强行部分发布；`--occurrence` 不跨名计数（`X` 与 `X 2` 是两个名字）。

## 帧闭包、措辞与发布（第二十九轮）

- **依赖只写一处。** `src/frame-dependencies.ts` 说明每种帧依赖什么；`archive --adopt`、`check` 与 `sync --archive-lost` 的同目录伴档判断、`check` 的正文 evidence、`reopen` 都走它。以前各写一份，所以 `check` 说“全在”而 `--adopt` 拒绝。
- **缺一帧不等于丢整份。** 伴档里只缺成员时，`--adopt` 与 `--archive-lost` 都拒绝，并给出复制加改第 2 行的保留办法。比规格初稿更严，是有意的。
- **`reopen`。** 判据帧或正文引用的 evidence 帧读不到 → exit 3；复核帧读不到 → 放行、点名、保留指针和 W278。开放项丢失的复核不拦其他条目归档。`close ID --criteria TEXT --replace-archived-criteria` 在文字不变时也能去掉死指针；但伴档整体缺失或改名时不走这条路，先修文件。
- **`check` 不探测写权限（#491）。** 它是本进程的事实，不是台账的事实；写命令仍会检查并 exit 2。
- **标签与措辞。** 带日期复核的第二份叫 `… 2`，之后用全名引用；越界或未命中时列出同日其他名字。令牌占位统一 `S-I`。
- **发布。** 原定 npm 暂存发布；用户已配好 GitHub `npm` 环境与 npm 登记（允许 `npm publish`），所以改为环境审批加直接发布。只有 `publish` job 拿得到 OIDC 令牌，且不检出代码。
- **审阅与门禁。** 规格审阅 13 条、实现审阅 4 条，处置在[规格](../superpowers/specs/2026-12-23-round29-archive-closure-and-release-design.md)第 9、10 节。全量 4,047 过／4 跳过／0 失败；win32 策略模拟、增长门禁通过；黄金重录 255 例（仅文字），Node 24／22 各 8,829/8,829，[审计](../superpowers/audits/2026-12-23-round29-summary.md)。
- **教训。** `bun test` 在后台跑时会写回快照文件，更新快照前先确认没有别的测试进程；给建议文案取文件名时不能依赖当前目录，测试要在别的目录里断言。

## 退役旧外移写入口（第二十八轮）

- **删了什么。** `close --criteria-to-archive/--summary/--criteria-manifest/--notes-to-archive`、`compact --criteria-manifest/--close-notes`、`sync --criteria-items`、W274、`check --json` 顶层别名。不留兼容别名，一律用法错误 exit 2；`tests/cli/retired-options.test.ts` 钉住零写入，并禁止源码和 skill 文字再提这些选项。
- **读取全保留。** 旧 `criteria`／`close-note` 指针、`（全文已外移）` 单元格照常读；冻结字节在 `tests/fixtures/legacy-archive/`，测试造旧形态用 `tests/legacy-archive.ts` 或 `ISSUEMD_TEST_CLOSED_RECORDS=off`。
- **迁移只有一条路。** 单元格已变的条目记录丢弃并列在 `staleCriteriaRecords`；合并行的有效记录照常归档；共享行点名并给 `split` 命令。单元格写着“已外移”却没有判据指针时，附录里还有条目记录的跳过（可能是唯一副本），没有的照迁，W278 一直报到单元格改写为止。
- **没做。** 导出永久丢失的登记命令（等真实案例）、TypeScript 7 升级。
- **审阅与门禁。** 独立审阅 0 Blocker／3 Important／7 Minor，处置在[规格](../superpowers/specs/2026-12-23-retire-legacy-archive-writes-design.md)第 10 节。全量 4,023 过／4 跳过／0 失败；win32 策略模拟与增长门禁通过；黄金删 517 例、剩 8,829 例，Node 24／22 全过，[审计](../superpowers/audits/2026-12-23-round28-summary.md)确认退出码和落盘字节零差异。三份真实副本除已删别名和新 JSON 字段外输出不变。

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
