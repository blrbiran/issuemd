# issuemd 交接文档

最近更新：2026-12-29（第三十八轮）。本文留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧待办和参考章节见 [history.md](history.md)。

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
2. **第三十八轮已合入本地 `main`，推送待用户手工执行。** 本轮虽然有推送授权，自动权限模式仍拦截了 `git push origin main`；远端未更新，不重试或绕过。手工推送后按实际提交核对 `test`（含 Linux 增长）、`windows`、`node-min`。以后每轮推送仍须独立授权。
3. **测试者反馈由用户转发。** 建议复测 #519、#528 后更新状态。原台账只读；本地只通过 stdin 对比新旧读取。
4. **不做**：让写命令直接改伴档里的行（仍给出 `reopen` 命令）；一次 `show` 多个号；重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#319、#371、#328、#445；跨 Markdown 块的 HTML 标签配对（#519 只保护已有字面块模型）；长文件名用哈希派生锁名；归档头转义；把几个前言标记合成一种新格式；`find` 标“已取代”或去重；让 `check` 自动 `git add`；把旧导出文件导入伴档；完整 CommonMark；原生 Windows 归档写入。

伴档不在这里是正常情况，不是待办：用户通常不从测试者那边复制伴档。不要为此去找、恢复伴档，也不要跑 `sync --archive-lost`。要测伴档就自己建台账和伴档，不要拿测试者的文件。第三十八轮开始时，测试者台账仅 #528 未决。

## 先检查小节切口，再读伴档（第三十八轮）

[规格及审阅处置](../superpowers/specs/2026-12-29-round38-section-ranges-design.md)、[计划](../superpowers/plans/2026-12-29-round38-section-ranges.md)、[黄金审计](../superpowers/audits/2026-12-29-round38-summary.md)。

- **#519：写入不能切断字面块。** 删除、外移、`compact --section` 保留原标题和 `--occurrence` 选择，拒绝从 HTML 块或注释内部切割。外移也检查保留标题后真正要搬的载荷起点；标题自己开启注释时，删完整块可以，留下开头再搬走结尾不行。正常读取、已有帧格式和完整独立块不变。恢复保留可归属的旧指针，拒绝影响保留行、改变小节结构或在 EOF 留下开着的块。`read --archived` 仍可查看历史内容。
- **伴档按需。** 不合法的源切口和外移空操作在读伴档字节与摘要之前结束。成功外移仍绑定伴档及锁门禁；旧安全预演和旧空操作可应用，旧不安全预演在应用时拒绝不写。
- **#528：对齐文档与声明。** 空 `list` 成功返回，不改行为；缺档诊断和关闭记录读不到的字段按当前实现说明，`QueryResult` 只写通用契约。测试者台账未改；stdin 下 `check --strict --json`、开放 `list`、`show 528` 与上轮结果逐字节相同。带路径的副本复测被自动权限拦截，未进行。
- **门禁。** 规格与实现各做独立审阅，处置见规格。最终全量 3,983 过／3 跳过，另有 4 个脚本测试过；win32 策略模拟 3,130 过／856 跳过；类型、声明门禁、离线打包与消费者校验通过。审计重录 6 例空操作预演（双平台为 12 处），未改案例和输入；最终黄金在 Node 24 与 Node 22 各通过 8,644/8,644。本地负载高，不跑计时增长门禁；由推送后的 Linux `test` 执行，原生 Windows 看 `windows`。全量与黄金分开跑；定时任务另外核对。

## 按请求读伴档，按证据处理编号（第三十七轮）

[规格与审阅处置](../superpowers/specs/2026-12-28-round37-archive-reads-design.md)、[计划](../superpowers/plans/2026-12-28-round37-archive-reads.md)、[黄金审计](../superpowers/audits/2026-12-28-round37-summary.md)。

- **`show` 与 `list --with-body` 按请求读伴档**（#531、#534、#535）。无外移依赖的开放读取不打开伴档；需要时一次顺扫验证，只加载所选载荷。记录根帧不明就不猜成员。用 `check` 查看完整伴档诊断、未认领帧、W282 和恢复线索。旧格式仍能读，伴档不在是 W294，真实损坏仍给 W277/W278。
- **把散文引用移出正文不改变占号**（#527）。`check`、跳号与退休共用编号证据，W271 标伴档来源。`#8b` 的散文引用不替裸号 `8` 占位；未验证历史不提供肯定的处置建议。默认写入目的地和显式回填保护不改。
- **批量关闭按输入顺序写每条的帧组**（#533），不重排旧帧。真实单号序列、快慢批量差分分别验证，关闭种子 1–2000 通过。
- **提示及文档**（#526、#528–#530、#532、#536–#538）：旧记录和外移命令改用统一缺档说法；补技能索引和帮助。`list.issueCount` 仍是实际可读匹配编号数，`counts.closed` 另含已知不可读搬走行；不为同一次调用加新字段。
- **门禁。** 全量 3,964 过／3 跳过，另有 4 个脚本测试过；win32 策略模拟 3,115 过／852 跳过；类型和离线打包、消费者门禁通过。黄金逐例审计后重录 42 例，Node 24 和 Node 22 的回放各 8,644/8,644；案例和输入未改。测试者台账副本无伴档，`check --strict` 通过，开放列表仍是 13 条；原件未改。本机负载高，本地不跑计时增长门禁，由 Linux CI 跑。用户手工推送后，第三十七轮实际提交的 `test`（含 Linux 增长）、原生 `windows`、`node-min` 均通过。定时 CI 是另一条运行。
- **量测与限制。** 8.9 MB 自建伴档，普通开放 `show` / `list --open --with-body` 从整档读降至 0 B，单次样本 RSS 112／115 → 63／63 MiB；单个关项保留整档顺扫，另加载 2 帧，样本 RSS 150 → 112 MiB。没有持久索引；一次列出全部归档正文时，输出本身可能很大，不在本轮换 JSON 交付方式。普通 `list` 需要搬走行时保留原读路径。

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
