# issuemd 交接文档

最近更新：2026-12-18。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第九轮时仍是 0.1.0）
> ```

## 一句话现状

`issuemd` 开发线版本 `0.2.0`（未发 npm）。#385 的关闭记录（每个已关闭 id 一条 `kind=record` 指针）已默认启用，旧写者并存时有 W278 与 `compact --closed-records` 合并出口。可由开发侧独立完成的工作已清空；剩下的都在等人（见下节）。全局 `issuemd` 是 node 24 下 npm link 到本仓库 `dist/`，合入 `main` 后 `npm run build` 即更新。

## 等人的事（当前）

1. 测试者在有伴档的真实台账上跑 `issuemd compact FILE --closed-records --dry-run`，确认后应用；迁移前先把所有写者升级到新版。
2. 测试者复测 #387/#389/#390/#392、提示统一、#188 改判、旧写者合并与默认关单后改判据，并自己更新台账状态（我们只读，不代改）。
3. 发 npm 版：等第 1 条通过后由 owner 决定。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。
5. 开放 PR #1（外部贡献者，只改主页文档）：原生 Windows 失败源于它基于修复前的 main，rebase 即可。

## 本轮整理（2026-12-18 再续）

- handoff 从 275 KB 精简到约 17 KB：较早的各节逐字移到 `history.md`（逐行核对无遗漏，相对链接全部有效）。
- 本地分支清理：45 个已合入 `main` 的本地分支用 `git branch -d` 删除；另两个未合入的 `feat/dogfood-write-safety-batch`、`backup/write-safety-unpublished-fixtures`（同指 `5ee35ad`，独有提交 `1e0c13d` 的 src/tests 与 main 上的 `bc406b0` 相同，只多误提交的夹具文件）经 owner 同意用 `-D` 删除，需要时可从 `5ee35ad` 找回。远端分支未动。
- 仓库根下历史构建目录已清到 3 个（见最新一节）。
- **Node 下限与依赖（owner 2026-12-18 决定）。** Node 20 已于 2026-04 停止维护，而 CI 只测 Node 24，`engines >=20` 是没人守的承诺。0.2.0 未发版，借此把 `engines` 提到 `>=22`，esbuild 打包目标改 `node22`，`@types/node` 升到 22.20.8；CI 新增 `node-min` job，在 Node 22 上构建并回放黄金语料。描述已发布 0.1.0 的文字（Node 20+）保留不改。esbuild 0.25.12 → 0.28.2；TypeScript 7 按决定暂不升（重写版，等生态稳定、有实际需要再单独做）。验证：typecheck、全量 3,601/5/0、win32 模拟 0 失败、黄金在 Node 20/22/24 上都是 9,346/9,346（升级前 20 也通过）、增长门禁对上一版 main 构建全过。本地 npm 11 会提示 esbuild 的 postinstall 未获批准；它只校验二进制，不运行也能用。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 关闭记录：旧写者并存合并与判据修正（2026-12-18 续，最新）

- **接手入口。** 本轮在 `session/record-coexist-20261218` 开发，已快进合入本地 `main` 并删除分支，经 owner 本轮同意已推送 `origin main`（推送仍属手动，每轮单独授权）。现查 `git status -sb`、`git log --oneline -12`、`git rev-list --left-right --count origin/main...main`。合入后构建 `.dist-record-merge-main-20261218`（`node .dist-record-merge-main-20261218/bin/issuemd.js`，`--version` 显示源提交且 clean）；npm 包未发，版本仍 `0.2.0`；全局 `issuemd`（node 24 下 npm link 到仓库 `dist/`）已按 owner 决定用 `npm run build` 从干净 main 重建，`issuemd --version` 显示源提交且 clean。
- **旧写者与记录并存（新）。** 实测旧构建（`.dist-diagnostics-main-20261217`）读新台账：`check` 把 `kind=record` 帧报为未知 kind 的 W277 并提示升级；`close --note` 把复核写进附录且重用记录里已有的 key（如 1.1）。此前新版 `show` 说「复核记录不完整，请运行 check」而 `check` 0 警告，`close --note`/`reopen` 以不透明的 W273 拒绝、没有出口。现在：`check` 对该 id 报 W278 并给合并命令；在展开形态上规划的写入（`expandForPlanning`）exit 3 并给同一命令；`show` 告警，JSON 给 `closeNotesComplete: false`、`recordNeedsMerge: true`；`compact FILE --closed-records [--ids ID]` 负责合并：展开记录，把该 id 的内联复核按文件顺序改编号到已占用最大 key 之后（`supersedes` 随之映射，未撞号不改），改编号读回自证后再收拢成新记录，报告 `renumbered: [{id, from, to}]`。代码在 `src/closed-record.ts` 的 `recordsWithLegacyAttachments`/`mergeRecord`/`renumberLaterNotes`；测试 `tests/close/closed-record-coexist.test.ts`。
- **记录里的判据成员（回归修复）。** 默认关闭把条目记录收进单元格不变的 `kind=criteria` 帧。此前 `show`/`list --with-body` 从不读它（条目只是碰巧与正文一致）；`criteria`/`close ID --criteria` 改判据时被要求 `--replace-archived-criteria`，还误称会产生孤儿帧，正好挡住 #188 改判后的用法。现在 `closedCriteriaSource` 在帧的单元格等于当前单元格时用帧里的条目（`recordInArchive`）；改写这样的单元格不需要标志，旧帧当过期条目记录丢弃（以帧单元格等于行单元格为证；手工删掉 `（全文已外移）` 的旧外移单元格仍需标志）；`criteria --criteria-file 列表` 对已关闭项按列表项记录条目边界。
- **expunge 后的 W279。** `frameIssueId` 认 `kind=record`，已 expunge 的 id 的记录帧按历史处理，不再报 W279（旧形态本来就不报）。
- **独立审阅。** 审阅 6e0cbc1/b731ae7：2 个 IMPORTANT（旧外移单元格被手工去后缀时绕过标志；并存台账 `show` 静默显示空历史）已修并加回归测试；改编号缺独立证明已补自证。未改：手工编辑让内联复核 supersedes 一个同时是记录 key 与内联 key 的键时，会映射到内联的新 key（旧写者产生不了这种状态）；缺伴档的并存台账一行可能出两条 W278（只影响观感）。
- **性能（决定不再优化）。** `close --dry-run` 在 17,600 项上约 3.2 s，旧附录形态约 2.2 s（1.4×，阈值 1.5×）。多出的约 0.9 s 全在收拢时的几次整本解析（初次解析、判据搬移后重解析、展开自证两次、门禁判旧形态一次），与台账大小成正比；真实台账（100–200 KB）只多几十毫秒。要消掉得让 close 直接产出记录形态并重写自证，风险大于收益。增长门禁对上一版 main 构建全过。
- **验证（合入后 main）。** typecheck；全量 **3,598 过 / 5 跳过 / 0 失败**；win32 模拟 **2,894 / 699 / 0**；黄金 **9,346/9,346**（无期望变化、无重录）；增长门禁 PASS。真实台账只读副本的收拢自证结果不变（cafe 120/121、−24.6%，唯一跳过的 #331 是「并入」状态，单元格按设计视为并入指针；issuemd 92/115、−22.6%），原文件 SHA 未变。
- **owner 本轮决定（2026-12-18）与落实。** ① 推送：已推。② 发版与全局链接：先只重链接、不发版——已重建 `dist/`；发版仍等测试者在有伴档的台账上跑完迁移预演。③ `.idx`：保持在台账旁，只加提示——`check` 发现 `<stem>.archive.md.idx` 被 git 跟踪时加一条 note（不是 warning，不影响退出码和 `--strict`；`--json` 在 `notes`），给出 `git rm --cached` 命令并建议加 `.gitignore`；只有该文件存在才调用 git（`src/archive-index-tracked.ts`，测试 `tests/check/archive-index-tracked.test.ts`），spec §7.2a 与 compaction 参考已写明。④ 第二阶段退役旧整理命令仍等真实台账迁移完。
- **原生 Windows CI 更正。** 上一轮的推送（run 50227949668）原生 Windows job 实际是失败的，当时报成了全绿：`tests/cli/ledger-argument.test.ts`（源码守卫用了 URL pathname `/D:/…`；夹具文件名含 Windows 不允许的 `"`）与 `tests/read/find-dash.test.ts`（把打印出的、带单引号的 Windows 临时路径原样当参数）。本轮已修测试，推送后 CI（含原生 Windows）全绿。以后报 CI 结果要用 `gh run view RUN --json jobs` 看每个 job，不只看 test job。
- **续：缺伴档时不建议必败的合并（新）。** 审阅留下的「缺伴档的并存台账一行出两条 W278」已修：伴档缺失或读不了时，`check` 只报缺档那条 W278（给恢复/adopt/`--archive-lost` 出口），不再同时给 `compact --closed-records` 合并命令；对该 id 的写入（`expandForPlanning`）也先判记录能否读，读不了就给缺档拒绝，能读才给合并建议。回归测试在 `tests/close/closed-record-coexist.test.ts`。全量 **3,601 过 / 5 跳过 / 0 失败**，黄金 **9,346/9,346**。owner 同意后已推送。
- **清理与旁注。** 经 owner 同意，仓库根下 93 个历史构建目录 `.dist-*`（约 780 MB）已移到 macOS 废纸篓，只留本节引用的 `.dist-record-merge-main-20261218`、`.dist-closed-record-main-20261218`（增长门禁基线）、`.dist-diagnostics-main-20261217`（旧写者实测）；`.dist-test` 由 `npm test` 重建。开放 PR #1（外部贡献者，仅改主页文档）上的原生 Windows 失败来自它基于修复前的 main，rebase 到当前 main 即可，与其改动无关；未代为操作。测试者台账工作区有测试者未提交的改动（#304/#386/#388/#391 已关、新增 #392 等），均已在前几轮处理，只读未动。
- **测试者侧。** 上一轮列的复测与迁移预演不变；另请在迁移前确认所有写者都已升级。若已有旧版写过有记录的台账，`check` 会报 W278 并给出合并命令。

## 关闭记录指针、提示统一与 #188 改判（2026-12-18，历史）

- **接手入口。** 本轮在 `session/guidance-closed-record-20261218` 开发，已快进合入本地 `main` 并经用户临时授权推送 `origin main`；现查 `git status -sb`、`git log --oneline -16`、`git rev-list --left-right --count origin/main...main`，CI 用 `gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"` 查实际推送提交，不沿用旧运行。合入后构建 `.dist-closed-record-main-20261218`（`node .dist-closed-record-main-20261218/bin/issuemd.js`）；全局 PATH 链接与 npm 包未更新，版本仍 `0.2.0`。设计见[独审规格](../superpowers/specs/2026-12-18-closed-record-design.md)与[计划](../superpowers/plans/2026-12-18-closed-record.md)。
- **提示统一（A/B）。** 所有运行时建议命令里的台账参数只在 `run()` 末尾渲染一次（`LEDGER` 占位，`src/cli-text.ts`）：stdout/stderr/meta/`find` 流式块共用同一渲染，JSON 转义，stdin `-` 与含控制字符的路径仍写 `FILE`，前导 `-` 加 `./`；执行器拒绝把占位写进台账或归档。约 50 处 `FILE`/真实路径/重复 quoting 改为占位，英文词表用台账实际判据标签。持久化文本（指针标签、guide、adopt 报告）保持 `FILE`。`tests/cli/ledger-argument.test.ts` 有源码守卫与行为测试。
- **#385 关闭记录（新格式，默认启用）。** 关闭的单 id 行的全部附录附件（正文备份指针、判据指针、判据条目记录、关闭复核记录与指针块）收成归档里一个 `kind=record` 帧；闭表行判据单元格末尾一个隐藏注释 `<!-- issuemd:archived kind=record key=ID sha256=… -->`，附录不再有该 id 的任何行。`close`（单条/批量）在旧形态上规划后收拢；`close --note`、`prune`、`reopen`、`expunge` 与对已关闭项的 `criteria` 在「记录展开」的旧形态上规划（`src/write/record-source.ts` 的 `planOnLegacyForm`），门禁 `judged` 选项让历史证明判旧形态、错误检查判实际写入；收拢与展开逐行自证（`collapseProblem`），证不出就保留旧形态。`show`/`list --with-body` 展开后读，读不到记录时告警并给 `recordUnavailable`。Windows（不写伴档）展开回旧形态。`sync --archive-lost` 把行指针改成 `kind=record` 丢失记录，reopen 重建骨架。迁移动词 `compact FILE --closed-records [--ids LIST] (--dry-run | --if-plan TOKEN)`：不能收拢的 id 跳过并列出（`--ids` 显式选中则整次拒绝），重复运行 `(no changes)`。删除了从未启用的 closed-catalog 实验（约 −2.7k 行）。
- **#188 改判（Q3）。** `close ID --criteria TEXT` 对开放项不再要求 `--status`，用默认关闭状态；`criteria` 动词可改已关闭项的单元格（列表项以 `；` 连接），条目编辑仍只限开放项；已外移判据仍须 `--replace-archived-criteria`（`criteria` 也接受此参数）。
- **独立审阅。** 规格审阅的 BLOCKER/IMPORTANT 已并入规格。实现审阅的 3 个高危已修：旧式 `--criteria-to-archive` 与 criteria manifest 对记录行改为 no-op（原会切断行指针）；`show` 缺归档时不再显示为空历史；删去「行无指针而归档有记录 → W278」及迁移补回指针（reopen 后 `--drop-body` 再关会误报并复活已删正文）。未追的 PLAUSIBLE：旧形态指针与记录同 id 并存时展开会重复（收拢会跳过，不丢数据）；内层计划候选等于展开视图时可能追加同字节记录帧（帧复用，未触发）。
- **已知限制。** 旧版 issuemd 写者看不见记录；旧写者改写判据单元格会丢行指针，记录帧成为检测不到的历史（id 仍在表里时记录帧免 W279），所以先升级所有写者再迁移。对记录行的拒绝信息若带行号，按展开视图计（信息末尾有说明）。对记录行不能再用 `--criteria-to-archive` 缩短长单元格。
- **真实台账（只读副本）。** issuemd/cafe dogfood 台账本机没有伴档，迁移按设计 exit 3（缺伴档不新建）。直接对副本跑收拢自证：cafe 121 个闭项中 120 个可收拢、体积 −24.6%；issuemd 115 个中 92 个（其余无附件）、−22.6%；唯一跳过 cafe #331（单元格被识别为并入指针）。原文件 SHA 未变。
- **验证。** typecheck；macOS 全量 **3,589 过 / 5 跳过 / 0 失败**；win32 策略模拟 **2,894 / 690 / 0**（非原生 CI）；黄金 **9,346/9,346**。黄金迁移：2,108 例（含 854 个退役例）期望变化，`cases.jsonl`/`inputs.jsonl` 字节不变；双构建审计（旧 main 构建 vs 新构建、关闭记录关掉、台账参数归一）1,599 例逐字相同，其余 509（win32 503）只是预期文案变化，外加 22 个 2→0 退出码，恰为 #188 与 closed criteria；退役例无法再 harvest，`observed` 设为审计过的新期望，登记表不变（提交说明有细节）。增长门禁对旧构建：`close-dry` 17,600 项 3.1 s vs 2.2 s（1.4×，阈值 1.5×），其余三项持平。
- **必须等人的事。** ① 测试者在有伴档的真实台账上跑 `issuemd compact FILE --closed-records --dry-run`，确认后再应用，并先升级所有写者。② 测试者复测 #387/#389/#390/#392、本轮提示统一与 #188 改判。③ 发版与全局重链接由 owner 决定。④ 第二阶段（退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274）等真实台账迁移完再做。⑤ 旁注：`.idx` 被提交进仓库会带来合并冲突，未处理。
- **分诊意见。** #385 按新设计交付（#328 并入）；#320/#370/#285/#377/#349 维持不做；测试者台账未写。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
