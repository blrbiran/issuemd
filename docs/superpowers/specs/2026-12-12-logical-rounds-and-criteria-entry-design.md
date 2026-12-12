# 逻辑轮分组、判据入口与可执行文案

日期：2026-12-12。对应反馈 #332、#239、#324、#336、#337（#253/#262 为顺手补齐的文案）。

## 目标

1. `--keep-latest N` 的 N 以**逻辑轮**为单位，而不是 append 的 `issuemd:seq`。同一显式轮号被两次 `body --append` 写成相邻两块时，两块是一个不可拆单位。选择规则变化必须与旧预览令牌的迁移同批发布：旧预览永远不能应用新选择。
2. `**验收判据**（限定语）` 在正文里没有精确 `**验收判据**` 时就是当前判据来源；写入动词对唯一、可证明的近邻判据别名（如 `**验收标准**`）在写入前就地改名。批量修复可只作用于指定 id。
3. 照抄提示必须能跑通：拒绝文案不再输出语法占位符 `--status S`；JSON 写入文档不再教人把 `snapshot` 当应用令牌。

## 非目标

- 不做通用计划制品（v4）、块级并发或新的归档格式。
- 不把任意近邻标签自动当判据；只处理可证明唯一的形态。
- 不改 `--block`：它仍是逐块点名，不参与逻辑分组。
- 不移动 #322 的原位指针桩，不重启 #307/#320 的后缀号模型。

## 现状与复现

### #332

隔离夹具（`TEMPLATE.md` 复制两份，`new` 后两次 append 同一 `第 99 轮`、同日）：

```
body L.md 1 --to-archive --keep-latest 1 --dry-run
#1 order: stamps
#1 move L57-L57 ... **复核记录（2026-12-11 第九十九轮）** [round 99, 2026-12-11]
#1 keep L54 **验收判据** [stop label]
#1 keep L59 **复核记录（2026-12-11 第九十九轮）2** [latest 1]
```

`body --all-open` 与 `compact --bodies keep-latest=1` 同样只搬走前半段；`check` 0 error / 0 warning。根因在 `rankRoundBlocks`：`stamp` 分组只认 `issuemd:seq`，`order.round` 不参与同轮判断。

### #239 / #324

- `**验收判据**（全局）` + 列表：`labels` 含 `验收判据（全局）`，但 `criteriaItems` 为 `[]`，普通 `check` exit 0、只有 W261，`--strict` exit 3。W261 已点名行号并给 `body --relabel`。
- `new --body-file` 带 `**验收标准**`：落盘后 `criteriaItems` 仍为空，必须再跑一次整文件 `sync --criteria-labels`；`--id` 不支持。
- `--label 现场` 等括号标签已可寻址（第八十一轮），本轮不再改。

### #336 / #337

- `skills/issuemd/references/writing.md` 的 JSON 段仍写 “`snapshot` is what you pass to the next `--if-unchanged`”，与受审写入的 S-I 规则矛盾。
- `close` 的六处拒绝文案仍把 `--status S --criteria TEXT` 当可复制命令；用户照抄得到 `'S' is not a closed status`。

## 方案与裁定

### #332：先分组，再保留

**排名单位。** 保持现有排序：有戳块按 `stamp` 升序、同戳一块；无可证明更旧的块留在 `may be newer`；可证明更旧的块按既有 legacy 顺序接在后面。每个有戳单位仍是“一次 append 写的头”，不可拆。

**合并条件。** 相邻两个有戳单位合并为一个逻辑组，当且仅当：

1. 两个单位的每个成员都在轮次头里带显式轮号（`order.round != null`，不是仅在散文中提及）；
2. 两个单位的显式轮号相同；
3. 两个单位的标签日期互不矛盾：按 rank 顺序，较早单位的日期不晚于较晚单位（任一方无日期不算矛盾；同轮跨日补记允许）；
4. 两个单位在 rank 顺序上相邻，中间没有其他单位；不跨无戳、`may be newer` 或其他轮号的边界猜组。

**整组处理。**

- `--keep` 点名组内任一块：整组保留，理由逐成员回报（被点名者 `--keep`，其余 `--keep (same round)`）；显式 `--keep` 不消耗 N。
- 组内任一块受管（`managed`）：整组保留；受管成员仍按原规则进 `skipped`，其余成员进 `kept`，理由 `same round as a managed block`。
- N 数的是逻辑组，不是 append 数。`--keep-latest 1` 在 #332 夹具上 move 0 blocks。
- 若同一显式轮号出现在两个**非相邻**的组里，`--keep-latest` 的边界若恰好把它们分到保留/搬走两侧，拒绝（exit 3）并具名：`#1 same round 99 spans 2 non-adjacent appends; use --keep-latest N to keep them together or --block LABEL`。不猜、不静默拆半。

**`order` 与 JSON。**

- `order` 新增取值 `rounds`：本次至少有一个含多个单位的逻辑组。没有合并时仍是 `stamps`。
- `--json.items[].runs[].blocks[]` 与 `kept[]` 增加 `roundKey`（`round 99, 2026-12-11`；无轮号的有戳单位用 `stamp 2`）和 `group`（1-based，按 rank 顺序从最旧到最新）。`kept[]` 仍保留 `label`/`reason`。
- 文本预演在多单位组出现时加一行：`#1 note: round 99 spans 2 appends and stays whole`。`check --json.compaction[].order` 可能出现 `rounds`，文档同步。

**选择版本与旧令牌。**

- 新选择规则版本号 `2`。只在真正的选择入口写入版本：
  - `body --to-archive --keep-latest`（单条与 `--all-open`）：把 `selection: 2` 并入 `context.operation` 摘要，S-I 因此变化；旧 S-I 的 operation 段不匹配 → exit 4，提示重新预演。裸 S 仍因 read set 被拒绝，不会落回新选择。
  - `compact --bodies keep-latest=N`：把 `selection: 2` 只放进 v1/v2 legacy token 的 options 摘要；**v3 的 checksum 签名不变**。旧 v1/v2 令牌 exit 4；旧 v3 令牌先通过签名，再由重规划后的 `compareCompactIntent` 判定：选择集合未变才可应用，变了 exit 4。
- `--block`、`body --from-archive`、其它写入不加版本。
- 文档写明：旧 `--keep-latest` 预演须重新预演。

**check / W201 一致性。**

- `check` 的 compaction 读数、W201 advice、`body --all-open`、`body` 单条、`compact --bodies` 继续走同一 `planEvidenceMove`/`planAllOpenEvidence`；因此 `check.compaction.bytes` 仍等于同一预演的搬移字节。
- 文本命令继续写 `--keep-latest 1`：分组后 1 是正确的逻辑轮数，不再硬编码“保留 1 个 append”。W201 文案在有跨 append 组时追加 `the newest round spans N appends; --keep-latest 1 keeps the whole round`。

### #239 / #324：判据入口

**读侧（#239）。**

- `criteriaOccurrencesFromLabelBlocks`：没有精确 `**验收判据**` 时，若正文里恰好有一个非空的 `**验收判据（…）` 限定块（`label` 以 `验收判据` 开头、紧跟括号、无历史词），把它当作 `kind: "canonical"` 的来源。标签键保持 `验收判据（全局）`，限定语不丢；`criteriaItems`、`criteria`、`close --criteria-from-body` 都读得到。
- 两个及以上限定块、或同时存在精确块：不猜，维持 W261/W264，提示分别点名。
- `sync --criteria-labels` 对“唯一限定块且已是当前判据”的 id 不再报“manual review”；输出 `#N: **验收判据（全局）** already provides the current criteria; rename it only if you want the exact label`，不产生 diff。
- 这改变既有行为：带限定判据的台账会从 W261 变成可关闭。属于有意变更，黄金语料按保真迁移。

**写侧（#324）。**

- `new --body-file` 与 `body --body-file`（整篇替换）在规范化后、构建候选前，若 `criteriaAliasRepair` 返回唯一 `eligible`（非限定、非历史、有列表项、无精确 canonical），把该标签行改成 `**验收判据**`（保留原有冒号与行内文字），并在 stderr / JSON `warnings` 说明 `renamed **验收标准** to **验收判据** at Ln`。
- `qualified` 形态（`**验收判据**（全局）`）不在此处改名：读侧已能读，限定语保留。
- `body --append`、`--from-manifest` 的单项追加不改名（追加不是整篇输入，改名可能制造第二块判据）；留给 `sync --criteria-labels --id`。
- 只有列表项块才自动改名；纯散文别名不提升（避免把一句话变成验收判据）。
- `sync --criteria-labels` 新增可重复的 `--id ID`（也接受逗号/范围，与 `--expunged --ids` 同解析器）；只处理选中 id，未选中的 id 一个字节不变。`--id` 指向不存在/已关闭/共享行的 id 时 exit 2 并点名。
- W261 的 pending 文案（`After applying this preview: ...`）在 `--id` 可用后指向 `issuemd sync FILE --criteria-labels --id ID`；该命令在刚落盘的台账上必须列出该条改名，不再依赖整文件扫描。

### #336 / #337：可执行文案

- `writing.md` JSON 段改为：`snapshot` 是内容基线；应用受审操作使用预览打印的 `ifUnchanged`（S-I）或 `nextCommand`，绝不把 `snapshot` 直接传给 `--if-unchanged`（除非该动词的本别就是裸内容 CAS，例如普通 `body --append`）。
- `close` 六处拒绝文案：把 `--status S --criteria TEXT` 改为“pass a closed status explicitly (for example `--status 已修`) and `--criteria TEXT`”，或分成两句：先说状态，再说判据。禁止在可复制片段里出现裸 `S`。`new-and-close.md`、`writing.md`、`check-codes.md`、`docs/spec.md` 的同类建议同步。
- 用法行（`issuemd close FILE ID [--status S]`）保留 `S` 作为语法占位符，不属于可复制命令。

## 验收

### #332

1. 夹具：同一 `第 99 轮`、同日、两次 append。`--keep-latest 1 --dry-run` 三个入口（单条、`--all-open`、`compact --bodies`）都是 `move 0 blocks`，`order: rounds`；文本有一行说明该轮跨 2 个 append。
2. `--json`：`runs[].blocks[]` 与 `kept[]` 都有 `roundKey`、`group`；两个 append 的 `group` 相同。
3. 不同轮号、不同日期、无戳或 `may be newer` 的相邻块不被合并；`--block` 行为逐字不变。
4. 同一轮号出现在非相邻组且 `--keep-latest` 会拆开时 exit 3，消息具名轮号与两个出口；不写盘。
5. `--keep` 点名组内一块时整组保留且不消耗 N；组内有受管块时整组保留。
6. 旧 S-I（来自上一构建的 `--keep-latest` 预演）应用 exit 4；旧裸 S 仍 exit 4；旧 compact v1/v2 令牌 exit 4；旧 v3 在选择集合未变时仍可应用。
7. `check --json.compaction.bytes` 等于同一选择下 `--all-open` 预演的 move 字节；`check`、W201、写入三处推荐同一命令。
8. 回归：单次 append 的普通轮次输出逐字不变；`--block`、restore、`--from-manifest` 不变。

### #239 / #324

1. `**验收判据**（全局）` + 两条列表：`show --json.criteriaItems` 为两条；`check` 0 warning；`--strict` exit 0；`close --criteria-from-body --dry-run` 可预演。
2. 两个限定块或精确块+限定块：不自动选择，W261 点名行号；`--strict` 仍失败。
3. `new --body-file` 带唯一 `**验收标准**` + 列表：预演 diff 显示 `→ **验收判据**`，stderr 说明改名；落盘后 `check` 0 warning、`criteriaItems` 非空。
4. 纯散文别名不自动改名；`--append` 不改名。
5. `sync --criteria-labels --id N` 只改第 N 条；其它 id 字节不变；未选中 id 的旧别名仍报 W261。
6. `**现场**（…）` 标签、`--before`、`--label` 的既有测试不变。

### #336 / #337

1. `writing.md` 不再写 “snapshot is what you pass to --if-unchanged”；写明 S-I / `nextCommand`。
2. `close` 六处拒绝文案不含可复制的 `--status S`；每条都给出一个合法示例或明确说“choose a closed status”。
3. 新增 lint/契约测试：拒绝文案里出现 `--status S` 即失败；skill 文档不再出现该短语（用法行除外）。
4. 照抄 `next:` / 提示中的命令在隔离夹具上 exit 0。

## 迁移与风险

- 黄金语料：分组和限定判据识别会改变既有观察。逐例验证“新结果是有意变更”，按既有保真流程重录；不批量重录、不删除语料。旧选择令牌用例改为期望 exit 4。
- 公开面：`order` 增加 `rounds`；`kept[]`/`blocks[]` 增加可选字段；`sync` 增加 `--id`。均向后兼容。`api/issuemd.d.ts.snap` 若含 `OrderSource` 需同步。
- 真实台账只读；所有写入验证在隔离夹具。

## 独立审阅要重点看

1. 分组条件是否会把“同号但不同轮”误合并；非相邻同号拒绝是否过严。
2. v3 签名不变、靠重规划比较保护，是否有旧 v3 令牌能应用新选择的漏洞。
3. 读侧限定判据的歧义边界（多块、历史、限定语丢失）。
4. 写侧自动改名是否会吞掉作者意图或制造重复判据。
5. 文案修改是否引入新的不可执行建议。
