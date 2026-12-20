# 计划：附录有歧义时读照常认、写只拦一处、原因只说一次（第十四轮）

规格：`docs/superpowers/specs/2026-12-20-appendix-one-reading-design.md`。每阶段 TDD（先在 `tests/cli/appendix-ambiguity.test.ts` 写失败用例、确认失败原因），阶段末跑受影响测试并提交。

1. **阶段 C（#435）**：`appendixRefusal` 挪到 `cli-result.ts`，`planRefusingAppendix`、close、`sync --criteria-items` 共用；`move-evidence.ts` 改用 `requireWritableAppendix`，body planner 用 `planRefusingAppendix("body --move-evidence", …)`。旧用例 `move-evidence.test.ts` 的 exit 2 断言改为 3。
2. **阶段 A + 守卫（#436、N2–N5）**：去掉 `close-notes`、`section-claims`（`cuts`/`ordinary`/退休槽）、`sectionOwners`、`drop` 的「附录恰好一个」；`ledger.ts` 加 `appendixWriteRefusal`（全文比较，原地改正文块标题除外），`marker-provenance.ts` 的 `appendixWriteGuard` 在执行器 `unprovenMarkers` 处一行接入；`compact --closed-records` 在第一个要处理的号前问门；`sync --fix-hashes` 跳过有歧义附录的行。旧用例 `section-claims.test.ts` 改为在重复附录下认出槽。
3. **阶段 B**：`computeCloseNotes` 整帧吞掉被注释/raw HTML 整体遮住的帧；`namedHiddenHeadings`（解析期 W262 + raw，`checkAppendix` 共用）；check 抑制被点名行的 W273；`closeNoteProblemText` 统一六处写入方的说法。
4. **门禁**：typecheck、全量、win32 模拟、黄金（先 `node scripts/build.mjs --out .dist-test`；差异按 `golden.mjs audit` 逐例审计后 `record --rebless-retired`）、增长门禁、真实台账探针与三份 `adopt --dry-run`。
5. **独立代码审阅**，修复后合入 main、`npm run build`、push（本轮已授权）、逐 job 查 CI、更新交接与 `docs/spec.md` §3.9。
