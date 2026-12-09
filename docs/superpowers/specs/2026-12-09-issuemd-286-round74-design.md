# issuemd #286 第七十四轮设计

日期：2026-12-09。承接第七十三轮（单一写执行器、黄金语料 v2）。本文件是本轮的约束来源；计划从它推出。

## 1. 意图

owner 的原则：整体最优、技术债最小、尽量不需人干预。本轮 owner 在选项框里做了四个裁定：

1. **Windows**：本轮修，授权多次推送到 `origin main` 以触发 CI（仅本轮；禁止 force push）。
2. **Windows 上的 manifest 输入**：按契约拒绝（保持 `src/body-manifest.ts` 现有的 `safe nonblocking, no-follow input reads are unavailable` 拒绝），测试在 win32 上断言这条拒绝或跳过；不做降级实现。
3. **公开 API**：现有 index 导出的是内部零件（`parseLedger`、`scan`、`writeAtomically`、`IdSet`……），没有使用者。改为**小门面 + 版本升到 0.2.0**：库与 CLI 共用 `--json` 输出形状这一份契约，内部模块全部不对外。
4. **语料采集与日期解耦**：采集统一钉日期并整体重录。

## 2. 目标 / 非目标 / 反目标

- 目标：Windows CI job 变绿并改为阻塞；公开声明面缩到刻意设计的 2–3 份；在公开面解冻后做结构减量（以黄金语料为 oracle），运行时行数至少回到第七十三轮起点（31,226，`git ls-files src bin` 非测试 `.ts` 计）以下；采集与运行日期无关；清掉第七十三轮留下的可做小项（§7）。
- 非目标：发版（`npm publish` 仍由 owner 决定时机）；合并执行器四条提交分支（崩溃恢复顺序风险，收益不确定）；新增功能。
- 反目标：任何 CLI 字节变化（stdout/stderr/退出码/写出文件）——除 §4.4 明确列出的 `--version` 版本号；放松安全保证换平台兼容；为了行数牺牲诊断或历史格式兼容。

## 3. 硬约束

- 真实台账只读（`scripts/real-ledger-probe.mjs` 证明 SHA 不变、无 `.idx`）。
- 复制用 `/bin/cp -f`；不用带变量的 `rm -rf`；永不 force push。
- CLI 行为以冻结构建 `.superpowers/sdd/round73-base/build` 与黄金语料（`npm run golden`）为准，0 差异。
- 本机负载高（另一个项目），全量测试可用 `--timeout 60000`，失败必须重跑通过并报告。

## 4. 公开 API 小门面（S75）

### 4.1 形状

`src/index.ts` 只导出：

```ts
export interface RunResult { code: number; stdout: string; stderr: string }
/** 进程内运行一次 CLI（与 bin 相同的契约：预演、令牌、退出码、stderr 文案）。 */
export function run(argv: readonly string[]): Promise<RunResult>;

/** 进程内运行只读命令的 --json 形态并解析。退出码非 0 时 ok=false，带 stderr。 */
export function query<C extends QueryCommand>(command: C, file: string, args?: readonly string[]): Promise<QueryResult<C>>;
export type QueryCommand = "list" | "show" | "counts" | "check" | "find";
export type QueryResult<C extends QueryCommand> = { ok: true; code: number; data: QueryData[C] } | { ok: false; code: number; stderr: string; data?: unknown };
export type { QueryData, ListJson, ShowJson, CountsJson, CheckJson, FindJson, DiagnosticJson } from "./api-types.js";
export const VERSION: string;
```

- `query` 的实现就是 `run([command, file, ...args, "--json"])` 再 `JSON.parse(stdout)`：契约只有一份（CLI 的 JSON 形状），永远不会与 CLI 漂移。代价是一次 JSON 往返，相对于解析台账可忽略。
- `src/api-types.ts` 手写 JSON 形状的 TypeScript 类型（只覆盖文档化的字段；字段以 `README`/`SKILL.md`/现有 `--json` 输出为准）。用一个契约测试把五个命令在 fixtures 上的真实输出逐字段与类型的键集对照（运行时检查每个类型声明的必选键都存在、类型正确），使类型不能悄悄落后于输出。
- `run` 若 CLI 已有等价的进程内入口（`src/cli.ts` 的 `run`），门面只是转发；不新造执行路径。

### 4.2 包与门禁

- `package.json`：`version` 0.2.0；`exports` 仍只有 `"."` 与 `"./package.json"`；`types` 指向门面声明。
- 15 份包根声明的逐字节门禁换成**门面声明闭包的逐字节门禁**（`index.d.ts` + `api-types.d.ts`，以及它们真正引用的文件；目标 ≤3 份）。闭包里不得出现任何内部模块。
- `cli.d.ts` 的导出面三重比对门禁删除：exports map 只开放 `"."`，没有外部能深引 `cli`。`scripts/api-probe.mjs` 改为只比门面（或被新门禁取代并删除），以净少代码为准。
- `README`/`SKILL.md` 里的库用法段落同步改写；加 `CHANGELOG` 条目（若仓库已有 CHANGELOG）说明 0.2.0 的不兼容变更与迁移（`parseLedger` 等 → `query("list"…)`）。
- 离线 `npm pack` 安装后用一个临时 TypeScript 消费者 `import { query, run } from "@blrbiran/issuemd"` 通过 `tsc --noEmit` 并实际调用一次。

### 4.3 解冻后的结构减量

公开面不再锁住内部后，以黄金语料 + 冻结构建逐字差分为 oracle，做：

1. 删除只为旧公开面存在的导出、重导出、兼容包装与测试缝（例如 `__commitWithArchiveForTest`、`CommitOptions` 的过时注释、`cli-commit.ts` 里被执行器取代的残余）。
2. 把仍在 `src/` 顶层、与 `src/write/` 职责重复的旧写路径模块并入执行器/规划器或删除（先出清单：每个模块的调用者、与 `src/write/` 的重复点、预计净行数；只做净减且语料 0 差异的）。
3. 读命令侧：`src/commands/read.ts`（约 1,000 行）中各命令内联拼 JSON 的重复片段（`snapshot`/`diagnosticsField`/`citedRowsField` 组合）收敛为一个构造函数，前提是字节不变。

验收：运行时行数 ≤ 31,226；每笔提交 `npm run golden` 0 失败、`real-ledger-probe` 0 差异。达不到时报告卡点，不为凑数改行为。

### 4.4 `--version`

`--version` 输出版本号随 0.2.0 变化。冻结构建是 0.1.0，所以语料里 `--version` 用例与冻结构建的比较要把版本号归一（或重录这几例），这是唯一允许的字节变化。

## 5. Windows CI（S76）

第七十三轮 CI：1,677 通过 / 870 跳过 / 182 失败。日志归类（每个失败在日志里出现两次）：

| 类别 | 迹象 | 处置方向 |
|---|---|---|
| URL 当路径 | `open '\D:\a\issuemd\…\src\cli.ts'`、`scandir '\D:\…\src\write'` | 测试/脚本里 `new URL(...).pathname` 改 `fileURLToPath` |
| 目录 fsync | `EPERM: operation not permitted, fsync` | 运行时：Windows 上目录 fsync 不可用时按平台跳过（不是吞掉所有 EPERM）；须保持 POSIX 上行为与字节不变 |
| 沙箱/权限 | `EPERM: write denied by permissions or policy` | 判定是测试假设 POSIX 权限位（chmod 只读目录）→ win32 跳过并注明原因 |
| 锁 / pid 命名空间 / unlock | unlock 系列 | 判定是平台契约差异还是实现缺陷；契约差异按平台写期望 |
| 语料工具 | `consumer.item.tokenFrom` undefined、`normalizeIdentityTokens`、`session replay` ×24 | 语料归一化的路径分隔符/盘符；`golden verify` 在 Windows 上若因平台差异不可行，则 Windows job 不跑 golden（Linux 已跑），测试按平台跳过并注明 |
| manifest | `safe nonblocking, no-follow input reads are unavailable` | owner 裁定：按契约拒绝，测试在 win32 断言拒绝 |
| `/bin/sh` 往返 | `the printed command round-trips through /bin/sh` | 平台跳过 |
| 其余断言差异 | `toBe`/`toContain` | 逐条看：CRLF、路径分隔符、换行 |

规则：

- 运行时改动只限真正的 Windows 缺陷，且 POSIX 上字节不变（语料 + real-ledger-probe 证明）；能用平台跳过的，跳过必须带原因字符串，并在 `tests/kit.ts` 用一个统一的 `skipOnWin32(reason)` 助手，便于盘点。
- 本机 `ISSUEMD_TEST_PLATFORM=win32` 模拟要同步保持 0 失败。
- 循环：一批修复 → 推送 → 读 CI 失败清单 → 下一批。每次推送前本机 typecheck + 全量 UTC 测试 + golden 必须绿（不把红的 Linux 推上去）。
- 收尾：Windows job 0 失败后去掉 `continue-on-error`，使其阻塞。若最后剩少量只能在真实 Windows 上诊断的问题，把它们列出并保持非阻塞，不卡住其他工作。

## 6. 采集与日期解耦（S77）

- 采集期间（仅当 harvest 钩子激活）为被测 CLI 调用提供与重放相同的固定日期，使采集结果与运行日期无关。实现方式：预加载 `tests/golden/preload.ts` 在 harvest 模式下设置与 replay 同名同值的日期环境；测试自己显式设置的日期优先（不覆盖）。
- 三个自己计算「今天」的测试文件在采集模式下必须仍通过：它们若用真实时钟计算期望，就改用 `pinnedDate` 或从 CLI 输出读取日期，不改变断言意义。
- 用例 id 含 env，所以整体重新采集、用冻结构建重录、`verify`。已退役用例的期望受 `settleRecord` 保护，保留不动；新旧重复的未退役用例由全量采集的 prune 自然清掉。
- 验收：在两个不同的系统日期下各采集一次（用 libfaketime 或等价手段不可得时，用钩子注入的「采集日期」参数模拟），第二次新增用例 ≈0；`golden-retire --list` 中「重放不同」拒因显著下降，随后跑一轮退役（mutation-check 0 缺口，test-inventory 0 丢失）。

## 7. 维护项（第七十三轮遗留，可直接做）

1. `body --from-manifest`、`close --criteria-manifest` 的令牌字节用提交的测试钉住（子进程 mock 第二个身份函数），不依赖冻结构建。
2. 36 条没有变异触达的已退役测试：为它们的模块补分层变异，跑 mutation-check，报告还剩几条。
3. `golden-mutation-check` 支持 `--only <mutant-id>` 单选变异。
4. 复审 Minor：部分采集与退役之间未见用例的陈旧来源；`golden-mutants.mjs` 双空格；令牌钉住测试的隐式环境（显式设置 TZ 等）。
5. win32 `find-output`「pipe closes during backpressure」偶发失败：定位并修（或证明是测试本身的竞态并修测试）。
6. 纯度门禁从文本扫描改为基于 TypeScript AST（`typescript` 已是 devDependency），消除注释/字符串误报与 `name: T` 豁免漏洞。
7. 执行器策略组合在类型上不可表示（第七十三轮因 >40 行未做）；若 ≤150 行且不改字节则做。

## 8. 顺序与提交

S75（公开门面 → 门禁替换 → 减量）→ S77（采集日期，需要在减量之后重录一次即可）→ §7 维护项 → S76（Windows，推送循环放在最后，以免与重录、减量冲突）→ 终审 → 合入 `main` 并推送。每阶段一笔或数笔提交；全部做完更新 `docs/handoff/handoff.md`（第七十四轮小节 + 「等待用户决策」63，不写死 HEAD）。

## 9. 留给实施者的

- `api-types.ts` 的字段覆盖面：以真实输出为准，宁缺毋错（未覆盖的字段用 `[key: string]: unknown` 透传）。
- 减量清单的具体取舍。
- Windows 每一类的具体修法。

## 10. 独立审阅处置（优先于正文）

审阅全文不入库；以下裁定约束实施。

- **B1（§6）采集期钉日期必须逐调用。** 不在 preload 里全局设置 `ISSUEMD_TEST_DATE`/`ISSUEMD_TEST_HOOKS`（会让锁/IO 测试失败，且 34 个文件会在 `finally` 里删掉变量）。改为：harvest 钩子在**每次**被采集的 CLI 调用前，若该调用的 env 没有日期且没有不可重放变量，就临时设置与 replay 相同的日期变量，调用后恢复。这个注入的日期**写进用例 env**（用例 id 因而跨天稳定）。`dateReasons`/`laterDate` 照旧判定：钉住后换日期输出会变的仍标 `dateDependent`。模拟「第二天」用 preload 里由 `ISSUEMD_GOLDEN_FAKE_NOW` 门控的 `setSystemTime()`（M7）；先在它下面跑一次全量测试比对，确认锁龄等不受影响后再用于验收。
- **I1 `query` 的失败判定**看 stdout 是否为 `{ok:false, command, error}` 信封，而不是看退出码（`check --json` 有 error 时 exit 3 仍是完整报告；空 `list` exit 1 仍是合法文档）。信封有正式类型 `QueryFailure`。stdout 为空（如 `show --json` 缺号）也算失败，带 stderr。
- **I2 `query` 只接受不改变输出形状的类型化选项**（每个命令一个 options 类型，例如 `list` 的 `closed`、`show` 的 id、`find` 的 pattern），由门面组装 argv，`--json` 放在用户参数之前、`--` 之前。改变形状的标志（`--ids-only`、`--with-body`/`--fields`、`--label`、`--positions` 等）只能走 `run`。
- **I3 门面不读宿主 stdin。** `run`/`query` 遇到读 stdin 的参数（FILE 为 `-`、`--body-file -` 等所有 `-` 输入）直接返回 exit 2 与明确的 usage 文案，不调用 CLI。
- **I4 类型契约测试用 `typescript` 编译器 API** 从 `src/api-types.ts` 读出每个类型的必选键与原始类型，再与五个命令在 fixtures 上的真实 `--json` 输出逐项比对；不另维护第二份 schema。
- **I5 门面声明门禁用提交的快照**：把门面闭包生成的 `.d.ts` 文本提交为快照文件，普通测试逐字比对（CI 上也跑，不依赖本地冻结构建）；改公开面就是有意更新快照。同步改：`scripts/refactor-probe.mjs`（运行时导出与声明入口检查、declarations 模式）、`tests/bin.test.ts`、`tests/layering.test.ts` 中相关门禁、README。仓库无 CHANGELOG：不新建，0.2.0 的不兼容变更写进 README 的库用法段与 handoff。
- **I6 去掉 §4.3 的固定行数目标。** 增量来自 S73 执行器而不是冻结声明，样本估计净减 −50～−400 行，且 `api-types.ts` 本身增加 150–300 行。改为：逐候选测量、只做语料 0 差异且净减的，报告实际净值；§4.3.2 的前提更正为「先出清单，`cli-commit.ts`、close/reopen 工作流是执行器在用的活代码，不是重复」；read.ts 的 JSON 收敛只在能保持各命令键顺序时做。执行器提交分支合并只做**只读评估**（净行数、崩溃恢复顺序风险），结论写入 handoff，不实施。
- **I7 `--version`**：在重放归一化里只对 `--version` 输出行的版本号做 `<VERSION>` 掩码，另加一条单元测试断言 `run(["--version"])` 打印的版本等于 `package.json`。不改冻结构建。
- **Minor 全部采纳**：M1 门面的 stdout 采用与 bin 相同的尾换行规则并显式投影为 `{code, stdout, stderr}`；M2 不提供 cwd 选项，文档说明相对路径按宿主 cwd 解析；M3 文档注明测试钩子环境变量不得出现在宿主环境；M4 离线消费者检查固定 `moduleResolution: "node16"`；M5 Windows 目录 fsync 的跳过放在 `io.ts fsyncDir`，以真实 `process.platform === "win32"` 判断、保留测试 stage、返回 durable；M6 先看真实差异再加平台分支；M7 见 B1；M8 明确：已退役用例的 2,095 个 id 不会被重新采集，原样保留，`golden-retire --list`/`test-inventory` 须按来源或测试名而非旧 id 对应活测试；M9 `--only` 先于补变异，AST 纯度门禁预算 150–250 行测试代码且需 checker 解析自由标识符；M10/M11 测试文件的机械改动（cli 测试再导出改指源模块、`skipOnWin32`、`fileURLToPath`）放在最终采集**之前**，最终采集与退役在 Windows 修复之后再跑一次；M12 `dist/src` 里内部模块的 `.d.ts` 仍随包发出，可接受（exports map 挡住深引），不额外裁剪。
- **顺序更新（替代 §8）**：机械改指测试导入 → 门面 → 门禁替换 → 减量与执行器评估 → `--only` → 维护项 → 采集日期解耦（首次重录）→ Windows 推送循环 → 最终全量采集 + 退役 → 终审 → 合入推送 → handoff。
