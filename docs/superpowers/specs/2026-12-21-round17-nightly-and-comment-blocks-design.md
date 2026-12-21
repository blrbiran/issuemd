# 第十七轮：去掉走不通的退役流水线；行首注释是一个 HTML 块

日期：2026-12-21。测试者台账本轮没有新条目（#445–#447 待复测）。本轮两件事都来自内部：nightly 连红三晚、交接文档里记着的遮挡缺口。

## 1. Nightly 与测试退役流水线

### 1.1 事实（均已查证）

- nightly（`schedule`/`workflow_dispatch`）自 12-18 起连续失败：`golden-mutation-check.mjs` 的对照报 `control: the test run exited 1, not 0`。
- 直接原因：`golden-retire.mjs --all --list` 的可退役测试从 12-17 的 9 个变成 0 个；空列表下 `bun test` 不带文件 = 在快照里跑全量（覆盖率那一步从 1.6 s 变 102 s，在 170 个模块上生成 265 个变异），对照以 1 退出。
- 本质原因：这条流水线已经走不通。
  1. 12-16 起语料是整理过的文本语料（`loadCorpus().curated === true`）；`golden-mutation-check --approve-out` 明确拒绝「整理过的回放授权删测试」，`golden-retire --apply-approved` 只认这份批准。所以无论跑出什么，都不可能退役任何测试。
  2. 候选按 `测试文件:行号` 匹配语料里的调用点；语料冻结后测试一改行号就漂，「call site not in corpus」只增不减（3,450 → 5,068），候选会稳定在 0。
  3. 即使跑通，这一步只会因「缺口」失败，而 0 个候选不可能有缺口；语料盲点只打印、不失败。它每晚花掉 runner 时间，不检查任何东西。
  4. 它排在 `growth-gate --rounds 5` 之前，失败使增长门禁三晚没跑：这是真正的损失。
- 失败三天没人发现：推送后的核对只看 push 触发的 run。

### 1.2 决定：删除退役的判定与证明工具，保留语料的录制、回放与历史退役记录

删除（工具与它们自己的测试、夹具）：

| 删除 | 作用 |
|---|---|
| `scripts/golden-retire.mjs` | 判定哪些测试可退役、`--apply-approved` 删测试 |
| `scripts/golden-mutation-check.mjs` | 用变异证明语料覆盖可退役测试，写批准 |
| `scripts/golden-mutants.mjs` | 变异的生成与定位（只被上两者与批准用） |
| `scripts/golden-approval.mjs` | 批准文件的格式与判定 |
| `scripts/build.mjs --from` | 只给 mutation-check 的逐变异构建用 |
| `golden-lib.mjs` 的 `dateKeepers`/`dateReasons`/`staleToken` | 只被 `golden-retire` 读 |
| `mergeHarvest` 产出的 `retiredLive`、`sourcesStale` | 只被 `golden-retire` 读（前者把已退役用例归给活测试，后者让它在部分采集后拒绝判定） |
| `tests/tools/golden-approval.test.ts`、`tests/golden-retire-*.fixture.ts`、`golden-tools.test.ts` 中对应的 describe/test | 上述工具的测试 |
| `ci.yml` nightly 的 mutation check 一步 | — |

保留：`golden.mjs`（harvest/record/verify/audit/sources，含 `record --rebless-retired`）、`golden-lib`/`golden-corpus`/`golden-normalize`/`golden-replay`/`golden-curate`/`golden-worker`、`test-ranges.mjs`（`golden.mjs --source` 与 `sources` 用）、`scripts/retirements.json`（历史退役记录：`--rebless-retired` 与 harvest 的冻结规则读它）、`scripts/retirement-probe.mjs`（核对历史退役的替代测试仍能抓到各自的变异——对已经发生的退役仍有意义；它不依赖被删的模块）、`scripts/test-layout*.mjs/json`（一次性迁移审计，按 git 修订读，不看当前树）。

语料（`golden/corpus/*`）一个字节不改：`meta.json` 里已有的 `retiredLive` 留着，没人读；下一次 harvest 自然不再写它，届时随那次语料变更一起审。

**换来**：nightly 重新只做有用的事（全量测试 + 5 轮增长门禁）；Windows 上偶发超时的 `--only with an unknown id` 测试随工具消失；脚本少约 1,800 行、测试少约 1,000 行，全量套件 CPU 少约 10 s；以后改语料格式少维护一整套没人用的工具。

**代价**：失去「用语料证明测试可删」的能力。整理过的语料本来就禁止它；要恢复必须先回到采集语料，那时从 git 历史取回工具即可（删除提交的说明里写明）。#319（退役常规流水线，测试者台账「延后」）随之不再有对象。

**不选**：只让空列表无操作（A）。它让一个永远空转的步骤变绿，代码与每晚的成本都留着。

### 1.3 流程补漏

交接文档的基线命令加 `gh run list --workflow ci.yml --event schedule --limit 1`；推送后的 CI 核对除 push run 外，看最近一次 nightly（或手动 `gh workflow run ci.yml` 触发一次）。

## 2. 行首注释是一个 HTML 块（遮挡缺口）

### 2.1 事实

CommonMark：以 `<!--` 开头（缩进 ≤ 3）的行开始一个第 2 类 HTML 块，到含 `-->` 的行结束；块里的一切（含同行 `-->` 之后的文字）是原始 HTML，不是段落。第 7 类开头（单独的标签、自定义元素）不能打断段落，但可以紧跟在 HTML 块之后开始新块。

现状两处跟踪「上一行是不是段落文字」（`paragraph`），都把单行完整注释当成了段落：

- `ledger.ts` 的 `markdownBlockMasks`（附录/整本台账的遮挡）：`## Appendix` / 空行 / `<!-- c -->` / `<foo-bar>` / `### H`，`### H` 没被遮住（rawHtml `00010`，应为 `00011`）。去掉注释行或加空行就对了。原因：完整注释行不进注释状态，`htmlBlockStart` 不认第 2 类，于是该行按段落文字记。
- `scan.ts` 的 `walkBody`（正文可见性）：注释行只有注释时被当作隐藏行、`paragraph=false`，碰巧对；`<!-- c --> tail` 这种 `-->` 后还有文字的行记为段落文字，下一行的 `<foo-bar>` 不开块，其后的 `**根因**` 仍当作可见标签（应被遮住）。

### 2.2 决定

`scan.ts` 新增唯一判断 `startsCommentBlock(line)`：缩进 ≤ 3 的 `<!--` 开头（不检查代码与转义：行首的 `<!--` 不可能在行内代码里，被反斜杠转义的是 `\<!--`，不以 `<` 开头）。两个遍历在「不在注释、不在原始 HTML 块、不在围栏」的行上，凡 `startsCommentBlock` 为真，该行之后 `paragraph = false`。遮挡与文字的其余规则不变（`-->` 之后的文字仍按现状算可见文字——它在渲染里确实可见，只是不是 Markdown 段落）。

只改段落状态，不改任何遮挡/注释掩码本身，所以影响面限于「注释行之后紧跟第 7 类开头」这一种排列。黄金逐例审计；预计变化极少或为零。

**不选**：换成 CommonMark 解析库。包没有运行时依赖，且遮挡需要按原始行号精确映射；缺口是一个状态位的遗漏，不是模型错误。

## 3. 测试

- 1：删除后 `npm test` 全绿；`golden verify` 9,346 全绿；`retirement-probe --self-test` 仍可运行；`ci.yml` nightly 去掉该步；`tsc -p tsconfig.test.json` 无悬空 import。
- 2：先写失败测试（两处遍历各一：`archiveMasks` 与 `bodyVisibility`，以及经 CLI 的 `check` 一例：附录里 `<!-- c -->` 紧跟 `<foo-bar>` 遮住结构 H3 时报 W292/W262），再改。
