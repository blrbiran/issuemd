# 判据写安全与写侧一致（round 32）

依据 `issuemd_dogfooding/issue-20261124.md` 的开放项，按用户 2026-11-30 裁定取三组：

- **C**：#179 —— `sync --fix-hashes` 不得在标识符内部插反引号。
- **A**：#182 / #174 / #168 / #169 / #173 —— 判据文本的写入口与条目边界。
- **B**：#178 / #172 / #170 / #177 / #163-判据 3 / #175 —— 写侧提示、append 注入、note 规则、文档漂移、优先级语义。

#155（句子形粗体成为标签）只保留 W268 守卫，另立 spec。`body --from-manifest` / `section --move-to` 不动。

## 1. 原则

1. **写前能证明的损失一律拒绝，不能证明的才提示。** 拒绝时文件字节不变，报错点名条数、首行与可执行的出口。
2. **条目边界是数据。** 多条判据在正文里是列表，在已关闭行里是 `；` 连接的单元格；任何一次往返都不得把 N 条变成 1 条。
3. **写侧诊断必须与 `check` 同源。** 同一次写入的 W261/W264 提示集合与随后 `check` 的集合逐条相等（同 id、同行号）。
4. **单个文本输入抽象。** `--criteria` 一律单行；多行只走 `--criteria-file PATH|-`，且只在正文写入口（`criteria`、`narrow`）接受列表块。表格单元格写入口（`close --criteria`）拒绝多行。

## 2. C：#179 哈希修复不拆标识符

- `hashRepairSkipReason()` 增加「更长标识符的一部分」判定：span 的左右邻接字符属于标识符字符时整段跳过。
  - 左侧：`[A-Za-z0-9_\-/:]`，或 `.` 且其后还有标识符字符（`file.a1b2c3d` 这类）。
  - 右侧：`[A-Za-z0-9_\-/:]`，或 `.` 且紧跟字母数字（`abc1234.ts`）。
  - 理由文案为 `part of a longer identifier: <完整 token>`，token 指把左右标识符字符一起扩进去的整段。
- `hashSpans()` 不动：W202 仍照旧上报，`check` 输出与原有诊断计数不变。因此 `sync --fix-hashes` 对这些 span 报 `skipped`，`--require-complete` 因剩余 W202 exit 3；`--dry-run` 不写。
- 独立 token（左右是空白、标点、行首行尾）行为不变；显式写成 `` `g-a4533921` `` 的整串本来在行内代码内，不报 W202，不回退。
- 诚实边界：自然的「中文紧跟 8 位 hex」等形态与标识符同规则处理（保守跳过），不穷举。

## 3. A1：#174 / #168 判据文本输入

- 新增选项 `--criteria-file <path|->`，允许于 `criteria`、`narrow`、`close`。文件按 UTF-8 读取，去 BOM，CRLF 归一，拒绝裸 CR；去首尾空行；上限 64 KiB / 300 行。
- `--criteria` 出现换行（含 U+2028/U+2029）时，三个动词报同一句：
  `--criteria must be one line; pass the criteria as a list with --criteria-file PATH|-`
- **正文写入口**（`criteria`、`narrow`、`narrow --criteria-file`）接受多行列表块：
  - 每行不得是标签行、`#` 标题、HTML 注释；不得为空行分隔的两段。
  - 若首行为列表项，则后续每个非空行必须是列表项或缩进续行；否则 exit 2 并说明「一行一条」。
  - 写入后读回：`criteriaItemsFromBlock` 的条目与输入逐条相等；label 边界与其他标签块逐字不变；否则 exit 2（沿用 `editOpenCriteria` 的「编辑会遮蔽内容」语义）。
- **单元格写入口**（`close --criteria` / `close --criteria-file`）只接受恰好一个非空行；多行 exit 2，文案给出三条出口：`--criteria-from-body`（默认，保留条目）、`--keep-body`、以及「用 `；` 连接成一行」。不再把换行静默折成空格（#174）。
- `--criteria` 与 `--criteria-file` 互斥（同时给出 exit 2）。`--criteria-file` 读失败、空文件 exit 2。

## 4. A2 / A3：#169 / #173 关闭单元格的条目边界

### 读侧（标记感知切分）

`criteriaItemsFallback(cell)` 替换为标记感知切分：

1. 在 `；` 处切分，**仅当**其后（跳过空格）以列表标记 `\d{1,9}[.)]` 或 `[-*+]` 开头。
2. 每段去掉自己的列表标记与首尾空白；空白段丢弃。
3. 切出 ≥2 段 → `criteriaItems` 为这些段，**不**置 `criteriaJoined`（边界已恢复）。
4. 只有 1 段时：若该段不以列表标记开头且 cell 含 `；` → `criteriaItems: [cell]` 且 `criteriaJoined: true`（无法证明是单条）；否则 `criteriaItems: [cell]`，不置 `criteriaJoined`。
5. cell 为空或缺失 → 不产出这两个键（关闭行语义不变）。

`criteriaJoined` 的文档语义改为「单元格含 `；` 且无法证明条目边界」；字段名保留以兼容 JSON 消费者。

回归：`甲；乙` 仍 `criteriaJoined: true`；`1. 只有一个条件…先做 A；再做 B。` 不再 joined（#173）；`a1b2c3d：连续 3 轮 12/12` 不 joined；`1. 甲；2. 乙；乙里含分号；3. 丙` 切回 `["甲","乙；乙里含分号","丙"]`。

### 写侧（默认 close 不再压平）

- `close --criteria-from-body`（默认路径）在写表前保留条目：`criteria` 单元格仍写 `；` 连接串（与现有字节格式一致），但 `reopen` 需要能重建列表 —— 靠读侧标记感知切分即可，不需要新格式。
- 诚实边界：条目文本自身以「；+列表标记」开头时会被切错；文档写明「条目文本请勿以 `；1.` 这类形态开头」。

### `reopen` 重建

> 后续修订见 `2026-11-30-criteria-record-integrity-design.md`：`reopen` 只按记录重建，无记录时按单元格原文恢复，不再按启发式重建多行。

- 无归档时，从表格 cell 取条目：
  - 条目 ≥2：正文写
    ```
    **验收判据**：
    1. <条目 1>
    2. <条目 2>
    ...
    ```
  - 条目 1 或无法切分：保持现有 `**验收判据**：<text>` 单行。
  - 非「已修」关闭状态仍写 `**关闭理由**`，多条目时同样写成列表。
- 每条目单独经过现有的 `inlineCodeCommitHashes`（哈希包裹），不改变单条行为。
- 往返：`close --criteria-from-body` → `reopen` → `show --json .criteriaItems` 与关闭前逐条相等；再 `close` 后单元格逐字节相同。

## 5. A4：#182 正文替换的判据闸门

- `body --body-file`（替换既有正文）在写前比较 canonical 判据条目数：
  - 写前 N 条、写后 M 条，`M < N` → exit 2，文件字节不变。stderr 点名 `would remove K of N criteria items for #ID` 并列出被删条目的首行（最多 3 条 + `…`），给三个出口：保留这些条目、用 `narrow`/`criteria` 只改判据、或显式 `--drop-criteria`。
  - 新 flag `--drop-criteria`（`body` 专有）：确认有意删除，exit 0，回执追加 `removed K of N criteria items`。
  - 条目比较用「去列表标记 + 折叠空白」后的多重集差集，顺序变化不算删除。
- `--append` 不触发该闸门（不删除）。
- **偏离记录**：#182 判据 2 要求「部分删除给具名 warning，且 `check --json` 能读到」。写命令不支持 `--json`，`check` 无历史，无法在事后读到同一次写删除的信息；本实现把部分删除也纳入拒绝（同一 flag 放行），并在回执里点名条数。这是比判据 2 更严的口径，留待用户复议。
- `show --json` 与 `list --json --with-body` 对**开放项**恒输出 `criteria`（无判据时为 `""`）与 `criteriaItems`（无判据时为 `[]`）；`criteriaJoined` 仅按第 4 节语义出现。关闭项保持现有「缺失即不出现」。既有断言 `criteria` 为 undefined 的用例随之更新。

## 6. B1：#178 写侧提示与 check 同源

- 在 `ledger-edit.ts` 提取 `bodyCriteriaDiagnostics(lines, offset)`：
  - 无 canonical 非空判据 → `{ kind: "missing", line: criteriaLabelHint行 ?? 标签行 }`（W261 口径）。
  - 否则 → 每个 `kind === "supplement" && !alreadyCovered` 的 occurrence 一条（W264 口径）。
- `check` 的 W261/W264 与写动词（`new`、`body`、`criteria`、`narrow`、`close --keep-body`）的 stderr 提示都调用它。逐字相同的补充块/纯指针块在两侧都静默（#138 不回退）。
- 既有 `criteriaAliasWriteHint` 的「Rename it with sync --criteria-labels」保留在 `missing` 分支的文案里。

## 7. B2 / B3：#172 / #177 append 注入规则

- 注入 `**复测记录**：` 仅当：正文末标签是判据，**且**追加段第一个非空行不是粗体开头（`/^ {0,3}\*\*[^*]+\*\*/`）。
- 追加段以粗体开头时原样追加；若因此会改变/遮蔽判据（现有 `criteriaOccurrences` / `criteriaBoundaryHints` 守卫），exit 2 并提示「给这一块自己的标签（`**复核记录**：…`）或用 `--body-file`」。
- 该段之后正文不再出现「只有冒号的空父标签」。
- SKILL 的 “without one the text attaches to the previous block” 改为实际行为：无标签纯散文在判据之后会被包进 `**复测记录**：`；粗体开头按其自身块追加。

## 8. B4：#170 / #163-判据 3 note 文本统一

- 抽 `validateNoteText(lines)`（narrow 与 close 共用）：拒绝 `#` 标题、HTML 注释分隔符、控制字符、空内容；允许标签行。
- `narrow --note` / `--note-file`：
  - 首行是标签行（`**复核记录**：…`、`**第 N 轮复核**（日期）：…`）→ 原样插入，不套自动标签/日期；标签与正文已有标签冲突时按 `unusedReviewLabel` 改名并在回执说明。
  - 否则 → 自动 `**<标签>**：<日期> <首行>`；若首行已含 `YYYY-MM-DD`，不再加日期前缀。
  - 后续行作为该标签块的内容。
- `close --note`：写入附录冻结记录，内容逐字保存；校验与 narrow 相同（所以 `close --note '**复核记录**：结论'` 与 narrow 同结论：接受）。`--note-file` 与 `--note` 结论一致。
- 回执：`note inserted at L… as **X**`（自动）或 `note inserted at L… as **X** (author label)`（原样）。

## 9. B5：#175 优先级语义

文档项，不改代码：`docs/spec.md` 与 `skills/issuemd/SKILL.md`、`priority --help` 明写「issuemd 只存 `P0`–`P3` 或空，不定义各档含义，也不校验档位与判据状态的一致性」，并给一段可选的参考映射（P0=数据丢失/安全，P1=主链路阻断，P2=有绕路，P3=体验/文档）标注为建议而非工具语义。

## 10. 验证与回归

- 每个修复先写失败用例并确认失败原因；C/A/B 各自独立提交。
- 必跑：`npm run typecheck`、`npm test`、`npm run build`。
- 三份真实台账只读复测：`check` 的 errors/warnings 与 SHA-256 前后不变（dogfood、cafe、Orca 路径按现场可用者）。
- 文档：`docs/spec.md`（`--criteria-file`、`--drop-criteria`、`criteriaItems`/`criteriaJoined` 语义、reopen 重建、写侧提示同源、优先级）、`skills/issuemd/SKILL.md` 同步。
- 回归清单：#138（同文补充块不报）、#167（`--merge-nearby` 指针）、#111（`\|` 拒绝路径）、#156（close 幂等）、#23/#116（close/reopen 字节往返）、#97/#108（body-only/content）、#143（fix-hashes 全跳过 exit 0）、#113（W202 形态）。