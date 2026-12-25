# issuemd 交接文档

最近更新：2026-12-26（第三十四轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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

`main` 在 `0.2.0-rc.1` 之后继续开发，暂不发版；npm 上 `latest` 是 `0.1.0`，`next` 是 `0.2.0-rc.1`。已关闭项的正文、长判据和备注只在伴档 `<stem>.archive.md` 里，表里只留一行；整行也可以搬走，读取方式不变。发布流程见 [releasing.md](../releasing.md)：推 `v*` tag → 完整 CI → 打包并验证 → 等 `npm` 环境批准 → 发布同一个文件。

- 本地合入与全局 CLI：分支快进合入 `main` 后运行 `npm run build`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才用新代码。测试者台账保持只读。
- 远端：第三十四轮的 `origin/main` 推送授权只限该轮，此后恢复由用户手工推送。推送后按实际 SHA 核对 `test`、`windows`、`node-min` 三个 job；定时任务另查。

## 等人的事（当前）

1. **发版由用户决定。** 用户 2026-12-24：不要频繁打 tag、发版本，做稳定了再考虑。每轮只合入 `main`，CHANGELOG 继续累积在 `0.2.0 — unreleased (draft)`，不升版本号。`main` 的 `package.json` 仍写 `0.2.0-rc.1`，内容已比已发布的 rc.1 新。
2. **测试者复测**第三十一至三十四轮的变化。测试者台账 0 开放。建议先升级所有写者，再按 `check` 打印的 `closed rows:` 一行运行 `compact --closed-records`：副本实测 72.3 → 19.6 KiB。该台账的伴档从未入 git，由测试者自己提交，**伴档必须一起提交**（先看第 3 条）。
3. **测试者台账的伴档不见了。** `issuemd_dogfooding/issue-20261124.archive.md`（2.9 MB，从未入 git）在 2026-12-25 22:22 前后从磁盘消失，原因不明；本轮对原目录只读，没有删过。本仓库留了消失前的副本：`.omc/backup-issuemd-dogfooding-20261225/`（git 忽略，含同一时刻的台账）。没有擅自放回。**在放回之前不要运行 `sync --archive-lost`。** 测试者确认不是有意移走后，把副本里的 `.archive.md` 复制回台账旁边，跑 `check`，然后两份一起提交。
4. **cafe、orca 两份台账缺伴档**（W278），所以没有迁移、也不能 `expunge`；需要持有者把原 `<stem>.archive.md` 放回（改过名的复制成新名字即可，不用改内容），或确认丢失后用 `sync FILE --archive-lost`。
5. **不做**：让写命令直接改伴档里的行（仍给出 `reopen` 命令）；一次 `show` 多个号；重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#319、#371、#328、#445；`find` 标“已取代”或去重；让 `check` 自动 `git add`；把旧导出文件导入伴档；完整 CommonMark；原生 Windows 归档写入。

## 批量关闭一次完成，编号与标题的三处漏洞（第三十四轮）

规格与两次审阅的处置：[规格](../superpowers/specs/2026-12-25-round34-batch-close-design.md)、[计划](../superpowers/plans/2026-12-25-round34-batch-close.md)。

- **批量 `close` 不再随台账变慢。** 300 条全关（预演，CPU）22.3 → 1.2 秒，内存 1,333 → 189 MB；800 条 2.5 秒、293 MB，以前耗尽 4 GB。字节不变。规则仍是逐条代码；`src/write/close-batch.ts` 让每条在只含自己的小台账上跑同一套代码，一次拼好、证明一次，不成立就对半分。
- **仍会逐条的情况**：附录里已有该号的旧内容、正文有未闭合的注释或栅栏、`--keep-body`、文件以多余空行结尾、台账本身有错误。要是旧内容的号与普通号隔一条交错，整批都是逐条。
- **占号提示整批一行**，行号是原台账的，不再是用户没见过的中间稿。
- **`sync --expunged` 与 `--skipped` 共用历史证明。** 以前伴档缺失时能把伴档里还占着的号永久作废。`check`（W282、W271）只在命令能成功时才推荐它。
- **`sync --fix-hashes` 也包标题**，表格和正文标题一起改，要么都改要么都不改（#27）。代码在 `src/write/planners/fix-hashes.ts`。
- **`check` 提醒伴档没进 git**，只是 note，`--strict` 不变。
- **顺带修的旧缺陷。** 附录在已关闭表之前时，带备注和多条判据的关闭静默留下旧形态；正文只有标题的条目关闭时抛异常。
- **审阅与门禁。** 规格审阅 11 条，实测出初稿五处不等价；实现审阅 6 条，另比较约 4,000 份随机台账，无差异。自带差分默认 240 个种子，加大用 `ISSUEMD_CLOSE_SEEDS=1-2000`。全量 3,871 过／3 跳过；win32 模拟 3,053 过；增长、打包门禁通过；黄金重录 17 例，[审计](../superpowers/audits/2026-12-25-round34-summary.md)。真实台账 19 条开放项批量关闭，与旧构建的台账、伴档逐字节相同。推送后 CI 的 `test`、`windows`、`node-min` 全部成功。
- **教训。** 默认 120 个种子全过时，放大到 2,000 个才找到三处问题（其中一处会把附录藏进别人的注释）；差分测试写完要先放大跑一次。给出命令的提示和命令本身必须用同一个判断，否则会推荐必被拒的命令。

## 已修行的长判据只有一份（第三十三轮）

规格与审阅处置：[规格](../superpowers/specs/2026-12-24-round33-criteria-once-design.md)（实现步骤写在规格第 3 节，没有单独的 plan 文件）。

- **表里只留短文本。** 默认关闭状态（“已修”）且判据超过 120 字节时，行里是 `N 条判据（全文已外移）`，全文在伴档的 `kind=criteria` 帧。`show`、`list --with-body`、`reopen`、`criteria`、`close --criteria/--note` 都在全文上工作，不需要 `--replace-archived-criteria`。关单理由和短判据不动。
- **规则只在 `shortenRow`**（`src/closed-record.ts`），只看一行，不碰附录；还原在展开记录时。迁移仍是 `compact --closed-records` 一条命令。
- **`expunge` 接受区间**（`450-498`）：区间里不能搬的号点名留下，单独写出的号才拒绝整条命令。
- **提示变少。** W282 只由 `check` 报；旧导出文件不在不再报 W287。`check` 在能省 4 KiB 以上时打印迁移命令。
- **`sync --archive-lost`** 会把短文本改成“已丢失”，并点名要重写判据的号和随文件丢失的行。
- **代价。** 只看台账文件（例如 GitHub 渲染页）看不到长判据；伴档丢失时这些判据要从 git 找回。这是用户同意的取舍。
- **没做，留作以后判断**：`find` 仍会命中被改正过的旧判据，不标“已取代”；`list --closed` 不提示短文本的全文在哪；补备注、改判据仍要先 `reopen` 搬走的行。
- **教训。** `bun test -u` 会把整个快照文件重排；只替换变化的条目再提交。skill 有字数门禁（新建加关闭 8 KB、单行 1,000 字符），改文档后也要跑 `tests/tools` 与 `#224` 两项。
- **审阅与门禁。** 规格审阅 14 条、实现审阅 3 条、新用户试用 8 条，处置在规格第 8、9 节。全量 3,838 过／3 跳过；win32 策略模拟、增长门禁、打包门禁通过；黄金重录 424 例（多为两句回执文案），Node 24／22 各 8,644/8,644，[审计](../superpowers/audits/2026-12-24-round33-summary.md)。真实台账副本 63 条逐一重开，与旧构建一致。
- **批量 `close` 慢**已在第三十四轮解决。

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
