# 第四十三轮：多 agent 稳健性（设计）

日期：2026-12-03。状态：**设计已定**（独立审阅折入；随第四十二轮之后在同一分支实现）。依据：测试者 #277、#279、#281（`issuemd_dogfooding/issue-20261124.md`）。

## owner 裁定（2026-12-03，会话中）

- **#277**：台账一律要求经 issuemd 写，agent 直接整份写回属违规，只在模型异常时偶发。**不拒绝、不硬拦，只给 warning 提示；不加额外状态文件；不检查编号倒退。真出现整份倒退就认——这不该由 issuemd 保证。**
- **#281**：按建议，重试时按帧内容复用，只补差异；`check` 让「未被台账认领的帧」可见。
- **#279**：按建议，compact 令牌改为绑定「要搬哪些块」的意图，锁内按最新字节重新规划，块都在且内容未变就照搬。

目标：issuemd 自己的写者之间，并发与崩溃重试都不产生重复帧、也不因无关写入作废长事务；中途失败留下的半成品在 `check` 里可见。
非目标（按 owner 裁定不满足的 #277 判据）：#277 判据 1、2、6、8、9、10；归档帧删除（归档只增不减，第四十轮裁定）；`lock` / 冻结动词。
反目标：为提高 compact 成功率而静默扩大或改变搬移范围；为去重而改写已发布的帧。

## 取舍（独立审阅后修订）

- #277：备选「本机状态文件 + 编号倒退时硬拦」「任何外部改动都硬拦」「把记录写进台账或归档头」均被否：前两者违背 owner「不加文件、不拦」；第三种会随整份回滚一起退回。
- #281：备选「帧头记 `base=<台账快照>`，发现旧帧就拒绝」被否（要人处理）。
- #279：备选「`--rebase-on-change` 自动按新快照重规划」被否（会静默扩大范围）；「独占锁 / 冻结写者」被否。
- **令牌格式（审阅 C1）**：不透明的 v2 哈希拿不到「预演了哪些 id」，无法限定范围也无法点名变化项。新令牌 **v3** 明文带每项意图 id / section 与每项摘要：`v3:<date>:<items>:<hash>`，`items` 形如 `3=ab12cd34,5=…,s-外移的小节「TITLE」=…`（id 或 section 的帧标题，`=` 后 8 hex）。`hash` 是 date + items + 版本的全量 sha256，防篡改。旧 v1 / v2 令牌照旧规则校验（两者都绑 snapshot；v2 前缀也被 close 与 `body --from-manifest` 共用，不动）。
- **防重放（审阅 C2）**：意图项除「搬哪些块」外还带「该 id / section 现有指针数与各指针 sha16」。`--from-archive` 之后指针消失，重放同一枚令牌必然不匹配（exit 4）；崩溃后原样重试则指针未变，仍可复用。另加日期窗口：令牌日期与今天相差超过 1 天即 exit 4，提示重新预演。

## D1 #281：重试复用未认领的帧，只补差异

现状：`commitWithArchive` 先 `publishFrames`（归档）后 `writeAtomically`（台账）。崩溃在两步之间时帧已发布、台账无指针、载荷仍逐字在台账里（`orphanFrames` 因此豁免，`check` 0/0）。重试前若有人写入，重试按新字节规划出更大的一段，`planFrames` 认不出旧帧，于是再发一帧；旧帧变成 W279 孤儿，同一批旧轮次在归档里存两份。

改为（**范围：只覆盖 `evidence` 与 `section` 帧**；close 的 `body` / `criteria` 帧每个 id 只允许一条指针（ledger-check.ts ~870），不能拆两帧，维持现有的「整帧相同则复用」+ D3 的可见性）：

1. **找未认领帧**：对每个要写的帧，在 `prepared`（当前归档字节）里找同 `kind` 的未认领帧：
   - `evidence`：同 `key`；没有旧指针时也按帧内容找（`evidence` 的 key 由指针决定，老逻辑保留）。
   - `section`：先按同 `key`；**没有指针时按帧标题 `### 外移的小节「TITLE」（issuemd 外置，勿手改）`** 找（section 的 key 是 `s-<hash(heading+payload)>`，并发追加后会变，按 key 永远命中不了）。
   - 「未认领」的口径与 `orphanFrames` 的 `named` 完全一致：台账里的 `issuemd:archived` 标记、kept-body 与 body 帧载荷里的标记、close-note 指针都算认领。已有活标记指向的帧**不得**复用（否则同一正文出现两个同 `(kind,key,sha16)` 标记，触发 W278）。
2. **块对齐的复用判定**：复用载荷必须**恰好等于本次计划中若干完整、相邻的块**（块之间还有空行/分隔线时，它们留在台账里，不进任何一帧）。判定用逐行相等（不靠 sha16 前缀，避免同 key 内前缀碰撞）。超集（旧帧比本次要搬的多）与跨块边界的帧**不复用**——指向它会读回多余文字；这种情况留下 W279，写进已知限制。
3. **拆分**：本次搬移拆成 [`前差异`, `复用`, `后差异`]（复用落在中间时是 3 段）。复用段只加指针、不重发帧；差异段各发一个帧。指针块按现有 `外移记录` / `外移记录 2` / `外移记录 3` 编号规则排列。回执与 `--json` 说明：`reused frame sha256 … (left by an interrupted write)`。
4. **多个未认领帧**（连续崩溃两次）：按「最长、块对齐、互不重叠」确定性选择，每帧最多复用一次；被取代的较小帧成为 W279（已知限制，写进文档与验收）。
5. 复用帧要作为 `FrameInput` 传给 `publishFrames`（`planFrames` 认出 identity 后不追加，回读校验也覆盖它），并加入 `gateCandidate` 的 `intoFrames`。复用判断必须基于 `prepared.sha` 对应的那份归档字节。
6. 守恒证明按拆分后的帧集合做；反向 `--from-archive` 逐字节还原整段。

验收：
- `ISSUEMD_TEST_FAULT=ledger-write` 崩溃 → 另一写者追加一轮（**不在被搬的 id 上**）→ 重试：归档里同一批旧轮次只有一份，第二帧只含差异，`check` 0 warning，`show --archived` / `read --archived` / `body --from-archive` 逐字还原。
- 复用段落在中间 → 3 段指针，还原后逐字节等于原台账，再 compact 一次正常。
- 连续崩溃两次（两个未认领帧）→ 复用最长且块对齐的那个，另一个记 W279（断言文案）。
- 超集帧不复用（断言 W279 与重复内容存在，这是已知限制）。
- 第一次外移 section（无指针、key 会变）也能复用（按帧标题）。
- 正常路径（无崩溃、无并发）字节与 base 构建逐字一致。
- `check` 在崩溃当场给出 W288（D3），重试成功后消失。

## D2 #279：compact 令牌绑定意图，锁内重新规划

现状：`compactPlanToken(snapshot, options, manifest, ledgerIdentity, date)` 绑整本快照，锁内用同一 snapshot 重算，任何字节变化都 exit 4。

改为：
1. **令牌 v3**（见「取舍」）：`v3:<date>:<items>:<hash>`。`items` 每项一行语义：
   - `compact --bodies`：`<id>=<指向前缀摘要>:<run 摘要>`，run 摘要覆盖该 id 本次要搬的**有序块标签 + run payload sha256**（不是单块 sha：块之间的空行/`---` 也会随 run 进帧，必须一起被审阅）。
   - `compact --close-notes`：`co<id.N>=<sha16>`。
   - `--criteria-manifest`：`cm<id>=<cell sha16>`。
   - section：`s<帧标题>=<run 摘要>`。
   - 每项还带「现有指针数 + 各指针 sha16」（防重放，见取舍）。
2. **先限定再规划**：应用时只对令牌里出现的 id / section 做规划（`planAllOpenEvidence` 收一个 id 白名单），无关 id 规划出错不影响本次。任何意图项的规划被拒（section 改名或重名、id 被关闭、criteria 目标被 reopen）一律归 `gone`。
3. **应用流程（审阅 I4）**：锁外按最新字节重规划并核对意图 → 锁内仍按字节复查（`commitWithArchive` 现有 E130）→ 若锁内发现字节已变，放锁、重来，最多 3 次；每轮都重新核对意图。不把 parse / 计划 / gate / 守恒证明搬进锁内（`LOCK_WAIT_MS` 只有 2 s，会把失败转嫁给其他写者）。
4. **比较结果**：
   - 完全相同 → 按新字节搬，其他条目的改动原样保留；守恒证明在新字节上照做；回执与 `--json` 写 `applied on newer bytes (preview snapshot X → Y)`，并用 note 点名「预演之后才变得可搬、但不在本次范围」的 id。
   - 不同 → exit 4，`reason: "plan-changed"`，`--json.changed: [{id, label, why: "changed" | "gone" | "added"}]`（依靠 v3 明文 items 点名），台账字节不变。
5. 应用时按 D1 拆出的指针形状可能与预演 diff 不同（预演之后才出现未认领帧）；归档状态不进令牌。写进 `compaction.md`。
6. 单条的 `body --to-archive` / `section --to-archive` 仍用 `--if-unchanged S` 绑整本快照，**不在 D2 范围**；文档写明这一差别。
7. 旧 v1 / v2 的 compact 令牌按旧规则校验；新令牌一律 v3。过渡期：至少一个版本周期保留旧校验。

验收：
- 预演只搬 #3 的旧轮次，期间改 #4 → 应用成功，#3 搬走的块与预演逐字一致，#4 的改动完整保留。
- 期间改 #3 的被搬块 → exit 4 `changed`，点名 #3 与标签，台账不变。
- 期间给 #3 追加一轮使另一块变为可搬 → exit 4 `added`（**不**静默扩大）。
- 期间把 #3 关闭 / 把 section 改名 → exit 4 `gone`。
- 预演 → 应用 → `body --from-archive` 搬回 → 再用同一令牌 → exit 4（防重放）；日期差 > 1 天 → exit 4。
- 600 KB 台账 + 每秒追加**不在计划内 id** 的写者，20 次「预演 → 应用」成功率 ≥ 90%，每次 `check` 0 error；追加方的 exit 4 比例不劣于 base 构建；持锁时长有上限（实现方记录实测）。
- 只用 `--close-notes` 的 compact 同规则（含 `changed` 点名）。
- `--dry-run` 输出与 `nextCommand` 契约不变（令牌自身的形状除外）。

## D3 #277：只做提示与契约

改为：
1. **未认领帧可见**：`check` 新增 advisory **W288**（`STRICT_EXEMPT_WARNINGS`、`check-codes.md`、SKILL.md advisory 清单、`check --help`）：
   - 只对 `evidence`、`section`、`close-note` 三种帧判定（`body` 排除：reopen 之后与崩溃现场无法区分；`criteria` 排除：载荷不逐字出现在台账里，且与 reopen 历史相同）。
   - 判定：归档里有该帧、台账任何位置都没有认领它的标记 / 指针（与 `orphanFrames` 同一套 `named`）、且载荷逐字出现在台账里（`orphanFrames` 的 `standsVerbatim`）。expunged id 的帧沿用现有豁免。
   - 文案中性（审阅 C3）：`archive frame <kind> #<key> sha256 … is not claimed by the ledger; its text still stands in the ledger (restored, or left by an interrupted write)`。`--json.archive.unclaimedFrames`。
   - **已知误报**：`--from-archive` / `reopen` 之后不再改动、且没有再外移的帧会持续报 W288（它与崩溃现场不可区分）。这是 owner「只做提示」的直接结果；三份真实台账的实测计数写进验收与 handoff。
2. **契约文档**：`concurrency.md` 与 SKILL.md 写明：台账只经 issuemd 写；issuemd 写者之间的并发安全；issuemd 之外的整份写回不受支持，发生时以磁盘内容为准（包括编号可能被复用），issuemd 不检测也不恢复。
3. **文档措辞**（#281 判据 5）：`compaction.md:35/173` 与 `cli.ts:2685/2689/2699` 的「a retry reuses it」限定为「当台账字节未变、或该帧是 evidence/section 且可块对齐复用时」。
4. 不做：状态文件、generation、编号倒退检测、expunge 目标的未认领行检查（中途失败没有台账记录可定位目标；重试幂等，`appendedRows: 0`；判据 10 标为实现方裁定，待 owner 复核）。#277 判据 1、2、6、8、9、10 据此不满足。

验收：close 在锁内复查处被外部替换、exit 4 后，若该帧是 evidence/section 则 `check` 报 W288 并点名帧；`--from-archive` 恢复过的 evidence/section 帧也报 W288（已知误报，计数写进 handoff）；`body` / `criteria` 帧不报；正常台账不新增 warning（除上述恢复过的帧）；`--strict` 不因 W288 失败；SKILL.md 与 `concurrency.md` 含契约段。

## 与第四十二轮的接口

- 第四十二轮的 `retry()` 信封由本轮 `plan-changed` 复用：`changed: [{id, label, why}]`；`reason` 枚举已在 B1 定义。
- 新码 W288 与第四十二轮的 W286 / W287 一起登记：`STRICT_EXEMPT_WARNINGS`、`check-codes.md`、SKILL.md 的 advisory 清单（`#207` 绑定）、`check --help`。
- 统计口径：`check --json.size.strayAppendixBytes` 不因 W288 改变。

## 受影响测试（审阅 I7）

- `round37-compact.test.ts:142-144`、`round40-plan-path.test.ts:91-94`：原本期望「改无关内容 → exit 4」，在 D2 下改为成功；改成断言成功 + 其余条目未变。
- `round39-plan-date.test.ts:83-95` 直接调用 `compactPlanToken(snapshot, …)`：改为 v3 生成器。
- `round40-plan-path.test.ts` 的 ledgerIdentity 绑定：保留为回归（v3 仍绑身份）。
- 新增 `src/round43-*.test.ts`，覆盖上文每条验收。

## 留给实现方

- v3 `items` 的精确编码（需可解析、无歧义、单行；section 标题含 `=` / `,` 时的转义）。
- D1 的块对齐判定复用 `orphanFrames` 的 `standsVerbatim` 索引；多个候选帧的选择算法细节。
- D2 的「指针数 + sha16」在 items 里的紧凑编码；重试 3 次的退避。