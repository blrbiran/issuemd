# 写锁测试目录首批迁移计划

> **For agentic workers:** use superpowers:executing-plans or subagent-driven-development. Only run the targeted commands before local integration.

**目标：** 交付锁测试加速，先把三个写锁文件按契约移到唯一的目标目录 `tests/`，不删除断言或改录黄金结果。

**架构：** 采用同深度文件搬迁；import 只调整寻址，三个文件的 31 个运行键以现有 `move` 登记。黄金语料只调整恰好匹配的来源路径和已确认的行偏移。

**技术栈：** TypeScript、Bun、Node、Git、gzip JSON。

**设计：** [测试目录与命名](../specs/2026-12-11-test-organization-design.md)；独立审阅裁定优先。

## 全局约束

- 生产写锁仍使用 2 秒期限和真实进程；仅不能回收现有锁的进程内测试绕过轮询。
- 不动真实台账、期望、公开 API 或事务协议；不做未证明的退役。
- 本地仅合入 `main` 后一次 `TZ=UTC npm test`，或发布前一次；其它阶段使用定向测试、类型与差分检查。

## 审阅焦点

- 两个并行进程内调用不得共享测试开关；正常调用必须仍进入实际轮询。
- 逐项精确映射，目标路径不存在；31 个旧键必须有同等断言、运行次数的新键。
- 日期见证、归档 provenance 和期望字节不得随第一批迁移改变。
- 剩余全量目录搬迁时替代证据和 runner 默认路径不得失效；见设计裁定。

## 首批执行

- [x] 完成 `src/cli-commit.ts` 的 async-local 测试轮询作用域、回归测试和 4,000 次散文差分去重复。五文件定向前后测量；实锁超时和 bin 黑盒保留。
- [x] 将 `src/round36-lock-fsync.test.ts`、`src/round38-reclaim.test.ts`、`src/round39-lock-pidns.test.ts` 分别迁成 `tests/write-lock-durability.test.ts`、`tests/write-lock-reclaim.test.ts`、`tests/write-lock-pid-namespace.test.ts`。修改相对 import 与活引用；以迁前 31 键为基线，登记 `scripts/retirements.json` 的 move 条目。
- [x] 重定位 `golden/corpus.json.gz` 中实际来源与 skippedSources；三个记录无 date-dependent，pidns 行号因一条 import 加一；测试启动行与调用点逐个核对。去来源投影逐项相同，指定三个 ID 的定向 replay 验证唯一 faithful 例，零失败；三个文件 inventory 31→31、零损失。
- [x] 定向验收后快进 `main`，只跑一次本地全量，2,768 过 / 3 跳过 / 0 失败，126.58 s。交接记载实测、未完成范围与动态 CI 查询方式。

## 接续批次（本轮不承诺全做）

- [ ] 将剩余 220 个 `src` 测试及活助手、夹具列入可审查的完整映射；先实现文件粒度的身份证明、日期见证、AST 路径重定位和 runner 切换，再集中到 `tests/`，最后启用零遗留门禁。
- [ ] 只在已有逐条替代证据时归并或退役真正重复的用例；语料 provenance 可迁，不重录旧期望来掩盖不等价。
