# 第四十三轮（草案）：多 agent 稳健性（设计）

日期：2026-12-03。状态：**设计已定，待第四十二轮完成后实现**（plan 与独立审阅随下一轮走）。依据：测试者 #277、#279、#281（`issuemd_dogfooding/issue-20261124.md`，HEAD `5fdb675` 实测）。

## owner 裁定（2026-12-03，会话中）

- **#277**：台账一律要求经 issuemd 写，agent 直接整份写回属违规，只在模型异常时偶发。**不拒绝、不硬拦，只给 warning 提示；不加额外状态文件；不检查编号倒退。真出现整份倒退就认——这不该由 issuemd 保证。**
- **#281**：按建议，重试时按帧内容复用，只补差异；`check` 让「未被台账认领的帧」可见。
- **#279**：按建议，compact 令牌改为绑定「要搬哪些块」的意图，锁内按最新字节重新规划，块都在且内容未变就照搬。

目标：issuemd 自己的写者之间，并发与崩溃重试都不产生重复帧、也不因无关写入作废长事务；中途失败留下的半成品在 `check` 里可见。
非目标：防御非 issuemd 写者（#277 判据 1、2、6、8、9 按 owner 裁定不做）；归档帧删除（归档只增不减，第四十轮裁定）；`lock`/冻结动词。
反目标：为提高 compact 成功率而静默扩大或改变搬移范围；为去重而改写已发布的帧。

## 取舍

- #277：备选「本机状态文件 + 编号倒退时硬拦」「任何外部改动都硬拦」「把记录写进台账或归档头」均被否：前两者违背 owner「不加文件、不拦」；第三种会随整份回滚一起退回，等于无保护。
- #281：备选「帧头记 `base=<台账快照>`，发现旧帧就拒绝」被否：要人处理，违背「尽量不要人干预」。
- #279：备选「`--rebase-on-change` 自动按新快照重规划」被否（会静默扩大搬移范围）；「独占锁 / 冻结写者」被否（多 agent 下等于串行化所有写者）。

## D1 #281：重试复用未认领的帧，只补差异

现状：`commitWithArchive` 先 `publishFrames`（归档）后 `writeAtomically`（台账）。崩溃在两步之间时，帧已发布、台账没有指针、载荷仍逐字在台账里（`orphanFrames` 因此豁免，`check` 0/0）。重试前若有人写入，重试按新字节规划出更大的一段（例如 40 轮而非 39 轮），`planFrames` 认不出旧帧，于是再发一帧；旧帧载荷进了新帧，旧帧变成 W279 孤儿，同一批旧轮次在归档里存两份。

改为：
1. 发布前，对每个要写的 evidence / section 帧（同 `kind` + `key`），在归档里找**未被认领**的帧：台账里没有指向它的 `issuemd:archived` 指针，且载荷逐字连续地出现在本次要搬的行里。
2. 找到时**复用**：本次搬移拆成「复用帧覆盖的行」与「其余的行」，前者的指针指向已有帧（不重发），后者照常发新帧。指针块数随之可能从 1 变 2（`外移记录` 与 `外移记录 2`），读回（`show --archived`、`--from-archive`）按指针逐帧取，逐字还原。
3. 回执与 `--json` 说明复用：`reused frame sha256 … (left by an interrupted write)`。
4. 守恒证明（`compactConservation` 等）按拆分后的帧集合做，反向还原仍须逐字节等于原台账。
5. 适用范围：`compact`、`body --to-archive`、`section --to-archive`、close 的正文 / 判据外移帧。close-note 帧有自己的 key 去重，维持现状。

验收：`ISSUEMD_TEST_FAULT=ledger-write` 崩溃 → 另一写者追加一轮 → 重试：归档里同一批旧轮次只有一份（第二帧只含差异），`check` 0 warning，读回逐字；无崩溃、无并发的正常路径字节与现在完全一致；重试时台账字节未变的既有「整帧复用」路径不回退。

## D2 #279：compact 令牌绑定意图，锁内重新规划

现状：`compactPlanToken(snapshot, options, manifest, ledgerIdentity, date)` 绑整本快照，锁内用同一 snapshot 重算，任何一个字节变化都 exit 4。

改为：
1. 令牌输入改为：`ledgerIdentity`、options、manifest 摘要、date，加上**意图**——预演决定搬移的每一项 `(kind, id 或 section 标题, 标签, 块内容 sha256)`，按稳定顺序排列。不再含整本 snapshot。
2. 应用时在锁内：读最新字节 → 用同一 options 重新规划 → **只取预演里出现过的 id / section** → 比较这些项的搬移集合与令牌意图：
   - 完全相同 → 按新字节搬（其他条目的改动原样保留），守恒证明在新字节上照做；
   - 不同（某块内容变了、消失了，或因新追加使同一 id 多出可搬的块）→ exit 4，`reason: "plan-changed"`，`--json` 带 `changed: [{id, label, why: "changed"|"gone"|"added"}]`，文本逐条点名。不静默扩大或缩小。
3. 预演之后才变得可搬的其他 id 不在本次范围（下一次预演再说）。
4. 旧格式令牌（v1 绑 snapshot）继续按旧规则校验一个版本周期，文档写明。
5. `compaction.md` 写明新语义：「the token binds what moves, not the whole file; edits elsewhere do not void it」。

验收：预演只搬 #3 的旧轮次，期间改 #4 → 应用成功，#3 搬走的块与预演逐字一致，#4 的改动完整保留；期间改 #3 的被搬块 → exit 4 并点名；期间给 #3 追加一轮使另一块变为可搬 → exit 4（`added`）；600 KB 台账 + 每秒追加的写者，20 次「预演 → 应用」成功率 ≥ 90%，每次 `check` 0 error。

## D3 #277：只做提示与契约

改为：
1. **未认领帧可见**：`check` 新增 advisory **W288**：归档里有帧没有被台账认领、但载荷仍逐字在台账里（今天被 `orphanFrames` 静默豁免的那类）→ `archive frame <kind> #<key> sha256 … is not claimed by the ledger (an interrupted write); re-running the same command reuses it`，`--json.archive.unclaimedFrames`。覆盖 close、compact、外移在台账写入前失败的中间态（#277 判据 7）。
2. **契约文档**：`concurrency.md` 与 SKILL.md 写明：台账只经 issuemd 写；issuemd 写者之间的并发是安全的；issuemd 之外的整份写回不受支持，发生时以磁盘内容为准（包括编号可能被复用），issuemd 不检测也不恢复。
3. 不做：状态文件、generation、编号倒退检测、expunge 目标的未认领行检查（中途失败没有台账记录可定位目标；重试本身幂等，`appendedRows: 0`）。#277 判据 1、2、6、8、9、10 按 owner 裁定不满足，复测时据此对齐。

验收：close 在锁内复查处被外部替换、exit 4 后，`check` 报 W288 并点名帧；重跑原命令成功后 W288 消失、归档不重复；正常台账不新增 warning；SKILL.md 与 `concurrency.md` 含上述契约段，`--strict` 不因 W288 失败。

## 留给实现方

- D1 的「逐字连续出现」判定复用 `orphanFrames` 的 `standsVerbatim` 索引；拆分后指针块的标签编号规则沿用 `外移记录 k`。
- D2 意图项的块标识对 section 与判据 manifest 的具体取法（标题 + 内容 sha / id + cell）。
- D2 旧令牌的过渡期长度。
