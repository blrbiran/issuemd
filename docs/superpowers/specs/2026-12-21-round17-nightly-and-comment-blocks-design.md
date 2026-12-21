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
| `golden-lib.mjs` 的 `dateKeepers`/`dateReasons`；`test-ranges.mjs` 的 `describeRanges` | 只被 `golden-retire` 读（`staleToken` 保留，见 §4） |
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

## 4. 规格审阅（独立子代理，2026-12-21）与处理

前提核实为真（整理过的语料拒绝批准；已退役用例另由 `golden.mjs record` 的「退役用例仍在」检查、`every retired case is still recorded` 测试与 `golden verify` 持续守护，删工具不丢防护）。

- **阻断 1：`staleToken` 不能删**（`chooseTokenMode` 在 record 里调用它）。接受：保留，只去掉对 golden-retire 的注释引用；对应测试保留。§1.2 表格中的 `staleToken` 作废。
- **重要 2：多行行首注释的闭合行带尾巴文字**（`<!-- a` / `b --> tail` / `<foo-bar>`）同样漏遮；两处遍历不一致。接受：两处遍历都记「这段注释是不是块」（行首开、或在 HTML 块里开），闭合行上块级注释令段落结束。
- **重要 3：反方向遮过头**（`text <!-- a` / `b -->` / `<foo-bar>`：段落延续，`<foo-bar>` 是段落文字，原来被当成原始 HTML）。接受：同一位状态，行内注释闭合后段落继续。§2.2「影响面限于一种排列」改为：限于「注释之后紧跟第 7 类开头」的两种方向。黄金零差异。
- **重要 4：`retiredLive` 要靠 `mergeHarvest` 的解构剥离才会消失**；`skippedSources` 唯一读者是 golden-retire。接受前者：保留剥离并加测试（带旧字段的语料下一次 harvest 丢掉它们）。后者不删：它是 harvest 记录「哪些调用没录进来」的诊断数据，`golden.mjs` 自己产出，不是退役工具的状态。
- **重要 5：测试按条删**。接受，按清单删；保留 test ranges、退役用例仍在、session replay（含 `staleToken`）、pinnedDate、audit。
- **次要 6：过时注释**（`ci.yml` 头部、`test-ranges.mjs`、`golden-lib.mjs`）。接受，已改；`describeRanges` 随之无人用，一并删除。
- **次要 7：跨本轮用 `test-inventory.mjs compare` 会把删掉的测试报成丢失**。接受为已知：那是一次性对账工具，不在 CI；跨本轮用时加 `--tolerate` 或忽略这几条。`scripts/retirements.json` 里一条 `move` 记录的目标是已删的测试：该文件是历史记录（其路径早已因测试搬家而过时），不改。
- **次要 8：`<!-->`、`<!--->` 按 CommonMark 0.31 是完整注释，`unclosedCommentOpener` 当成未闭合**（已有问题）。不在本轮：真实台账里没有这种写法，改它影响所有注释遮挡，需单独黄金审计；记入交接的「已知未修」。
- **次要 9：实现给 `startsCommentBlock` 传了跨行代码范围而 spec 说不查**。接受审阅的结论（块结构先于行内解析，行首 `<!--` 不受代码跨度影响）：参数去掉，两处同一调用。
- **次要 10：缩进 ≤ 3 按绝对列数、不处理列表相对缩进与 blockquote**。接受为已知：与 `htmlBlockStart` 现状一致。
- **次要 11：语料盲点的说明转进文档**。接受，见 §5。

## 5. 已知的语料盲点（原 `golden-mutants.mjs` 的 BLIND_SPOTS，删除时转录）

回放会把下列内容归一化，所以语料抓不到它们的变化，只能靠活测试：`ledgerIdentityDigest` 的输出；`localDate` 晚一天；expunge 回执 `--json` 的 `target.file` 改成相对路径；预览令牌的 operation 摘要输入；相对台账路径按 `$PWD` 而不是进程 cwd 解析；关闭备注的计划令牌少绑一个字段（`src/plan-token-pin.test.ts` 钉住令牌字节）。

## 6. 代码审阅（独立子代理，2026-12-21）与处理

0 阻断 0 重要 5 次要；全部次要都不是本轮引入的回归。

- **次要 1：段落里缩进 ≥ 4 的单行注释**（`p` / `    <!-- c -->` / `<foo-bar>`），附录遮挡判为段落续行（对），正文视图判为段落结束（错，旧代码同）。修：`walkBody` 里被闭合的行内注释整行遮住的行不开段落、也不结束已有段落；两处遍历各补一条用例。
- **次要 2：`<!-- a --> b <!-- c` / `d -->` / `<foo-bar>`** 两处都把之后的标题当被遮。按 CommonMark 语法树第一行就结束了第 2 类块，但渲染里 `d -->` 被转义、浏览器的注释始终没闭合，标题确实看不见：按「渲染视图」成立。只在 `ledger.ts` 注释里写明。
- **次要 3：闭合行上又开新注释**（`b --> x <!-- c`），两处都没认出新注释（旧问题，两处一致）。**次要 4：多行代码跨度里的行首 `<!--`**，块结构判对，但该行可见性仍按代码算（旧问题）。都记入交接「已知未修」，真实台账没有这些写法。
- **次要 5：`golden/corpus/meta.json` 还留着 `retiredLive`**。不手改：改默认语料须 owner 逐个文件批准；verify 不读它，下一次 harvest 自然剥掉（已有测试）。记入交接。
