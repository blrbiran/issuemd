# 本轮设计：测试目录收口 + 压缩/归档建议模型

日期：2026-12-11。本文件是[测试目录与命名设计](2026-12-11-test-organization-design.md)的接续批设计，并新增压缩簇（dogfooding #278/#240/#297/#306/#317/#322）的设计。下方「独立审阅处置」覆盖初稿中不同的方案；§4 其余内容不构成可直接实施的规范。

## 1. 背景与事实（2026-12-11 现查）

- `src/` 仍有 **220 个 `.test.ts`**，其中 135 个 `round*` 命名；`tests/` 22 个测试文件 + 助手/夹具。`npm test` = `bun test src tests`，CI 两个 job 与模拟 job 同口径。
- `golden/corpus.json.gz` 11,130 例，`sources`/`sites` 里 220 个不同 `src/*.test.ts` 路径（全部是 `文件:行`，行号为调用点）。
- 220 个文件的 import 结构：`bun:test` 219、`../tests/kit.js` 184、`./cli.js` 173、`../src/cli.js` 7、`../tests/round42-fixtures.js` 16、`../tests/built.js` 11、oracles 3 等。
- 路径敏感点：`new URL("../TEMPLATE.md", import.meta.url)` 46 处、`new URL("../fixtures/…")`、`fileURLToPath(new URL("..", import.meta.url))` 6 处、`../bin/issuemd.ts`、`../skills/issuemd/`、`new URL("src/ledger-check.js", BASE)`（BASE 是 .superpowers 冻结构建，不是仓库路径）；`reader 是各测试自身路径`。
- 名字冲突（去 `roundN-` 后）：`label-miss`、`review-fixes`、`small`（3 个）、`batch1`、`criteria-loss`、`compact` 共 6 组；另有 12 个裸 `round13..round25`。
- 工具入口对 `src/` 的依赖：`scripts/golden.mjs` 默认 `"src tests"`；`scripts/test-inventory.mjs` 只记录 JUnit 里的文件路径（无硬编码）；`golden-retire.mjs` 默认 `src/round*` 正则、`ALLOWED_MODULES`/`KIT_MODULES` 白名单、`--all` 递归 `src/` 与 `tests/`；`retirement-probe` 的 `new` 路径是 `src/...test.ts > name`；`tests/layering.test.ts` 目前没有 `src/` 测试禁令。
- 写锁首批 3 个文件已迁到 `tests/write-lock-*.test.ts`（31 个运行键，已登记 move）。

## 2. 目标、非目标

**目标**

1. `src/` 只含运行时代码；全部活测试在 `tests/`，按域分子目录，文件名只表达功能/契约，不再出现 `round<N>`。
2. 迁移逐文件守恒：用例、断言、跳过条件、期望字节不变；黄金语料只换来源路径，不重录、不改 ID。
3. 工具与门禁只有一个入口：runner、typecheck、CI、golden 采集、inventory、retire、probe 全部指向 `tests/`，并由可执行门禁防止回退。
4. dogfooding 压缩簇：统一轮次身份/排序/可搬量/建议/指针，修 #278/#240/#297/#306/#317/#322，且不改台账与归档格式。

**非目标**

- 不退役任何测试（本轮零删除）；不合并用例、不改用例名。
- 不改 `--if-unchanged`/`--if-plan` 令牌语义、区块格式、归档帧格式、公开 API。
- 不做 #308 v4 令牌、#158/#159 删除动词、#301 证据生命周期（下一批）。
- 不改 `docs/spec.md` 之外的既有 CLI 输出（压缩簇的文案变化除外，按条目判据）。

## 3. 测试目录：做法与目录

### 3.1 选定做法

一次性迁移（方案 A1），不分批：迁移的真实成本是四套入口（语料来源、inventory、runner、门禁）的切换，分批会把同一套切换做多遍，并让语料长期存在两种路径形态。执行顺序：

1. 生成一对一路径映射（旧 → 新），校验：每个旧文件恰好一个目标、目标不存在、无链/环、新名在域内唯一。
2. 重写每个文件的相对 import 与路径表达式（AST 层，见 §3.3）。
3. `git mv` 迁移；普通测试除路径行外逐字不变。
4. 一次性重定位语料 `sources`/`sites`/`skippedSources`/`retiredLive` 中恰好等于旧路径的文件段（不动行号）；去来源投影深等校验。
5. 切换全部入口与 `scripts/retirements.json` 的 `new`/`old` 目标（`old` 保持历史身份）。
6. 启用零遗留门禁；定向验收后合入。

### 3.2 目录（按域分子目录）

按文件名与 describe 的主契约归域。助手与夹具留在根级 `tests/`：`kit.ts`、`built.ts`、`commit-seam.ts`、`round42-fixtures.ts` 保持文件名与原导出，只重算被引用位置（见 §4.3）。唯一例外是 `round42-fixtures.ts` 的轮次名：它作为活助手不能被名禁门禁放行，改名 `fixtures42.ts` 并在同一提交内更新全部引用与 `golden-retire` 的白名单。

| 目录 | 内容 |
|---|---|
| `tests/body/` | body/appendl/relabel/drop-block/move-evidence/body-manifest/body-scope/body-block-receipt/append-before/blank-lines… |
| `tests/close/` | close-*/closed-*/close-note-*/reopen-*/narrow 相关 |
| `tests/compact/` | compact-*/keep-latest/round-stamps/pointer/evidence 相关 |
| `tests/archive/` | archive-*/prune-*/section-*/expunge-*/move-evidence 的归档面 |
| `tests/check/` | ledger-check*/w2*/criteria*/hash-scan/scrub/prose/scan/structural/row-*/find-*（读诊断面） |
| `tests/read/` | list/show/counts/find 的读视图、read-scope/find-scope/list-multi/ledger-document/sections/section-size |
| `tests/write/` | cli-write/write/write-json/edit-plan/plan-token/commit 面/executor 相关 |
| `tests/lock/` | lock/durability/reclaim/pid-namespace（含首批 3 个） |
| `tests/tools/` | skill-*/runtime-dependencies/layering/growth/scale/work-count 相关 |
| `tests/cli/` | cli-ledger/api/adopt/template-newline/help/arg 解析面 |

每域一个目录，不建二层；同域文件平铺。

### 3.3 路径重写规则（AST 优先）

- `import ... from "./x.js"` / `"../tests/kit.js"` / `"../src/cli.js"` / `"./write/snapshot.js"`：按新相对位置重算，保留 `.js` 后缀与导入名。
- `new URL("../TEMPLATE.md", import.meta.url)`、`"../fixtures/…"`、`"../bin/issuemd.ts"`、`"../skills/issuemd/…"`、`fileURLToPath(new URL("..", import.meta.url))`：按新相对位置重算（`../../` 层级增加一次）。
- `new URL("src/ledger-check.js", BASE)`：BASE 是冻结构建目录，不随测试迁移改变，保持原样。
- 注释与字符串里的 `src/xxx.ts`（例如 `write.test.ts` 的 docstring）：只在指向活测试本身时改；指向运行时代码的不改。
- 子进程入口 `../bin/issuemd.ts`、`process.execPath`、`spawn("bun", …)` 的路径按新位置重算，并用定向用例验证。
- 不用全局字符串替换；逐文件 AST 提取 + 逐条改写 + 记录改写清单。

### 3.4 命名

- 去掉 `roundN-` / `roundN` 前缀，保留功能名；6 组名字冲突与 12 个裸 `roundN` 按各文件首个 describe 的主契约定名，决定写进计划并逐个列出；不使用数字后缀（数字后缀等于新的轮次名），不保留 `tests/rounds/` 之类的兜底目录。

| 冲突组 | 新名（按首条 describe） |
|---|---|
| `label-miss` / `round38-label-miss` | `before-candidates.test.ts` / `pointer-shell-quoting.test.ts` |
| `review-fixes` / `round36-review-fixes` | `close-keep-body-receipt.test.ts` / 按该文件首条 describe 定名 |
| `round28-small` / `round30-small` / `round36-small` | `close-override-line.test.ts` / `w250-prune-pointer.test.ts` / `close-note-frame-editing.test.ts` |
| `round35-batch1` / `round38-batch1` | `damaged-history-write.test.ts` / `guide-reference-note.test.ts` |
| `round36-criteria-loss` / `round37-criteria-loss` | `narrow-drop-report.test.ts` / `criteria-drop-report.test.ts` |
| `round37-compact` / `round43-compact` | `compact-no-options.test.ts` / `compact-plan.test.ts` |
| 裸 `round13..round25` | 按首个 `describe`/`test` 的主契约命名（例如 `#63 read views…` → `read-view-diagnostics.test.ts`） |

- 目标：`tests/` 下**零**活测试或助手文件名匹配 `^round\d`（门禁强制）。

### 3.5 入口与工具切换

- `package.json`：`test` = `node scripts/build.mjs --out .dist-test && bun test tests`；`typecheck` 的 `tsconfig.test.json` include 只 `tests/**`；新增或调整 `golden` 不变。
- CI：`bun test tests`、模拟 job、Windows job 同步；保留既有职责（golden、win32 模拟、growth、nightly、release）。
- `scripts/golden.mjs` 默认 `testPaths = "tests"`；`--tests` 覆盖不变。
- `scripts/test-inventory.mjs`：不需要路径改动（按 JUnit 文件路径记录）；但 `--tolerate` 与比对逻辑不动。
- `scripts/golden-retire.mjs`：默认候选正则改为 `^tests/`；`ALLOWED_MODULES`/`KIT_MODULES` 路径按新助手位置更新；`--all` 只递归 `tests/`。
- `scripts/retirement-probe.mjs`：`new` 目标改为 `tests/...`；既有 `old` 历史身份不改。
- `tests/layering.test.ts` 增两门禁：① 递归扫描仓库，`src/**/*.test.ts` 必须为 0；② `tests/**` 的活测试与助手文件名不得匹配 `^round\d+(-|\.|$)`（历史文档、oracle、冻结基线除外）。

### 3.6 验收（轨道 A）

- 映射一遍：220 旧文件 + 3 已迁 = 223 个测试文件全部有且只有一个目标；`tests/` 总文件数不变。
- 去来源投影的 corpus 深等；`golden verify` 的 faithful 集合与通过数不变（本机 6 条 locale 失败按 #315 另行处理，见轨道 B 的跨度说明）。
- `test-inventory compare` 0 未登记丢失（用已跑过的全量 JUnit 或本轮全量）。
- 定向：`bun test tests` 全绿；win32 模拟全绿；`npm run golden`；`node scripts/golden-mutation-check.mjs` 只在 nightly 级别抽检一次（可选）。
- 合入 `main` 后一次本地全量 `TZ=UTC npm test` 并写 JUnit。

## 4. 压缩簇（轨道 B）

### 4.1 统一模型

引入**轮次身份**（在 `compaction.ts` 内部，不改持久化格式）：

```
RoundIdentity = { label, lineFrom, lineTo, stamp?, roundNumber?, date?, position }
```

- 可排序性：块带 `issuemd:seq` 戳，或标签里有轮次号（`第N轮`），或标签里有日期（`YYYY-MM-DD`）→ 可排序。**不按标签是否 stop 类排除**（#278/#306）。
- 排序键：先戳（如果两者都有）；两者都有轮次号/日期时用人体轮次号/日期；只有一侧有，用可比较的一侧；都不可比 → 保留（`may be newer`），但必须具名说明。
- 逻辑轮分组：#240 的「同一 `第N轮`、两次 append」在排序后按 `roundNumber`/`date` 相同且相邻合并为一组，`--keep-latest N` 按组计数（文档同步：`one append = one round` 改为「同一轮次号的连续块算一轮；无轮次号时一次 append 算一轮」）。

### 4.2 单一规划与建议

- 一个 `planArchive(ledger, id, opts)` 同时产出：`runs`、`kept`（带 reason）、`skipped`（带 reason）、`bytesToMove`、`bytesAfter`。
- `check` 的 compaction 读数、W201/advice、`body --to-archive`、`compact --bodies`、`preview` 全部消费同一结果；`check.compaction.bytes` 必须等于 `body --all-open --to-archive --keep-latest 1 --dry-run` 的 `move bytes`（#278 判据 3、#317）。
- 建议规则：
  - `bytesAfter <= limit`：照旧给 `move older rounds out with: …`。
  - `bytesAfter > limit` 且仍有可搬量：给 `after / limit / over by` + 剩余体积构成（N 个 stop 块 / X B，最大块标签）。
  - 无可搬量：具名列出占用保留位的原因（stop / `--keep` / `may be newer`），rc=0（#297/#240 已收窄的裁定），并给 `--block LABEL` 或明确「无法自动减量」。
  - 不允许同一条建议在应用后原样重复（advice 必须读过计划结果）。

### 4.3 指针桩与预览文案

- 每个外移目标（同一 issue）只保留 **1 个** `**外移记录**` 指针块；新增搬移只更新块内计数与总字节（`K 次，共 X B，最近 DATE`），不新增块（#322 收窄后的判据）。
- 保留 `show --archived` 逐块展开与顺序：指针块内以 marker 列表/计数覆盖全部帧。
- 预览文案：`N blocks in 1 apply (M passes)`；回执 `frame(s)` 取代 `evidence run(s)`（#322 吸收 #323）。
- 兼容：旧台账多桩形态被识别并可继续读；一致性校验「该 id 的桩覆盖的帧数 = 归档帧数」进 `check`，不一致报 W 并点名 id。

### 4.4 `compact` 无部分选择（#317）

- `compact FILE`（无 `--bodies/--section/--criteria-manifest/--close-notes`）：rc=2 并点名四个部分；或 rc=0 但 `--json` 带 `selectedParts: []`、`reason: "no-parts"`，文本明确说明。
- 有部分但无候选：`reason: "no-candidates"`，与「没选部分」区分。
- `check` 的 compaction 提示改为指向 `compact --bodies keep-latest=1`（或明确等价）。

### 4.5 验收（轨道 B）

- #278：单章号 + 无章旧轮的夹具必须 `move 1`；反向（无章块更新）保持不搬；真实台账 `check.compaction.bytes == plan move bytes`。
- #240：同一 `第N轮` 两次 append 的夹具 `--keep-latest 1` 保留整轮；`narrow` 三轮回归。
- #297/#306：带日期 stop 块参与排序；0 移动时具名原因、rc=0；W201 建议不再 0 移动。
- #317：两轮最小夹具 `compact` 无参不再裸 `(no changes)`。
- #322：连续 5 次 `--to-archive` 后桩数/桩字节恒定；`show --archived` 展开不变。
- 回归：`round42-keep-latest`、`round41-tails`、`round42-budget`、`round42-batch-summary`、`compaction`/`stamps` 相关用例全绿；三份真实台账 `check` 前后差异只在允许的文案字段。

## 5. 实施顺序与提交

1. 提交 1：spec + 本设计（已含审阅裁定）。
2. 提交 2：迁移工具/映射脚本 + 门禁（测试可先以 dry-run 验证）。本仓库没有一次性脚本目录惯例时，脚本放 `scripts/test-layout.mjs` 并在计划中说明。
3. 提交 3：文件迁移 + import 重写 + 语料来源重定位（一个大提交，便于逐字审计）。
4. 提交 4：runner/CI/工具入口切换 + 零遗留门禁 + inventory/retire 目标更新。
5. 提交 5：压缩簇模型与 advice/compact/指针桩实现 + 定向测试。
6. 提交 6：handoff 与文档（`docs/spec.md` 的 #278 方向规则、`references/compaction.md` 的轮次分组与指针桩、`references/writing.md` 的 #306 说明）。

每个提交前跑定向测试与 typecheck；不跑本地全量（合入后一次）。

## 6. 风险与处置

- **语料来源错位**：所有重定位只用「路径恰好等于旧测试文件」的片段；行号不动；去来源深等 + 指定 ID replay 双保险。
- **路径敏感测试失败**：AST 重写清单逐文件核对；`new URL("src/…", BASE)` 不动；`process.execPath`/子进程入口用定向用例验证。
- **inventory 键变化**：文件级 move 在 `scripts/retirements.json` 登记；旧键保留历史身份；compare 允许「新测试列出、不失败」。
- **压缩簇改文案**：所有变化必须能对上条目判据；不允许无关文案漂移；`--json` 新字段只增不改。
- **两簇冲突**：测试迁移先落地；压缩簇的测试直接写在 `tests/` 的新位置。

## 7. 独立审阅处置（覆盖初稿）

1. **迁移原子切换。** 分域覆盖 242 个 Bun 默认套件，另迁 1 个活助手及 1 个 JSON 夹具。维护脚本自测的 `.test.mjs` 不在 Bun 默认套件内。`scripts/test-layout-moves.json` 是唯一映射，文件级身份和日期见证共用；保留旧逐测试 move，不重写历史身份。AST 在原路径算目标，以新文件做相对寻址，保留目录斜杠和动态 URL 内插。强制基线模式和子进程定向测试必须真正运行。
2. **语料不以路径等于身份。** 220 个旧 `src` 来源路径中 39 个是历史文件，另外有旧行号已不是活测试开头。`sources` 是测试开始行，`sites` 是调用点。仅映射活文件可定位的来源，保留历史来源及未能确认的行。2557 个历史退役语料条目原样保留；已存在的活别名迁移，对旧候选依赖的冻例仅迁经核对的关联。不能用别的测试的活调用点证明自己的覆盖。在验证后不得扩大候选集合或执行退役。三笔已经退役的旧替代目标不伪造活路径，原记录保留待补证。
3. **#278 已有实现。** `ba7f4d5` / `6618253` 已实现单章可比证据和日历日保护；当前 `第67轮 → 第81轮` 夹具移 1，`第67轮 → 仅日期` 不可比，保持 `may be newer`。不替换既有排序算法。
4. **只交付 #317 的诊断切片。** 无部分被选中时保留 rc=0、`noChanges` 与既有令牌，新增选项说明及 `reason: "no-parts"`、`selectedParts: []`。明确选了部分但为空的现有输出不变。真实台账不写。只审计受影响的非退役黄金条目，绝不重录历史期望。
5. **#240/#306 的排序及 #297 的预算先分开。** 显式同一人类轮次可以成为候选分组证据，单纯同日不合并；旧同章不拆，日期不是准许搬走受管标签的依据。规划与实际提交已有共用选择层，不再造第二套；区分选择载荷字节、发布帧字节和正文净减，W201 用候选正文真实的字节与行数。新选择必须先解决旧预览能否按旧搬移集合应用，以及受影响的冻结 oracle 政策。
6. **#322 不合并不连续定位标记。** 标记本身标出恢复位置，不能聚到一个位置后保证逐字恢复；现有帧未认领不等于孤儿损坏。需单独设计展示聚合与原位定位的兼容方案。此批不改持久化格式、指针或发布协议。
