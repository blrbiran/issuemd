# 已关闭历史的清理与守恒（设计草案，供第四十轮实现）

日期：2026-12-02（第三十九轮写，第四十轮实现）。来源：dogfood #235 #245 #246 #247 #249 #250 #256 #216。分诊见第三十九轮 handoff。

## 1. 意图

台账只增不减的部分（已关闭表行、附录里的 close-note 帧、归档帧）现在没有任何动词能安全移出；手工删掉，`check` 又看不出来。目标是：**每一种会长大的历史都有一个带预演、可回读的移出动词，并且手工删除能被 `check` 发现**。

## 2. 目标 / 非目标 / 反目标

- 目标：关闭行退役（#246）、退役以外的缺号可见（#245）、close-note 帧外移（#235）、判据指针不再被静默丢弃（#249）、附录游离正文可见（#247）、占号提示口径统一（#250/#256）、改标签名（#216）。
- 非目标：把归档帧从 `<stem>.archive.md` 再搬到别的文件（#246 判据 3）——见 §9 待裁定。
- 反目标：在台账之外存状态（`.issuemd-state.json` 之类）：换 clone、经 git 后对不上；为降低噪声而让守恒检查默认关闭。

## 3. 关闭行退役：`expunge`（#246）+ 缺号检查（#245）

### 3.1 退役记录
台账头部（高水位 marker 旁）新增一行 `<!-- issuemd:retired: 3,5-9 -->`：id 列表，升序、区间压缩。只有工具写；手改由 `check` 校验格式（E 级）。

### 3.2 动词
`issuemd expunge FILE ID [ID…] --to PATH (--dry-run | --if-unchanged S[-I])`
- 只接受单号的已关闭行；合并行/区间行 exit 2 并点名 `split`；仍有 kept-body 指针、criteria 指针或附录归档的行 exit 3 并点名 `prune --to-archive` / `close --criteria`（先把挂着的东西处理掉）。
- 写入顺序：先把表行（原字节）追加到 `PATH`（不存在则新建，文件头一行说明来源台账与日期），fsync；再在单锁下改台账：删行、更新 retired marker。崩溃后重跑：`PATH` 里已有逐字节相同的行就不再追加。
- `--dry-run` 打印删去的行、目标文件增量字节；`show ID` 之后报 `#ID was retired (see retired marker)`，exit 1。
- 退役 id 永不再分配（高水位不变）；正文对它的引用不报 W271。

### 3.3 缺号检查（新码，暂名 W282，advisory 之外？见 §9）
- 对 `1..high-water` 中既不在任何表行（含合并/区间行）里、又不在 retired marker 里、也不是已知的跳号（`new` 跳过的保留号，现有 W271 口径）的 id，`check` 每台账一条汇总：`ids missing from the tables: 3, 7 (not retired); run 'issuemd sync FILE --retired' to record existing gaps`，`--json` 带 `missingIds`。
- `sync FILE --retired`（预演/确认两段式）把当前全部缺号一次登记进 retired marker：老台账接入时只做一次，之后不刷屏。
- 回归：W265（最大 id 被删）、W271、W278 不变。

## 4. close-note 帧外移（#235）

- `compact FILE --close-notes keep-latest=N` 与单 id `close FILE ID --notes-to-archive --keep-latest N`：把较旧的 `### 关闭复核记录 #ID（日期）` 帧搬进 `<stem>.archive.md` 的 `kind=close-note` 帧，原位留一条指针（复用 evidence 帧的指针与回读机制）；`show ID` 能读回。
- 修 `compact --section` 与 `section --to-archive` 互相推荐的循环提示：受管帧所在小节的拒绝文案直接点名 `--close-notes`。
- note key 断号（同 id 出现 1.1、1.3，没有 1.2 也没有指向 1.2 的指针）报 W（暂名 W283，advisory），点名 id 与缺的 key。整组帧全被删、无痕的情形不检测（交给 git）。
- `check --json.size` 增加按 kind 的附录帧计数与字节。

## 5. 判据指针不再被静默丢弃（#249）

- 单元格是 `（全文已外移）` 且有 criteria 指针时，`close FILE ID --criteria TEXT`：
  - 默认 exit 2：`#ID's criteria are in the archive file; pass --replace-archived-criteria to drop the pointer (the frame stays and becomes an orphan), or restore it first with 'close --criteria-from-archive'`。
  - 带 `--replace-archived-criteria`：照写并删指针，W279 立刻报该孤儿帧（今天要等下一次外移）。
- 外移写新 criteria 帧前，查同 `(kind, key)` 的无指针帧：载荷相同 → 复用并补指针；不同 → exit 3 点名两帧 sha16。

## 6. 附录游离正文（#247）

- 附录里，受管帧（close-note、criteria-items 记录、evidence/section/criteria 指针块、kept-body 归档）end 之后、下一个标题之前的非空行，报 W（暂名 W284，**不是** advisory），带行号区间与字节数；`check --json.size.unattributedBytes` 计入。
- 出口（文案给出）：在其上方加一个 `###` 标题，再 `section --drop` 或 `section --to-archive`。不新增动词。

## 7. 占号提示口径（#250 #256）

- W271 对「≤ 高水位但无表行」的 id 改说 `#N was registered and its row was removed (or retired)`，不再建议 `new --id N`（会撞 W211）。retired 的 id 不报。
- `new` 因正文前向引用跳号时，`--json` 带结构化 `skipped: [{id, cited: [{line}]}]`，文本 note 写明 `if #N is this new issue, use --id N`。不自动分配 H+1（会与外部台账编号撞语义）。

## 8. 改标签名（#216）

`issuemd body FILE ID --relabel "OLD" --to "NEW" [--occurrence K] (--dry-run | --if-unchanged S)`：只改第 K 个 OLD 标签行的标签名（保留冒号后文字、行尾章），其他字节不动。NEW 与现有标签重复时 exit 2；OLD 是判据标签而 NEW 不是（或反之）时 exit 2（改判据归属要走 `body --body-file`）。

## 9. 待 owner 裁定

1. W282（缺号）是否 advisory：建议 **advisory**——老台账接入前会大量出现，`sync --retired` 一次登记后才有信号；改为非 advisory 会让 `--strict` 在接入当天变红。
2. `expunge` 的目标文件格式：建议纯 Markdown（标题 + 原表头 + 行），不做 issuemd 可解析的台账格式；要不要支持 `show --retired-from PATH` 读回？建议不做。
3. #246 判据 3「把归档帧搬到别的文件」：建议不做，归档文件本身就是外移目的地；如需减小归档文件，用 git 历史。
4. close-note 外移是否默认保留最新 1 条：建议 `keep-latest` 必填，不设默认。

## 10. 方案取舍

- #245：快照文件（测试者方案）——否，状态在台账外；全量缺号报警——否，老台账刷屏；**retired marker + 一次登记**——采用。
- #246：`prune --drop-row`——否，prune 的语义是「已关闭项的正文归档」，混进删行会让守恒证明变复杂；**独立 `expunge` 动词**——采用。
- #247：新 `stray` 动词——否，`###` + `section` 已能处理；**只报警 + 给出口**——采用。

## 11. 独立审阅后的修订（本节优先于 §3–§8）

审阅：3 blocker + 6 should-fix，全部折入如下。

- **B1 写入顺序**：`expunge` 沿用 spec §7.2a 外部文件写入顺序——锁外读与门禁 → 加锁 → 锁内重读比对快照（不同 exit 4）→ 整文件原子替换目标文件（`O_NOFOLLOW`、`nlink===1`、同设备，与 archive-file 同一套保护）→ 回读核对 → 替换台账。目标路径等于台账本身、任何 `*.archive.md`、或另一本可解析的 issuemd 台账时 exit 2。崩溃重跑：目标里已有逐字节相同的行就不再追加。
- **B2 高水位**：退役 id 计入 `maxIssueId`、`new` 取号与 `--id` 拒绝（`new --id N` 遇退役号 exit 2，`reopen N` 报 `no such issue`，并提示已退役）；`expunge` 在台账没有高水位 marker 时先补写一个；W265 把退役 id 视为仍在。
- **B3 判据帧去重**：只在「单元格当前是（全文已外移）而指针丢失」时认领：同 `(kind,key)` 的帧中**最新一个**与本次载荷相同 → 补指针、不写新帧；否则照常追加（reopen 后的历史帧合法）。`--replace-archived-criteria` 之后的孤儿判定：criteria 帧若是该 id **最新**的 criteria 帧、且单元格不以（全文已外移）结尾、且台账里没有该载荷，报 W279（只看最新一帧，历史帧不报）。Orca 的 4 对「内容等价、字节不同」孤儿：比较时按 `criteriaItems` 条目化后相等即认领（#249 判据 3）。
- **S1**：`expunge` 拒绝仍有 close-note 帧的 id（exit 3，提示先用 §4 外移 note）；外移后的 note 帧仍按 §15.2 保留号（见 S2）。
- **S2 close-note 外移接入点**：`FRAME_KINDS` 增加 `close-note`，key 形如 `ID.seq`（`validFrameKey` 扩展）；`archivedReferences` 与 `new` 的 note 保留号都读归档里的 close-note 帧；W279 覆盖 close-note 孤儿；`closeNotesPreserved` 的守恒改为「台账内帧 + 带指针外移帧」的并集逐字节不变；旧客户端遇到未知 kind 的行为按第三十六轮 W277 规则实测后写进 spec（预期：旧客户端报 W277，安全方向）。
- **S3 占号口径**：`new` 跳号时把跳过的号写进 `<!-- issuemd:skipped: … -->` marker（与退役分开）；W271 文案按三类区分：退役 / 跳过 / 其他（「行被移除」）。W282 排除退役、跳过、`ledger.cited`（W225 表格号段）与 note 保留号；没有高水位 marker 的台账以表内最大 id 为上界。删掉被引用的行仍由 W271 报，W282 不重复。
- **S4 W284 边界**：只认带 end 标记的受管帧（close-note、criteria-items 记录）与指针块（指针块以其 marker 行为结束）；kept-body 归档（无 end 标记）之后不报；围栏与 HTML 注释内的行不算；新字段 `size.strayAppendixBytes`，不改 `unattributedBytes` 含义。
- **S5 术语**：GLOSSARY 的「Retired range」已指关闭表区间行。新动词与 marker 改名为 **`expunge`** / `<!-- issuemd:expunged: … -->`；W282 文案用 expunged。区间行不算 expunged。
- **S6**：§5 文案改为点名真实动词（`body --from-archive` / `close --criteria-to-archive` 的逆向由实现者确认后写死）；`--criteria-file`、`--criteria-manifest` 同规则；同步改 docs/spec.md 中「不重开时用 `close --criteria` 改写，帧留作历史」一句。
- **判据折扣写明**：#245 判据 2 以「marker + 一次登记」代替快照，属主动拒绝；#246 判据 3 拒绝，按其判据 4 提供 `check --json.size.closedRows` 与 `size.archiveFrames` 并在 compaction.md 写明；#235 判据 2 只报中间断号，删最新/唯一帧不报，属主动拒绝；#247 判据 4 与 §4 改文案冲突——取 §4（打破循环提示更重要），在 spec 中注明；#256 字段名用 `skipped`（项目 JSON 一律 camelCase），预演与真写一致，方案 A 明确拒绝；#216 补：`show --label` 遇重复标签的 note 点名 `--relabel`，W275 文案点名 `--relabel`，测试矩阵覆盖判据标签、带章标签、带冒号后文字三种。
