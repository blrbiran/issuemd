# 第二十九轮实施计划

规格：`docs/superpowers/specs/2026-12-23-round29-archive-closure-and-release-design.md`。每步先写失败的测试。

1. **发布**：`release.yml`、`ci.yml` 的 `workflow_call`、`release-check.mjs`、`pack-consumer-check --tarball`、`docs/releasing.md`。验证：单测、YAML 解析、本地打包校验。
2. **依赖闭包**（#489、#490、#496）：指针行编解码移入 `record-pointer.ts`；新叶子 `frame-dependencies.ts`；`archive --adopt`、同目录伴档判断改用它；`check` 传 `reliedPointers` 并报第三层；`reopen` 的三种缺失；`close --replace-archived-criteria` 的出口。测试 `tests/archive/frame-closure.test.ts`。
3. **写权限**（#491）：`archiveFileShape` 与 `archiveAccessProblem` 拆开，`probeArchive` 只用前者。
4. **标签**（#495、#497）：`label-selection.ts`，六处入口共用越界文案。测试 `tests/body/numbered-review-labels.test.ts`。
5. **命令行文案**（#492、#493、#494）：令牌写法、未知选项、`--archived --json`。测试 `tests/cli/help-contract.test.ts`。
6. **文档**：`docs/spec.md`、`docs/architecture.md`、skill 分册、`CHANGELOG.md`。
7. **验收**：全量测试、win32 模拟、类型检查、黄金审计与重录、Node 22 黄金、增长门禁、三份真实副本对比、独立代码审阅。
8. **收尾**：交接文档、合入 `main`、推送、按 SHA 核对 CI。
