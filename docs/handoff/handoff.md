# issuemd 交接文档

最近更新：2026-12-29（第三十七轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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
2. **第三十七轮的本地 `main` 已合入并重建，尚未推送。** 用户授权了本轮推送，但自动权限模式拦截了 `git push origin main`，没有更新远端；不要重试或绕过。由用户在当前仓库手工推送，再按最终提交核对 CI 的 `test`、`windows`、`node-min`。后续轮次推送授权仍须独立取得。测试者反馈由用户转发复测，原台账本轮不改。
3. **不做**：让写命令直接改伴档里的行（仍给出 `reopen` 命令）；一次 `show` 多个号；重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#319、#371、#328、#445、#519；长文件名用哈希派生锁名；归档头转义；把几个前言标记合成一种新格式；`find` 标“已取代”或去重；让 `check` 自动 `git add`；把旧导出文件导入伴档；完整 CommonMark；原生 Windows 归档写入。

伴档不在这里是正常情况，不是待办：用户通常不从测试者那边复制伴档。不要为此去找、恢复伴档，也不要跑 `sync --archive-lost`。要测伴档就自己建台账和伴档，不要拿测试者的文件。测试者台账只读，第三十七轮开始时 13 条未决（#526–#538）。

## 按请求读伴档，按证据处理编号（第三十七轮）

[规格与审阅处置](../superpowers/specs/2026-12-28-round37-archive-reads-design.md)、[计划](../superpowers/plans/2026-12-28-round37-archive-reads.md)、[黄金审计](../superpowers/audits/2026-12-28-round37-summary.md)。

- **`show` 与 `list --with-body` 按请求读伴档**（#531、#534、#535）。无外移依赖的开放读取不打开伴档；需要时一次顺扫验证，只加载所选载荷。记录根帧不明就不猜成员。用 `check` 查看完整伴档诊断、未认领帧、W282 和恢复线索。旧格式仍能读，伴档不在是 W294，真实损坏仍给 W277/W278。
- **把散文引用移出正文不改变占号**（#527）。`check`、跳号与退休共用编号证据，W271 标伴档来源。`#8b` 的散文引用不替裸号 `8` 占位；未验证历史不提供肯定的处置建议。默认写入目的地和显式回填保护不改。
- **批量关闭按输入顺序写每条的帧组**（#533），不重排旧帧。真实单号序列、快慢批量差分分别验证，关闭种子 1–2000 通过。
- **提示及文档**（#526、#528–#530、#532、#536–#538）：旧记录和外移命令改用统一缺档说法；补技能索引和帮助。`list.issueCount` 仍是实际可读匹配编号数，`counts.closed` 另含已知不可读搬走行；不为同一次调用加新字段。
- **门禁。** 全量 3,964 过／3 跳过，另有 4 个脚本测试过；win32 策略模拟 3,115 过／852 跳过；类型和离线打包、消费者门禁通过。黄金逐例审计后重录 42 例，Node 24 和 Node 22 的回放各 8,644/8,644；案例和输入未改。测试者台账副本无伴档，`check --strict` 通过，开放列表仍是 13 条；原件未改。本机负载高，本地不跑计时增长门禁，由 Linux CI 跑。最近定时 CI 的 `nightly`、`test`、`windows`、`node-min` 均通过，但仍是上一轮；本轮 CI 待推送。
- **量测与限制。** 8.9 MB 自建伴档，普通开放 `show` / `list --open --with-body` 从整档读降至 0 B，单次样本 RSS 112／115 → 63／63 MiB；单个关项保留整档顺扫，另加载 2 帧，样本 RSS 150 → 112 MiB。没有持久索引；一次列出全部归档正文时，输出本身可能很大，不在本轮换 JSON 交付方式。普通 `list` 需要搬走行时保留原读路径。

## 伴档不在，不等于坏了（第三十六轮）

[规格](../superpowers/specs/2026-12-26-round36-absent-companion-design.md)（第 8 节是审阅处置）、[计划](../superpowers/plans/2026-12-26-round36-absent-companion.md)、[审计](../superpowers/audits/2026-12-26-round36-summary.md)。

- **缺伴档时 `close` 直接成功。** 正文、多行判据和备注留在附录，不新建伴档。唯一判断是 `src/archive-destination.ts` 的 `staysInLedger`。要读旧内容或明确要求写伴档的命令仍拒绝；伴档在但损坏仍拒绝，`Choose:` 只列真能成功的选项。
- **“不在”报 W294（advisory），`--strict` 通过。** 仍报 W278 的情况：git 还跟踪着这个文件（给恢复命令），同目录有内容齐全的改名伴档（给复制提示），伴档在但缺帧或损坏。说法只在 `src/absent-companion.ts`。
- **输出不再推荐 `sync --archive-lost`**，命令保留，只在帮助和文档里说明。
- **空的 `list` 退出码是 0**（原 1）。
- **接受的限制**：没进 git 的伴档真丢了，也只有 W294 提示。缺伴档时批量关闭逐条规划附录，300 条约 24 秒（有伴档 1.2 秒）。作废编号（`--expunged`、`--skipped`）仍要伴档在场。
- **审阅与门禁。** 规格审阅 7 条、实现审阅 6 条，都已处置（规格第 8、9 节）。全量 3,946 过／3 跳过；win32 模拟无失败；差分种子 1–2000 通过；增长、打包门禁通过；黄金重录 108 例后 8,644/8,644；测试者台账的副本（无伴档）`check --strict` 与 `close` 都成功，原文件未动。
- **教训。** 全量测试与黄金回放同时跑会让子进程撞上 5 秒超时，看起来像随机失败；这两项分开跑。`bun test -u` 会重排快照文件，提交前恢复原顺序，否则真正的改动埋在几千行里。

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
