# issuemd 交接文档

最近更新：2026-12-26（第三十六轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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

`main` 在 `0.2.0-rc.1` 之后继续开发，暂不发版；npm 上 `latest` 是 `0.1.0`，`next` 是 `0.2.0-rc.1`。已关闭项的正文、长判据和备注放在伴档 `<stem>.archive.md` 里，表里只留一行；伴档不在时留在附录；整行也可以搬走，读取方式不变。发布流程见 [releasing.md](../releasing.md)：推 `v*` tag → 完整 CI → 打包并验证 → 等 `npm` 环境批准 → 发布同一个文件。

- 本地合入与全局 CLI：分支快进合入 `main` 后运行 `npm run build`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才用新代码。测试者台账保持只读。
- 远端：默认由用户手工推送，除非当轮明确授权。推送后按实际 SHA 核对 `test`、`windows`、`node-min` 三个 job；定时任务另查。

## 等人的事（当前）

1. **发版由用户决定。** 用户 2026-12-24：不要频繁打 tag、发版本，做稳定了再考虑。每轮只合入 `main`，CHANGELOG 继续累积在 `0.2.0 — unreleased (draft)`，不升版本号。`main` 的 `package.json` 仍写 `0.2.0-rc.1`，内容已比已发布的 rc.1 新。
2. **推送授权只限第三十六轮**，下一轮重新问。
3. **不做**：让写命令直接改伴档里的行（仍给出 `reopen` 命令）；一次 `show` 多个号；重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#319、#371、#328、#445、#519；长文件名用哈希派生锁名；归档头转义；把几个前言标记合成一种新格式；`find` 标“已取代”或去重；让 `check` 自动 `git add`；把旧导出文件导入伴档；完整 CommonMark；原生 Windows 归档写入。

伴档不在这里是正常情况，不是待办：用户通常不从测试者那边复制伴档。不要为此去找、恢复伴档，也不要跑 `sync --archive-lost`。要测伴档就自己建台账和伴档，不要拿测试者的文件。测试者台账只读，第三十六轮开始时 0 条未决。

## 伴档不在，不等于坏了（第三十六轮）

[规格](../superpowers/specs/2026-12-26-round36-absent-companion-design.md)（第 8 节是审阅处置）、[计划](../superpowers/plans/2026-12-26-round36-absent-companion.md)、[审计](../superpowers/audits/2026-12-26-round36-summary.md)。

- **缺伴档时 `close` 直接成功。** 正文、多行判据和备注留在附录，不新建伴档。唯一判断是 `src/archive-destination.ts` 的 `staysInLedger`。要读旧内容或明确要求写伴档的命令仍拒绝；伴档在但损坏仍拒绝，`Choose:` 只列真能成功的选项。
- **“不在”报 W294（advisory），`--strict` 通过。** 仍报 W278 的情况：git 还跟踪着这个文件（给恢复命令），同目录有内容齐全的改名伴档（给复制提示），伴档在但缺帧或损坏。说法只在 `src/absent-companion.ts`。
- **输出不再推荐 `sync --archive-lost`**，命令保留，只在帮助和文档里说明。
- **空的 `list` 退出码是 0**（原 1）。
- **接受的限制**：没进 git 的伴档真丢了，也只有 W294 提示。缺伴档时批量关闭逐条规划附录，300 条约 24 秒（有伴档 1.2 秒）。作废编号（`--expunged`、`--skipped`）仍要伴档在场。
- **审阅与门禁。** 规格审阅 7 条、实现审阅 6 条，都已处置（规格第 8、9 节）。全量 3,946 过／3 跳过；win32 模拟无失败；差分种子 1–2000 通过；增长、打包门禁通过；黄金重录 108 例后 8,644/8,644；测试者台账的副本（无伴档）`check --strict` 与 `close` 都成功，原文件未动。
- **教训。** 全量测试与黄金回放同时跑会让子进程撞上 5 秒超时，看起来像随机失败；这两项分开跑。`bun test -u` 会重排快照文件，提交前恢复原顺序，否则真正的改动埋在几千行里。

## 同一件事只在一处判断（第三十五轮）

测试者 22 条未决里的多数是同一类问题：一条规则写了几份，彼此不一致。本轮按“一处规则”改设计，不逐条打补丁。[规格](../superpowers/specs/2026-12-26-round35-one-place-design.md)（第 5 节是审阅处置）、[计划](../superpowers/plans/2026-12-26-round35-one-place.md)、[审计](../superpowers/audits/2026-12-26-round35-summary.md)。`src` 净减约 450 行。

- **删掉 `<伴档>.idx`（#512、#518）。** 第三十一轮后它已不划算；删除后 23 MB 伴档的 `counts` 反而更快（398 → 274 ms）。残留的 `.idx` 文件不再读写，可以手工删。
- **命令行只解析一次（#502、#507、#511、#524）。** `src/cli-args.ts` 解析，`src/typed-ids.ts` 是命令行编号的唯一读取处：前导零、空项一律 exit 2。
- **台账的路径和名字（#510、#513、#516、#521、#522）。** `src/ledger-target.ts`。不能当台账的名字在预演时就拒绝；链接一律先取真实文件。234 字节以上的文件名不再可写（锁的派生名放不下）。
- **`list --status` 两张表都找（#506）。** JSON 的 `table` 因此是 `"all"`；`--open`、`--closed` 只缩小范围。
- **搬走的行在哪（#500、#501、#525）。** `findMovedRow`：表 → `archived-rows` → 伴档里唯一的行帧。伴档有损坏或有几种内容时不猜。丢了的标记由下一次 `expunge` 或 `reopen` 补回。
- **小修**：#499、#504、#505、#514、#515、#517。
- **与批准方案不同的两处**（规格审阅用实验推翻）：`expunged` 与 `archived-rows` 不一致仍是 E133，否则丢号后会重发旧编号；行帧取“唯一的”而不是“最后的”，因为相同的帧会被复用，最后一个可能是旧行。
- **接受的限制**：标记丢失期间 `list`、`counts`、依赖视图与 `find` 的 `table` 不读伴档。
- **审阅与门禁。** 规格审阅与实现审阅各一次；实现审阅 5 条全部先写失败测试再修，其中两条严重：当前行帧损坏时把旧行当成唯一的行；`compact` 丢掉旧导出的最后线索。全量 3,921 过／3 跳过；win32 模拟 3,100 过；增长、打包门禁通过；黄金重录 41 例后 8,644/8,644；真实台账副本的读取结果与旧构建一致，只有一句提示文案不同。
- **教训。** “只有一个候选”只有在来源完整时才算证明；过滤后的视图只能用来读，拿它重写文件会丢数据。合并几处正则时要连标志一起核对（`s` 标志丢过一次，由旧测试抓到）。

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
