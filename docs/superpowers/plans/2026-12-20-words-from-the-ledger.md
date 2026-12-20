# 第十二轮计划：词从台账来；一个角色一个小节

规格：`docs/superpowers/specs/2026-12-20-words-from-the-ledger-design.md`（§6 为审阅修订）。分支 `feat/round12-ledger-words`。每阶段：先写失败测试 → 实现 → 定向测试 + typecheck → 提交。

## 阶段 1：生成文字的词表必填（§1、§6 I1–I4、M1、M2）

1. 失败测试 `tests/write/english-generated-text.test.ts`：rename 保留正文标题、close 预览帧标题（#430）、archive --adopt 伴档头、compact --close-notes 指针标签。
2. 去掉 14 个 `= ZH_VOCABULARY` 默认值与 `statusBlockLines`/`ledger-search` 的 `DEFAULT_STATUSES` 默认值；`serializeArchiveFrame(frame, words)` 必填、`assertArchiveFrame`；`prepareArchiveForPublish(path, words, …)`；`archiveAfterAppend`/`framesAfterAppend`/`reuseAfter` 收词表。
3. 词表：`LEGACY_LANG`、`MARKED_LANG`、`criteriaVocabulary`、`PARSE_FRAME`、`LEXICON.roundQualified`。改写其余直接引用；消息建议按台账拼写（`review-note.ts`、`append-edit.ts`、`relabelAdvice`）。
4. I4 等价性单测；`parseAsBody`（视复杂度）。
5. 门禁：`ZH_VOCABULARY`/`EN_VOCABULARY` 标识符与 `VOCABULARIES.zh/.en` 在 src（除 vocabulary.ts）零次；自测一条故意违规。
6. 测试侧：`tests/` 里调用改签名函数的地方补传 `ZH_VOCABULARY`（测试可以引用）。
7. 定向：`english-*`、archive、close、compact、reopen、body、narrow、vocabulary-literals；typecheck；提交 `fix(vocabulary)`。

## 阶段 2：消息称呼小节只走 `sectionName`（§2、§6 M3）

1. 失败测试：半英文台账（英文声明 + 中文结构）上 `sync --blank-lines`、`sync --guide`（两类报错）、已关闭行 `close --note` 的附录围栏报错、`list --all` 分组标题用实际标题；纯英文/纯中文不变。
2. `Words.sections` → `sectionTitles`；`sectionHeading(words, role)`；改写写标题点与消息点。
3. 门禁：`sectionTitles` 标识符/字符串键只在 vocabulary.ts 与白名单（精确计数）。
4. 定向 + typecheck；提交 `fix(messages)`。

## 阶段 3：重复小节由 adopt 合并（§3、§6 B1、B2、I5–I8、M4）

1. 失败测试：重复附录（同拼写/异拼写）早退路径合并；重复附录 + 别的错误走转换不再拒绝；第二个正文/怎么用有散文时合并；状态口径重复仍拒绝；开放块拒绝；`APPENDIX_AUTO` 规则；附录里有 close note 时可合并；`source L` 指向用户行；`--strict` 失败警告的诚实报告；E112/W266 重复的 `next`；写命令拒绝重复附录统一措辞带 `next`。
2. `src/merge-sections.ts`：`mergeDuplicateSections(ledger) → { lines, origin, merged } | { refusal } | undefined`。
3. planner 以合并台账为基准；`adopt()` 收 `origin`，`userLine()`。
4. `diagnostic-classes.ts` 导出 `strictFailures`，`check --strict` 改用。
5. `duplicateAppendixProblem` 统一。
6. 定向 + typecheck；提交 `feat(adopt)`、`feat(check)`。

## 阶段 4：黄金、文档、门禁

1. `npm run golden`；差异用 `golden.mjs audit` 逐例分类，`record --rebless-retired`；提交 `test(golden)`。
2. 文档：`docs/spec.md` 新增 §3.7；skill references（`sectionName`/W266/E112 next、adopt 合并）；CHANGELOG；help（若有）。
3. 全量 `npm test`、win32 模拟、growth-gate（worktree 构建上一版 main 基线）、real-ledger-probe（三份真实台账）、三份 `adopt --dry-run`。
4. 独立代码审阅子代理 → 修复 → 提交。
5. handoff（第十二轮一节、第十轮移到 history）→ ff 合入 main → build → push → CI 逐 job。
