# 第二十九轮设计：读视图字节契约、归档体积诊断、legacy 归档安全删除

日期：2026-11-29
状态：待用户批准（已过独立 builder 复审，blockers 已纳入）
关联：dogfooding #108、#114、#115、#121、#144

## 1. 背景

dogfooding 台账复核到当前 `main`（第二十八轮，`f683dde`），发现台账里大部分「未决/部分解决」项已被之前的工作修好（#103、#104、#106、#107、#118、#120、#124、#127、#138、#140、#150、#152 均已实测达标，待测试者复测关闭）。仍剩四条，分属三个可合并处理的领域：

1. **读视图字节契约**（#108 + #144）：同一条正文，开放态 `--body-only` 是 178 B，归档态是 180 B（多前后空行）；`body.content` 两个状态都比 `--body-only` 少一个尾换行。同一内容在关闭前后不是同一字节流，幂等校验无法用字节比较，`--body-only`「不含标题行与首尾空行」的契约在归档态失效。
2. **归档体积不可见**（#115 判据 2）：`check` 已有 `size{bytes,lines,bodyLines,archivedLines,archivedBlocks}` 与摘要分组，但归档占比过高时无任何诊断。`check` 的分数可被格式化刷绿，而真正在膨胀的体积问题一条不报。
3. **legacy 归档无删除路径**（#114 的最后缺口）：新归档都是 v3、可 `prune`；历史 legacy 归档（无信封）只能 rc=2，`prune` 的拒绝文案说「无法安全删除」但没有任何出口。

另外 #121 判据 6「读视图逐字节一致」措辞不可判定，需要收窄成可执行口径（仅改文字，不改代码）。

## 2. 目标与非目标

### 目标

- **G1（读视图归一化）**：定义唯一的读视图归一化规则 **`trim + join`**，两个字段只差尾换行：
  - 行 = 去掉首尾空行后的正文行；
  - 拼接：`--body-only` 用台账的 EOL（含 `\r\n` 则 `\r\n`，否则 `\n`），`body.content` 始终用 `\n`；
  - **`--body-only` 末尾恰好一个换行符**（不因是否位于文件 EOF 而省略）；**`body.content` 无尾换行**（保持 #108 既有契约，见 §4.1）。
  两个状态（开放、归档）都遵守它。对**非空正文**结果：`--body-only` 在开放/归档两态**逐字节相同**（#144）；`body.content` 在开放/归档两态**逐字节相同**；`body.content + EOL == --body-only`（同 EOL 下，#108 判据 3(b) 的新口径）。**空正文**（归一化后无行）：`--body-only` 为空串、`body.content` 为 `""`，不适用 `+EOL` 公式。
- **G2（reopen 保真不变）**：`reopen` 继续从 `locateArchivePayload` + 原始 `loaded.lines` 读取 payload 并逐字节还原，**不经任何归一化**。归一化只作用于读视图字段（`body.content`、`show --body-only` 文本），不动写路径与还原快照。
- **G3（归档体积诊断）**：`check` 新增 **advisory** warning（码 `W272`），当归档正文行数占比过高时点名可执行清理动作，不阻塞 `--strict`。
- **G4（legacy 安全删除）**：`prune` 能删除**安全的** legacy 归档（载荷区不含任何 `kept-body:*` 标记、且不与任何隐藏归档重叠），沿用 v2/v3 的双快照守卫，删除后其余归档 payload 逐字节不变。
- **G5（#121 判据 6 措辞）**：「`list` / `counts` / `show` 的 `issues` / 计数 / 行号字段不变（`snapshot` 与 `size` 除外）」，限「同一构建、写命令前后」比较。仅改文字。

### 非目标

- **不做**归档信封格式升级（`prune --adopt-legacy` / `sync --fix-archives`）：本轮选「安全删除」而非「重写格式」，避免向只读外部台账写入新格式（见 §4.3）。
- **不新增**字段或命令：不引入 `body.normalized`、不新增 `stats` 动词。字节契约用现有 `--body-only` 与 `body.content` 承担。
- **不改变** `body.text`（仍含标题行与原始 payload 前后空行，兼容既有消费者，见 #97/#108）。`archivePayload().text` 保持原始，供 `body.text` 与 `list --json --with-body` 的已关闭项复用；`reopen` 不依赖它（见 N1）。
- **不改变** `--body-only` 与 `--json`/`--label` 互斥的现有规则。

### 反目标

- **不能**为了归一化而破坏 `reopen` 的字节保真（#23/#136/#137 的共同前提）。
- **不能**让 #144 的修复重新引入 #103 的「判据块没有终点」类误伤——读视图裁剪只按**空行**，不按标签语义，且只去首尾、不伤中间。
- **不能**让新体积诊断变成 `--strict` 的阻塞项（它针对「体积可变」而非「结构错误」，与 W201/W250 同档）。

## 3. 关键机制（现状）

归档的字节结构由 `close --keep-body` 写出：`### #N <summary>（已关闭，正文保留）`，之后是信封标记，再是正文 payload（含标题与正文之间的分隔空行、正文尾部的空行）。`reopen` 靠「标题之后全量快照」逐字节还原，所以 payload **必须**保留这些框架空行。读侧两条分支不一致：

- 开放态 `--body-only`（`cli.ts:753-757`）：`bodyContentEnd()`（回退到最后一个非空行）+ `trimBlank()` 去首尾空行，末尾按 `end < lines.length || src.endsWith("\n")` 决定是否补一个 EOL。
- 归档态 `--body-only`（`cli.ts:750-751`）：直接 `view.body.text.replace(/\n/g, eol)` 原样输出，**不做同样裁剪**；且通常总带尾换行（legacy 在文件末尾、无 end marker 且无尾换行时例外）——于是多出首尾空行。
- `body.content`（`ledger-read.ts:75-80` `bodyContent()`）：开放态 `slice + shift/pop 空行 + join("\n")`，**无尾换行**；归档态复用 `archivePayload()` 的 `text`（`:113` `content: text`，**含框架空行与尾换行**）。

`prune` 的 `prunableArchive()`（`ledger.ts:936-1001`）对 `locateArchivePayload` 返回 `version === "legacy"` 直接拒绝（`:988-993`）。legacy 分支（`ledger.ts:800-814`）在有可见 end marker 时 `framingEnd = endMarker`，无 marker 时兜底成 `section.line_end`——后者正是根因 C：一个无标记 legacy 块的删除区间会吞到下一个 H3，把后继 v3 块的信封一起吃进去，删完再 parse 时后继也被判成 legacy。

`archiveInventory`（`ledger.ts:686-711`）只从**可见**标题（`!hidden`）建边界；未闭合围栏会让后继 H3 与其信封不可见，从而落入 `hiddenArchives`，两个 payload/framing 快照都看不见它们。

## 4. 方案

### 4.1 #144 / #108 —— 读视图归一化（方案 A）

在 `ledger-read.ts` 增加两个共用函数，只差尾换行：

```
trimmedBodyLines(lines) = 去首尾空行(lines)      // 与 bodyContent() 同口径的 shift/pop
content(lines)          = trimmedBodyLines(lines).join("\n")            // body.content：无尾换行
bodyOnly(lines, eol)    = trimmedBodyLines.length ? trimmedBodyLines(lines).join(eol) + eol : ""
```

四处调用（两状态 × 两字段）：

- **开放态 `--body-only`**：`bodyOnly(slice(line, end), eol)`，其中 `end = bodyContentEnd(...)`。**去掉**现有 `ending` 的 EOF 例外（不再因正文在文件末尾且无尾换行而省略换行），统一为单尾换行。
- **归档态 `--body-only`**：`bodyOnly(payloadLines, eol)`，`payloadLines = lines.slice(range.start-1, range.end)`；不再直接输出 `view.body.text`。
- **开放态 `body.content`**：`content(slice(...))`（与现状等价，仍无尾换行）。
- **归档态 `body.content`**：`content(payloadLines)`（改为去框架空行，仍无尾换行）。

`archivePayload()` 仍保留**原始** `text`（含框架空行与尾换行）与 `lineCount`，供 `body.text`、`list --json --with-body` 的已关闭项复用；归一化只写进 `.content`。`reopen` 读 `locateArchivePayload` + 原始行，不受影响（N1）。

**契约影响（须写入 docs/spec.md）**：`body.content` 的「无尾换行」契约**不变**（不动既有消费者）。唯一实质收口是：归档态 `--body-only` 与 `body.content` 不再带框架前后空行；开放态 `--body-only` 在「正文位于文件末尾且文件无尾换行」的旧边界下现在也补一个尾换行（G1 要求状态无关）。因此 #108 判据 3(b) 从「`content` 与 `--body-only` 逐字节相同」收窄为「`content + EOL == --body-only`」。spec.md:588 整段按「归档态也裁剪到与开放态一致；`body.content` 无尾换行、`--body-only` 单尾换行」重写。

### 4.2 #115 判据 2 —— 归档体积诊断（W272）

新增 **advisory warning** `W272`，加入 `STRICT_EXEMPT_WARNINGS`（`ledger-check.ts:20`）。触发条件（**OR** 语义）：

```
archivedLines > 0 && (archivedLines >= 500 || archivedLines * 5 > size.lines)
```

- 分母 `size.lines` 是**文件总行数**（已有 `ledgerSize()` 输出），即「归档行数占全文 > 20%」或「归档 ≥ 500 行」任一成立即报。`bodyLines == 0`（全归档台账）自然走 `archivedLines * 5 > size.lines` 分支。
- 阈值 500 行 / 20% 与 #115 原文示例一致；具体数字在计划里可微调，但 OR 语义与分母固定。
- 行号取**首个**可见归档块的 `section.line_start`。`ledgerSize().archivedLines` 只统计可见归档，所以**只有隐藏归档**的台账 `archivedLines = 0`、不触发 W272（接受这一口径）。
- 文案指向可执行动作：`issuemd prune FILE ID`（v2/v3 或本轮新增的 legacy 安全删除）或把长证据外移到链接文件。
- 走 `check` 既有 `warnings` 管道，`--json` 带 `code/line`；`--strict` 不因它失败。

**为什么不进 `--strict`**：它针对「体积是否在膨胀」，属可操作建议，与 W201/W250 同档。

### 4.3 #114 —— legacy 归档安全删除（方案 A）

在 `prunableArchive()` 的 legacy 分支改为**可删，带两道门禁**。候选删除区间 `[section.line_start, framingEnd]`（`framingEnd`：有可见 end marker 取 marker 行，否则兜底 `section.line_end`）。

1. **载荷标记门禁**：扫描**载荷区** `[range.start, range.end]` 的每一行（`range` 来自 `locateArchivePayload`；有 end marker 时 `range.end = endMarker-1`，天然排除目标自己的 end marker——修正原设计对自身 end marker 的误拒）。若任一行**含**子串 `<!-- issuemd:kept-body:`（覆盖 `start`/`end`/`separator`/`v2`/`v3`/`lines:N` 全部前缀，不看可见性，宁可保守），拒绝：`区间内含另一个归档的信封标记，删除会吞掉它`。
2. **隐藏归档门禁**：若候选区间 `[range.start, framingEnd]` 与任何 `inventory.hiddenArchives` 条目的 `line` 重叠，拒绝——照抄 `reopen` 的守卫（`cli.ts:2024-2028`：被 fence/注释/raw HTML 遮挡的后继归档不被两个快照看见，必须显式拒绝，否则根因 C 仍会漏删）。**加强**：同时扫描该区间内的**隐藏行**（`masks.fenced/rawHtml/comments` 为真），若任一行匹配 `ARCHIVE_HEADING`（`### #N …`）也拒绝——这样无信封、被围栏遮挡的 legacy 后继也不会被吞（比 `reopen` 更保守，成本低）。
3. **既有尾随文字守卫保留**：有可见 end marker 的 legacy，若 `endMarker` 之后到 `section.line_end` 仍有非空行，仍按现规则拒绝（`ledger.ts:996-1000`）；无 marker 的兜底分支该循环为空，不额外生效。
4. `cmdPrune` 沿用既有双快照守卫（`archivePayloadSnapshot` + `archiveFramingSnapshot`，均排除目标 id，`cli.ts:2982-2984`），删除后其余归档 payload 逐字节不变。

**为什么不是方案 B**：`prune --adopt-legacy` / `sync --fix-archives` 需把只读外部台账的信封重写成 v3，侵入性大且 `check` 当前对 legacy 完全无感，整份台账可能变形；本轮只需「能删」，不需「升级」。

### 4.4 #121 判据 6 —— 措辞收窄

纯文字：把「读视图逐字节一致」改为「同一构建、写命令前后，`list` / `counts` / `show` 的 `issues` / 计数 / 行号字段不变（`snapshot` 与 `size` 除外）」。不改代码；`docs/spec.md:586` 已采用此口径，本轮仅确认一致并在 handoff 记录（台账由测试者维护，本仓库不写）。

## 5. 约束与口径

- **EOL**：`--body-only` 用台账 EOL（含 `\r\n` 则 `\r\n`）；`body.content` 始终 `\n`。故「逐字节相同」指同 EOL 与同字段间：LF 台账 `body.content + "\n" == --body-only`；CRLF 台账把 `body.content` 的 LF 视作 EOL 后再比较。
- **尾换行**：`--body-only` 恒为「恰好一个」换行符（不因 EOF 省略）；`body.content` 无尾换行（既有契约）。
- **空正文**：归一化后为空 → `--body-only` 空串、`body.content` 为 `""`；归档态 payload 全空行同理。
- **原始 payload 保真**：`archivePayload().text`、`archivePayloadRange()` 不动；`reopen` 不受影响。
- **不写外部台账**：dogfood/cafe/Orca 台账只读复测，记录 `check --json` warning 集合与 SHA-256 前后对比。

## 6. 验证

- `npm run typecheck`、`npm test`（全量）、`npm run build` 全绿。
- 针对性回归：
  - #144：同一正文 `close --keep-body` 前后 `show --body-only` 输出 `cmp` 相同（LF 台账，非空正文）。
  - #108：LF 台账上**非空正文**的 `body.content + "\n"` 与 `show --body-only` 相同（CRLF 台账统一 EOL 后同）；开放态 `body.content` 回灌 `body --body-file` 为 `(no changes)`（`body` 只作用于开放项，归档态不适用）；开放/归档两态 `body.content` 彼此相同。
  - #115：构造 ≥ 500 行归档、或归档占比 > 20%（且文件总行数足够高，确保走的是占比分支）触发 W272；499 行且全文占比 ≤20% 不触发；`--strict` exit 0。
  - #114：3 块以上、删非首块 legacy 成功且其余 payload 逐字节不变；载荷含 `kept-body:*` 标记 → 拒绝；后继被围栏遮挡（hiddenArchives 重叠或隐藏行匹配归档标题）→ 拒绝；有 end marker 的 legacy + 尾随文字 → 拒绝。
- 只读复测三份真实台账：修复前后 `check --json` warning 集合与 SHA-256。
- 独立 subagent 复审实现后再合入。

## 7. 待定 / 已决

- 已决（用户拍板）：#144/#108 用方案 A、读视图「trim + join」，`body.content` 保持无尾换行、`--body-only` 单尾换行，#108 判据 3(b) 收窄为 `content + EOL == --body-only`；#114 用方案 A；#150 维持前缀豁免（裸写 `#149` 由测试者加前缀清零，不改代码）。
- 已决（复审纳入）：B2 门禁只扫载荷区；B3 增加 hiddenArchives 重叠拒绝 **并扫描区间内隐藏行匹配 `ARCHIVE_HEADING`**（覆盖无信封的隐藏 legacy 后继）；S2 体积触发用 OR 语义、分母为文件总行数、码 `W272`；S5 门禁用 `<!-- issuemd:kept-body:` 前缀；S4 同步改 spec.md:588 与 W272 表；空正文不适用 `content + EOL` 公式；只有隐藏归档的台账不触发 W272。
- 实现中定：W272 的 500 行 / 20% 是否微调（语义固定）。
- 本轮不做：归档格式升级、新增字段/命令。