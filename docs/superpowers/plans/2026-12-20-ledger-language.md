# 计划：台账语言的两层规则（第十一轮）

规格：`docs/superpowers/specs/2026-12-20-ledger-language-design.md`（§12 是审阅修订）。分支 `feat/round11-ledger-language`。审计基线：worktree 里由上一版 main 构建的 `.dist-r11-base`。

每阶段：定向测试 → typecheck → 黄金 verify（有意变化走 `golden.mjs audit` + `record --rebless-retired`，分类写进提交说明）→ 一次提交。

1. **词表收口（§2、I5）。** 读用词表 `LEXICON`、起始状态词、生成文字的读者改用 `bothSpellings`（close-note/criteria-record/kept-body 标题、复核标签族、丢失记录、判据标签）；门禁改为 AST 计数、字符串归零、正则精确白名单。中文台账零差异。
2. **小节角色统一（§3、B1、I2；#426、D5）。** `sectionRoleOf`；`withRoles` 一遍查表；`isCoreSectionTitle`、附录标题正则、W266、move-evidence、ledger-search 的消费者；E112 重复消息点名实际标题。
3. **消息称呼小节与标签（§4；#425）。** `sectionName(ledger, role)`；诊断、回执、show/read 提示的标签按台账词表；`list`/`show` 说明句改英文（§1）。
4. **`show --label`（§5；#427）。**
5. **关闭格含义（§6、B2、M2、M3；D2）。** `closedCellIsCriteria`；reopen 恢复归档写 `**关闭理由**`；close 回执。
6. **`new` 的语言（§7、I7；#428、D4）。**
7. **adopt 报告英文（§8、I6；#429、D1）。** adopt 内部角色比较改为角色。
8. **外语拼写清单（§9、I3、I4、M1、M5；D6）。** `foreignSpellings` 供 W293 与 adopt；删除 `respell.ts`。
9. **文档与收尾。** `docs/spec.md` §3.5、技能参考、CHANGELOG、帮助；全量测试、win32 模拟、黄金、增长门禁、真实台账探针；合入 main、推送、CI、重建全局、handoff。
