# 第三十五轮 A：关闭不再默认丢散文、标签边界收窄、读视图口径

日期：2026-12-01
状态：设计（实现前经独立 subagent 审阅）
依据：`issuemd_dogfooding/issue-20261124.md` #191/#183（P0）、#155（P1）、#204、#200、#154/#166、#196；owner 会话裁定 D1/D3/D4（采纳推荐），D2 因实测数据改为本文的 D2′（见 §2 证据）。

## 1. D1：`close` 不再默认丢弃散文（#191、#183）

### 问题

ADR-0003 让 `close` 默认删除正文、把判据提升进表。第三十三轮加了删除回执，第三十四轮在 `reopen` 时提示「正文是骨架」，但删除发生在 `close` 那一刻、不可逆，提示只能事后出现。真实台账已因此丢过一次正文（cafe #252，靠 git 恢复）。`check` 是无状态的，无法在事后发现「正文曾经更长」，所以只能在删除前把它变成显式选择。

### 规则

一次会删除开放项正文的 `close`（默认、`--criteria-from-body`、`--status S --criteria TEXT`、`--criteria-file`、`--no-criteria`，含 `--note` 组合）在正文含**散文**时，除非带 `--keep-body` 或新增的 `--drop-body`，否则 **exit 2、字节不变**。

**散文** = 正文中可见（非围栏外隐藏、非注释）的非空行，扣除：

1. 空标签行（标签行本身无内联文字且其块无内容，即骨架 `**现象**：`）；
2. 本次将被提升进表的那一块 canonical `**验收判据**`（`criteria === fromBody` 时）；只有在判据来自正文时才扣除——`--criteria TEXT` 覆盖时正文里的判据块也会丢，计入散文。

不含散文的正文（纯骨架、纯判据）照旧直接关闭，回执不变。

拒绝文案（stderr，`--json` 时同样进 `error`）：

```text
issuemd close: #N body has K line(s), B bytes besides the criteria it promotes (labels: 现象, 根因); closing deletes them.
Choose: --keep-body (archive the body in 附录; reopen restores it) or --drop-body (delete it; git history keeps it).
```

- `--drop-body` 与 `--keep-body` 互斥（exit 2）。
- `--drop-body` 在没有正文可删时（已关闭行更新判据、已关闭项 `--note`、正文无散文）是 no-op，不报错，以便脚本统一带它。
- `--dry-run` 走同一判定（预演即拒绝，便于先看到要做的选择）。
- `--if-plan` 的 plan token 绑定选项：`--drop-body` 进入 `options`。
- 删除回执（`removed N body line(s)…`）保留；带 `--drop-body` 时末尾的 `use --keep-body …` 提示去掉（已是显式选择）。

### 影响与迁移

- 这是**有意的默认行为变化**：以前「直接 `close FILE ID`」能关掉有散文的条目，现在要显式选一个出口。SKILL 的 guide 表（`怎么用` 受控块里的 `issuemd close FILE ID --criteria-from-body`）改为 `--criteria-from-body --drop-body` 并说明 `--keep-body`。
- ADR-0003 追加一节「第三十五轮修订」：保留「关闭即离开正文区」（正文区长度仍有上界），但删除改为显式选择。
- `TEMPLATE.md` 的 guide 行同步。`sync --guide` 重写受控块时用新文案（已有台账的 guide 仅在用户运行 `sync --guide` 时改变）。

## 2. D2′：标签边界只收窄确定的句子；重复的非判据标签降为 advisory（#155）

### 证据（三份真实台账，1,154 个不同标签）

| 候选规则 | 会翻转的真实标签 | 例子 |
|---|---|---|
| 词表 + 台账声明（会话 D2 原推荐） | 绝大多数自定义标签 | `影响`×54、`结论先行`×53、`建议`×37、`环境`×32、`本条判定`、`诚实边界`、`diff 角度` |
| 冻结 spec：>24 字且含逗号即句子 | 190 | `第三十一轮复核（2026-11-27，syncskill …）：已修`（测试者用 `--label` 直接寻址的复核标题） |
| 已知词 + 空格 + 内容 | 73 | `复核记录 2`（`narrow` 自己生成的编号标签）、`判据 1 仍未达标…` |
| 粗体文本以 `。！？.!?` 结尾 | 11 | `它依赖 PATH 里有 \`node\`。`、`结论：需要一次结构化重写…。` —— 全部是句子 |

冻结 spec 自己的首例 `**根因 A 已验证是「纯环境」**`（15 字、无句末标点、无逗号）按冻结规则**仍是标签**，与其验收第 1 条矛盾。cafe #259 让 `--strict` 变红的 4 条 W206 是 `这一点值得单列`（7 字）、`建议`（2 字）一类短语的重复——任何长度/标点规则都分不开。

结论：标签/句子的边界无法可靠机械判定；真正造成用户损失的是 (a) W206 把非判据短语的重复当成结构错误使 `--strict` 失败，(b) 判据被截断（已有 W268 守卫）。只修这两点，不再猜。

### 规则

1. **句末标点句子不是标签**：粗体文本（去掉末尾冒号后）以 `。！？.!?` 结尾的整行粗体（`**…。**` 或 `**…。**：…`）不再是标签——不进 `labels`/`labelBlocks`/`--label`/`--before`/W206。现有 `**注意：…。**` 特例并入此规则（`parseLabelLine` 单点）。
2. **W206 只管判据**：同一正文内重复的**判据类标签**（`验收判据` 及 `isCriteriaLabel` 认定的别名/补充）仍报 W206，`--strict` 失败。其余标签重复改报 **W275**（advisory，不参与 `--strict`）：`Duplicate label **X** (L…, L…); --label/--before cannot address it until one is renamed`。Q/A 豁免不变。
3. `--label`/`--before`/`--move-evidence` 未命中且正文里有以句末标点结尾的同文粗体行时，未命中文案追加 `(L<n> is a sentence in bold, not a label)`。
4. 不引入 24 字阈值；冻结 spec `2026-11-30-label-boundary-design.md` 标注为「被本文取代」。

### 影响

- 11 个真实句子不再可 `--label` 寻址（预期）；W268 对句子形粗体截断判据的守卫不变。
- cafe 台账：#259 的 4 条 W206 → W275，`--strict` 不再因此失败（仍可能因其他告警失败）。
- `STRICT_EXEMPT_WARNINGS` 增加 W275。

## 3. D3：关闭备注按时间顺序（#204 问题 2）

- 新的关闭复核记录插入位置：若附录里已有同 id 的备注帧，插在**该 id 最后一个备注帧之后**；否则仍插在附录顶部（现行）。既有文件不重排。
- `show --json.closeNotes` 按 key 的序号升序输出（`2.1, 2.2, 2.3`），文本 `show` 同序。
- 与 #202 守卫的交互：插入点若位于坏帧之后，仍按 #202 规则拒绝（文案已给出手修指引）。

## 4. D4：`counts.byPriority` 只回答开放/关闭各自的问题（#200）

- `counts --json.counts.byPriority` 改为 `{ "open": {"P0":n,…,"":n}, "closed": {…} }`（键只出现计数>0 的档位）。上一轮的平铺形状未发布（包仍为 0.1.0 未发版），直接替换，golden 更新。
- `list --priority P2,`（空元素）exit 2：`empty value in --priority list`。

## 5. 读视图与回执的小口径

- **`check --json.references`**（#154/#166）：`{ ceiling, highWater, tableMax }`——裸写 `#N` 只在 `N ≤ ceiling` 时作为本台账引用；规则不变，只把判定线暴露出来。文本模式不变。
- **`body --body-file --json` 的 `blocks`**（#196 判据 2）：信封新增 `blocks: {added: string[], removed: [{label, lines, bytes}]}`（无变化时省略）；文本回执不变。
- SKILL 写清 `--json` 失败时 stderr 仍有人读文本（D5，已在第一批落地）。

## 6. 验收

1. 有散文的开放项：默认 `close`、`--criteria-from-body`、`--status 已修 --criteria x`、`--no-criteria` 都 exit 2、字节不变，stderr 含行数/字节/标签与两个出口；带 `--drop-body` 成功且回执不再建议 `--keep-body`；带 `--keep-body` 行为不变；二者同用 exit 2。
2. 纯骨架 + 判据正文：默认 `close` 照常成功（无需 flag）。
3. 已关闭项 `close --criteria X --drop-body`、`close --note N --drop-body` 成功（no-op flag）。
4. `**它依赖 PATH 里有 node。**` 不在 `labels`；`--label` 未命中文案点出该行是句子。
5. 两个 `**建议**` → W275（`--strict` exit 0）；两个 `**验收判据**` → W206（`--strict` exit 3）。
6. 同一 id 三次 `close --note` → 附录顺序与 `closeNotes` 均为 `.1, .2, .3`。
7. `counts --json.counts.byPriority.open` 只计开放项；`--priority P2,` exit 2。
8. `check --json.references.ceiling` 与 W271 判定一致（边界号报、边界+1 不报）。
9. 三份真实台账只读复测 0 error、SHA 不变；全量测试绿。

## 7. 审阅修订（独立审阅后，覆盖上文冲突处）

独立审阅给出 2 个 blocker 与 8 条 should-fix，处理如下（本节优先于 §1–§6）。

**B1（D2′ 规则 1 削弱 W268）——撤回规则 1 与规则 3。** `labelBlock` 以下一个 `parseLabelLine` 命中作为块边界；句子粗体一旦不再是标签，紧贴列表的 `**它依赖 node。**` 会让判据块越过它、把后续条目并进判据而**不报 W268**（实测）。本轮不改标签语法：句子粗体仍是标签（仍可 `--label` 寻址，仍是块边界，W268 守卫不变）。#155 只交付规则 2（W206/W275 拆分），它不触及解析器，真实台账判据零变化。「句子不可寻址但仍是边界」的拆分（`parseLabelLine` 返回 `sentence` 标志）留到下一轮，需先在三份真实台账上证明 `criteria`/`criteriaItems` 不变。

**B2（D1 散文定义漏掉围栏与注释）。** 散文 = 正文载荷（标题下第一行起）里**所有非空原始行**，扣除：(a) 空骨架标签行——原始行形如 `**X**：`/`**X**` 且到下一个标签行或正文末尾之间只有空行；(b) 判据来自正文（`criteria === fromBody`）时，`criteriaOccurrences` 中 canonical `验收判据` 各次出现的原始行（含逐字相同的重复块）。围栏、注释、分隔线都算散文。B = 计入行以 `\n` 连接后的 UTF-8 字节；标签列表取计入行所在块的标签，标签前的行记作 `preamble`。

**should-fix 处理：**

1. 拒绝文案按模式区分：判据来自正文时说 `besides the criteria it promotes`，`--criteria TEXT`/`--no-criteria` 时说 `the whole body`。
2. D1 判定在判据解析与 W264/W268 风险检查**之后**、构造候选之前执行，直接返回 exit 2（不经 `--if-plan` 末尾的 exit 4 改写）。现有建议 `--no-criteria` 的拒绝文案（无判据、风险边界、开放项 `--criteria`）在正文有散文时同时点名 `--keep-body`/`--drop-body`。`docs/spec.md`、SKILL、README、usage/help 一并更新。
3. 文档以 `--keep-body` 为常规关闭（可 `reopen`、可 `prune`），`--drop-body` 写成逐条的有意选择；不推荐无条件携带。guide 受控块与 TEMPLATE 的关闭行改为 `issuemd close FILE ID --criteria-from-body --keep-body`。`--json` 失败信封带 `prose: {lines, bytes, labels}`，便于 agent 逐条决策。
4. `--drop-body` 在三条已关闭路径（追加 note、`sameState` 幂等、已关闭行改判据）一律忽略；`close --keep-body` 对已关闭行的既有拒绝不变（不对称是有意的：keep 无物可存是用户误解，drop 无物可删是脚本统一）。plan token 的 `options` 恒含 `dropBody: boolean`（所有 token 因此变化，无兼容问题）。
5. narrow 的「新增告警即拒绝」清单加入 W275；W206 文本 `Duplicate body label: 验收判据; …` 保持不变（close 风险检查按前缀匹配）。
6. W275 文案：`Duplicate label **X** (L…, L…); show --label returns the first, --before/--move-evidence refuse — rename one`。`--strict` 帮助文本与 spec 诊断表同步列入 W275。
7. D4：`check --json` 共享 `counts`，同样变形；spec 改写「按 id 计数」句并在 handoff 列为需知会的消费者变化。`--priority ""` 单独使用时表示「未设」（此前被忽略、返回全部行）；列表中含空元素（逗号或重复 flag 产生）exit 2，提示单独查询。
8. `references.highWater` 为所有有效高水位记录的最大值，无有效记录时为 `null`；`ceiling` 恒等于 `referenceCeiling(ledger)`。
9. D3：新 key 取同 id 已用序号的最大值 + 1（文件顺序 = key 顺序）；插入点之前若有任何 W273 problem，退回附录顶部插入（不让坏帧吞掉新帧）；criteria 记录帧与 note 帧相邻插入；`commit()` 的追加证明按实际插入形状剥离。归档的插入位置（附录末尾）不变。
