# 第七十轮设计：Windows 归档写契约枚举、退役探针修正、按契约语义归并测试

owner 已在第六十九轮末批准两件事（「等待用户决策」58）：测试按契约语义归并的专轮；Linux CI 现在、Windows 下一步——Windows 要先列出归档写入不支持时该跳过/该拒绝的契约，再加进矩阵。本轮做这两件，外加一个顺带发现的门禁缺陷。

## S70-1 退役探针必须真的构建（门禁缺陷）

`scripts/retirement-probe.mjs` 把树拷到 scratch，变异源码，跑替代用例，「失败 = 抓到」。但拷贝里没有 `.dist-test`：大多数替代用例 spawn 编译后的 CLI，在 scratch 里**无论变异与否都会失败**，于是每条 CLI 类退役都被空验证。修正：

- 每个 scratch 树（含变异后）都 `scripts/build.mjs --out .dist-test`；变异后编译失败是「问题」，不是「抓到」。
- 先在**未变异**的构建副本里跑一遍全部替代用例（对照组），任何一条不过就报错。
- 替代用例按名字单跑（`bun test FILE -t REGEX`，`%s` 等占位符匹配任意，允许 describe 前缀），同文件别的用例抓到的变异不算；匹配 0 条是问题。
- `find` 必须在目标文件中恰好出现一次；替换用函数形式（不解释 `$&`）。
- `--self-test` 同时证明「已知有效变异被抓到」与「空变异不被当成抓到」。

## S70-2 Windows：归档写不支持时的契约

`archiveWritesSupported()` 在 win32 上为假（硬链接发布与目录 fsync 不可靠，spec §12）。枚举方法：

1. `ISSUEMD_TEST_PLATFORM=win32` 让 `archiveWritesSupported()` 在任何 OS 上按 Windows 作答。它只能**收回**归档写能力、不能授予，所以不挂在 `ISSUEMD_TEST_HOOKS` 之下（若干测试会在共享的 bun 进程里中途清掉该变量，挂在其下时模拟会悄悄失效——实测只剩 69 条失败）。
2. 全量在该模式下跑，且 `ISSUEMD_TEST_FORCE_GATES=1` 强制所有门打开：失败的就是「契约需要归档写」的用例（399 条 + `tests/archive-crash.test.ts` 整个文件的模块级夹具）。
3. 这些用例声明为 `test.skipIf(!archiveWrites)`（`tests/kit.ts`）。参数表里只有部分行需要归档写的，按行设条件（`close --keep-body/--drop-body` 不写归档、`expunge` 不写归档、`compact` 写归档等），其余行在 Windows 照跑。
4. 再在门生效的模式下跑：0 失败；被跳过的集合 = 强制打开时失败的集合，例外只有 `round37-marker-guard`（每条都从一次真实外移开始）与新增的「别处写的归档在此可读」。

**该拒绝的**（`src/archive-unsupported.test.ts`，两种模式都跑）：默认 close（要备份正文）、`body --to-archive`、`compact` 都 exit 2、点名原因、什么都不写；`--keep-body`/`--drop-body` 照常关闭；`check` 的 W201 只给「审阅修剪副本」建议，绝不建议它做不到的外移；在别处写出的归档在 Windows 上 `show --archived`、`check`、`reopen --dry-run` 照常可读。

**该跳过的**（按族，`grep -rn "skipIf(!archiveWrites" src tests` 为准）：正文/证据/段落/判据/关闭记录外移与读回、`compact`、默认 close 备份及其批量与令牌、归档帧复用与崩溃恢复矩阵、外移后的 `check` W277–W279/W283/W288、`.idx`、`prune --to-archive`、归档预留号、`--archive-lost` 出口、W201 建议的外移分支。

CI：Linux job 追加一步「归档写不支持模式」全量；新增 `windows-latest` job，首次变绿前 `continue-on-error: true`（之前从未有 Windows 机器验证过；变绿后去掉）。`.gitattributes` 加 `* text=auto eol=lf`：Windows runner 的 `core.autocrlf` 否则会把夹具与源码检出为 CRLF，逐字节测试全部失效（索引里只有 `fixtures/crlf-bom.md` 是 CRLF，它保持 `-text`）。

## S70-3 按契约语义归并

三个只读子代理分三段（round13–30 + dogfood、round35–38、round39–45 + cli-write/review）找「另一个用例已经钉住同一可观察契约」的用例，每条给出替代用例与一处能同时打破两者的运行时变异。只收：整条被覆盖的，或替代用例补一条断言后成为超集的。逐条由修正后的 `retirement-probe` 判定（替代用例在工作树通过、在变异并重新构建的副本里单跑失败）。

结果：退役 22 条（16 条原样被覆盖，6 条补断言后覆盖；其中 `new`/`rename` 的 W205 两条直接并入转义用例）。子代理列出但未采纳的（输入形状不同、只部分覆盖、需要第二个用例共同支撑）记在 handoff。

## S70-4 顺带：`drop.ts` 模块级解析

`const EMPTY = parseLedger("")` 在模块首次加载时执行，计入恰好触发加载的那条命令的解析计数，使 `round51-close-counts` 单独运行时 3 ≠ 2（在全量里因别的文件先加载而通过）。改为首次使用时解析。输出不变。

## 验收

typecheck；全量（正常模式与归档写不支持模式）；每个测试文件单独运行；`retirement-probe`（含 self-test）；`test-inventory` 对本轮起点 0 丢失；`api-probe`；`parity`；`real-ledger-probe`。
