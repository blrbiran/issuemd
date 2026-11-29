# 静默丢正文、W271 作用域、已关闭读视图（第三十轮设计）

日期：2026-11-29（第三十轮）
状态：独立 subagent 复审完成（approved-with-changes；B1/B2/B3/S1–S6 已折入本文）
范围：dogfooding 台账 #155/#124 的守卫、#162 prune 空行、#156 close 幂等、#157 已关闭 `--label`、
#154/#153 W271 占号与来源作用域、#104 W264 机械出口、#107/#118/#121/#127/#138/#152 的复核结论、
#160 W203 文案、`--strict` 帮助与 W250 文案失真、#111 `--criteria` 有损输入提示。

用户本轮裁定（会话内）：
1. 范围取 A（写安全与读视图真相）+ B（W271 识别与占号）+ D（字符串与死胡同小修），C（精简工具箱）下一轮单独立 spec。
2. **W271 移出 `--strict` 失败集**，与 W264 同级（仍列 warning、仍按上限占号）。
3. 粗体标签边界**只加守卫、不改语法**：句子形状的粗体行若静默截断判据，要变成 `check` warning + `close` 拒绝，而不是改变什么算标签。

---

## 1. #155/#124 句子形状的粗体行不得静默截断判据

**现状（复现）**

```
**验收判据**：

1. 甲条。

**根因 A 已验证是「纯环境」**：TMPDIR 后恢复。

2. 乙条。
```

`show --json .criteria == "1. 甲条。"`，`check` 0 error 0 warning，
`close --criteria-from-body` exit 0 —— 关闭后 `乙条` 在文件里 grep 为 0。
`**注意**`（独立成行）之后的判据同样被剪断，但那条已由 W268 挡住；
本设计补的是 **冒号在粗体内部**（`LABEL_LINE` 第一组）这种形态。

**根因**：`src/ledger-edit.ts` 的 `criteriaBoundaryHints()` 只把
「整行都是粗体」（`^ {0,3}\*\*([^*]+)\*\*[ \t]*$`）当作可疑边界；
`**标签**：正文` 走 `parseLabelLine` 的第一组，`labelBlock` 正常终止，
但它既不进 `criteriaBoundaryHints`，也就不会让 `close` 拒绝。

**设计（只加守卫）**

- `criteriaBoundaryHints()` 增加一条判定：边界行是 `parseLabelLine` 命中的
  非判据、非复核小节标签，且**粗体文本句末带句末标点**（`。！？.!?`）
  或粗体文本长度 > 12 个字符，且 `continuesCriteriaList(...)` 为真
  （边界之后还有接续的判据列表项）时，报 W268，文案说明
  「该粗体行按标签解析，会截断判据；写成独立小节或改成 `**复核记录**：`」。
- 不改 `parseLabelLine`，不改变任何既有标签的识别。
- `close` 已有的 W268 守卫自动生效（exit 2、不写）。
- 阈值取舍：`> 12 字符` 与句末标点是「像句子」的两个独立信号，命中其一即可；
  目的是把「整句结论」这类高置信度的误判抓出来，不追求覆盖所有粗体。

**验收判据**

1. 上述复现：`check` 报 W268（带行号）、`close --criteria-from-body` exit 2 且文件字节不变。
2. `**复核记录**：第三轮复测，判据未变。` 这类复核小节标签仍是合法边界，不报 W268（回归 #148/#124）。
3. 现象小节里的 `**根因**：…` 不在判据块之后，不报。
4. `**补充判据**：`（`isCriteriaLabel`）不报。
5. 判据列表后面的句子粗体但**没有**接续列表项时不报（避免对普通结论句制造噪声）。
6. 三份真实台账 W268 计数只降不升（Orca 现有 W268 ×2 不得增加）。

---

## 2. #162 prune 不得留下多余空行

**现状（复现，`TEMPLATE.md` + 3 个 v3 归档）**

- 尾块 `prune` 后文件末尾空行 6 → 10（多出被删块的块尾空行）；
- 删中间块后 `## 附录` 与下一个 `###` 之间出现连续 2 个空行；
- `src/cli.ts` 两处 `commit(..., { preserveTrailingBlanks: true })` 让
  `terminate()` 完全跳过 EOF 归一化，该参数在 `reopen` 的 `restoreAtEof`、`criteria` 编辑、以及 close 的
  「正文在 EOF 时保留归档尾空行」三处是**有意**使用的；错的只有 prune 的两处无条件传入。

**根因（三处）**

1. `src/ledger.ts` `prunableArchive()` 返回 `{start: section.line_start, end: framingEnd}`，
   已证明 `end+1 .. section.line_end` 全空，却不纳入删除区间。
2. `src/cli.ts` `cmdPrune` 的 `candidate.splice(start - 1, end - start + 1)` 只删
   「块前分隔空行 + H3 标题 + envelope」。
3. 同上 `commit` 传 `preserveTrailingBlanks: true`，绕过 `terminate` 的 EOF 归一化。

**设计**

- `prunableArchive()` 的目标区间改为「块前分隔空行（若为空白）.. 本 H3 的 `section.line_end`」，
  即 `{ start: separator, end: section.line_end }`；`start` 仍报原块首以保持回执可读
  （回执改用 `section.line_start`）。
  为兼容既有回执文案（`pruned #N archive at Lx-Ly`），目标结构增 `blockStart`/`blockEnd`。
- `cmdPrune`：删除后，若「上一行存在且非空」且「下一行存在且非空」，插入恰好一个空行；
  否则不插（EOF 收尾）。
- `cmdPrune` 的 `commit` 去掉 `preserveTrailingBlanks: true`（改为默认 `false`）。
  仅 prune 的两处是误用，其他三处（reopen/criteria/close-EOF）保持不动（复审 N1）。
- 既有两道快照（check error 身份、其他归档 payload/framing）保持不变；被删的只有空行。

**验收判据**

1. 最小复现依次 prune 三块，每步末尾空行恒为 1（当前 1/1/6 或更高）。
2. 只 prune 尾块时末尾空行恒为 1。
3. prune 中间块后，`## 附录` 与下一个 `###` 之间恰好 1 个空行。
4. 全部 prune 后 `## 附录` 后不再堆空行（`terminate` 只把 EOF 空行压回原数量，多出的残留在删除区间里被一并去掉）。
5. 既有 prune 测试与 #114 legacy 门禁全部通过；payload/framing 快照不变。
6. `reopen` 的尾空行保真（`restoreAtEof`）不受影响。

---

## 3. #156 close 在「目标状态与判据均已存在」时幂等

**现状**：`close F ID --status 已修 --criteria X` 第二次 exit 2
（`on an already closed issue, only --criteria may update`），
而不带 `--status` 的同判据重试是 `(no changes)`。

**设计**：在 `src/cli.ts` `cmdClose` 的 `found.table === "closed"` 分支：

- 若 `--status` 存在且**等于**当前状态：
  - `--criteria` 存在且 `unescapeCell(...)` 后等于当前判据 → `commit(..., 不变)`（`(no changes)`，exit 0）；
  - `--criteria` 不存在 → `(no changes)`，exit 0（重试的 close 无任何改动）；
  - `--criteria` 存在但不同 → 保持现有 exit 2「only --criteria may update」提示（不放宽）。
- 若 `--status` 存在且**不等于**当前状态 → 保持现有 exit 2。
- 若 `--status` 不存在 → 保持现有行为（只改判据；相同则 `(no changes)`）。
- `--keep-body`/`--criteria-from-body`/`--no-criteria` 与 `--status` 同值同时出现时，
  只有「同状态 + 无判据差异」才算 no-op；其余仍 exit 2。

**验收判据**

1. 连续两次 `close --status S --criteria X`：第二次 `(no changes)` exit 0，文件字节不变。
2. 同状态但不同判据 + `--status`：仍 exit 2 并保留原提示。
3. `close --criteria X`（不带 `--status`）在已关闭且判据相同时：`(no changes)` exit 0。
4. 真改判据的 `close --criteria`（不带 `--status`）仍 exit 0 且报告只改判据。
5. `--dry-run` 在两种 no-op 情形都输出 `(no changes)`。

---

## 4. #157 已关闭项的 `--label` 读表格判据（唯一权威值）

**现状**：`show F 1 --json .criteria == "1. NEW"`（`criteriaSource: table`），
而 `show F 1 --label 验收判据` 打出归档正文里的 `1. OLD`，零提示，也没有出口读归档。

**设计**

- `cmdShow` 的 `--label` 分支：目标是已关闭行且标签是判据类
  （`labelName ∈ {验收判据, 判据}`）且未传新选项 `--archived` 时：
  - 打印 `**验收判据**：` 之后一行 cell 文本（`lines[0]="**验收判据**："`, `lines[1]=criteria`）；
  - 判据为空 → 现有 `(no label)` 语义，stderr 说明「该行没有记录判据」；
  - `--json --label` 时 `paragraph` = criteria、`paragraphLines` = 同上两行。
- 新增 `show --archived`（仅与 `--label` 同用）：按归档正文读标签块，
  并在 stderr 标注来源为归档快照。与 `--body-only` 互斥。
- 非判据标签在已关闭行上仍读归档，但 stderr 增加一行
  `note: reading the archived body of #N (closed); the table criteria is authoritative`。

**验收判据**

1. 上例 `--label 验收判据` 输出含 `NEW`、不含 `OLD`。
2. 关闭态：`--label 验收判据` 去掉标签行后 == `.criteria`（表格单元格）；开放态 `--label` 仍输出正文原始行（`#29` 用例不变）。
3. `--label 验收判据 --archived` 返回归档文本，stderr 提到 `archived`。
4. 开放项 `--label` 行为不变（#29 用例）。
5. `--json --label` 的 `paragraph` 与 `.criteria` 一致。

---

## 5. #154 / #153 W271：占号口径与来源作用域

**5.1 候选台账不得抬高自己的上限（#154 现象一 + 默认取号的自我拒绝）**

现状：`new` 在**候选台账**（已插入本次正文）上重算 `reservedProseReferences`，
于是新正文里的 `#900`（或 `#1`）把上限抬到自己，`--id 900`/默认取号被自己拒绝：

```
new FILE --title x --body-file <含「本条 #1 尚未实现」>  → rc=2（应成功，取 1）
new FILE --id 900 ...（正文含 Orca 的 #900）            → rc=2（应成功）
```

设计（采纳独立复审 S2；`a4a3e5d` 已按此实现）：

- 显式 `--id` 的复核仍保留 prose 分支，但**上限取自写入前的台账**：
  `reservedProseReferences(candidate, referenceCeiling(ledger)).find(...)`。
  这样 `--id 900` 配 `Orca 的 #900` 成功；而 `--id 900` 配正文 `本台账 #900`
  （显式本地自指）仍被拒——保住了原来的保护，只修「自己抬高上限」。
- 默认取号继续用写入前的 `proseReservations` 决定编号，`validateCandidate`
  只在 `v.id != null` 时复核 prose；本次正文不可能与「刚分配、作者写正文时还不存在的号」真正冲突。
- `validateCandidate` 的 W225 表占用分支（`unreadableHolding(candidate, idText, candidate.cited)`）
  必须保留：W225 只是 warning，`commit` 的 error 门禁不会拦它，这个分支是唯一防线。

**5.2 来源作用域（#153 根因一/二）——按复审 B1/B2/S1/S2 收窄**

现状：`externalLedgerContext(text, column)` 只看当前行、且**句号会清掉来源**；
识别式 `LEDGER_MENTION` 要求出现「台账 / ledger」，于是「Orca 的 #446」
和「`Orca 台账的体积分解如下。` + 下一行 `- #446`」都判成本地。

设计（`src/ledger-search.ts`）：

- **行内句号对 local 仍重置，对 external 不再重置。**
  `reference-ceiling.test.ts`「本台账已关闭。见 #999」要求 W271=[]（#999 视为外部历史号）：
  同一行的 local mention 被句号截断后不应继续生效。反之，真实证据的常态是
  「`Orca 台账的体积分解如下。` 换行 `- #446 21,970`」——外部来源在句末仍有效。
  即：`mentionInScope("local", …)` 保留 `/[。]/` 重置；`mentionInScope("external", …)` 去掉它。
  `[.!?](?=\s)` 与「；另见」两者都保留。
- **跨行继承只发生在「紧邻的续行」**：`proseReferences()` 维护 `inherited`，
  只在上一行**非空、当前行非空**时传递；**空行清空 `inherited`**（段落边界，B1）。
  这样既覆盖「上一句点明来源、下一行列读数」，又不会让 `L10107` 的
  `…/dogfood…md` 一路继承到 `L10119` 的 `#454`（中间隔着空行），
  Orca 的 `#454`/`#455` 真悬空仍然报。
- **`X 的 #N` 只接受「专有名词形状」**（S1）：名字必须匹配
  `^[\p{Script=Latin}\p{N}_.-]+$`（Orca / ccmem / syncskill / v2.md）。
  汉字名（`本台账的`、`判据的`、`上一轮的`、`已关闭表的`）**一律不当作来源**，
  既不 external 也不 local，退回裸写规则（≤ 上限才占号）。
  这样「本台账的 #N」不会因为 `台账` 被当名字而翻成 external（那会静默丢失占号），
  也不会把普通中文散文误判成外部引用。名字若是 `selfLedgerName()` 命中则仍 local。
- **`LEDGER_MENTION` 的语义不变**（需要「台账/ledger」字样），`LEDGER_FILE` 不变。

**5.3 W271 advisory 与文案**

- `STRICT_EXEMPT_WARNINGS` 增加 `W271`（`src/ledger-check.ts`）。
  这需要同步修改既有断言与文档（复审 S3）：
  `src/strict-tiers.test.ts` 的「W271 still fails --strict」改为 exit 0 且 warning 仍在；
  `docs/spec.md` W271 行、`skills/issuemd/SKILL.md` 的 strict 说明与 `--strict` 帮助。
- W271 文案增加可执行下一步：
  `Add a source prefix ('Orca 台账 #N' or 'Orca 的 #N') if it belongs to another ledger; otherwise register the id.`
- `reservedProseReferences()` 仍只保留「显式本地」与「裸写且 ≤ 上限」两类；
  external 永不占号。

**5.3 W271 与占号口径**

- `STRICT_EXEMPT_WARNINGS` 增加 `W271`（`src/ledger-check.ts`）。
- W271 文案增加可执行下一步：
  `Add a source prefix (\`Orca 台账 #N\` or \`Orca 的 #N\`) if it belongs to another ledger; otherwise register the id.`
- `reservedProseReferences()` 仍只保留「显式本地」与「裸写且 ≤ 上限」两类；
  external 永不占号。

**验收判据**

1. 夹具最大号 557，正文 `引用了 Orca 的 #900 的结论。`：`check` 0 warning、
   `new --id 900` rc=0、默认取号 558。
2. `new --title x --body-file <含「本条 #1 尚未实现」>` 在空台账上得 1。
3. `Orca 台账的体积分解如下。` + **紧接下一行** `- #558 21,970`（≤ 上限）不报 W271（不再靠上限翻转）；
   600 > 上限的裸写本来就不报，作为对照。
4. `Orca 台账的体积：` **紧接下一行** `- #558` 不报（续行继承）；中间隔一个空行则不再继承（沿用现有上限规则）。
5. `见本台账 #558`、`见 #558` 仍 W271=1 且占号（#150/#152 不回退）。
6. 真悬空：Orca 台账 `#454`/`#455` 仍报 W271。
7. 本台账（dogfood）W271 13 → 1（只剩 `#149`），`--strict` exit 0。
8. `check`、`new` 默认取号、`new --id` 三处上限同源（回归用例断言）。

---

## 6. #104 W264 的机械出口：`sync --merge-nearby`

**现状**：W264 场景（已有 canonical + 近邻判据别名块）`sync --criteria-labels`
与 `--force` 都是 `(no changes)`；W264 文案说「rename 会重复、merge 无命令」。

**设计**

- 新增 `sync FILE --merge-nearby [--dry-run] [--if-unchanged S]`：
  对每个**单号开放项**，把 canonical `**验收判据**` 之后的、`isCriteriaSupplement`
  命中且 `alreadyCovered` 为假的补充块：
  - 内容与 canonical 去空白后相同、或纯指针 → **删除该块**（不新增判据）；
  - 否则把该块「标签行以外的内容」作为新条目并入 canonical 块末尾
    （空一行后原样追加，保留编号与列表结构），随后删除补充块。
  一次原子写；逐条报告 `#N Lx: merged **标签** into **验收判据**` / `dropped pointer …`。
- 补充块的 `关闭时判据` 不参与（`isCriteriaSupplement` 已排除）。
- `--merge-nearby` 与其它 `sync` 模式互斥（沿用「一次一个模式」）。
- **合并后自检（复审 S4）**：候选正文重新 `extractCriteria`，必须包含被合并块的文本
  （去空白后为子串）；否则拒绝写入（exit 3）并说明「该块是散文形状，无法安全并入，
  请改写为列表项或 `--keep-body`」。这防止「append 段落被 labelBlock 当作块外散文丢掉、
  W264 又消失」的静默丢失。
- 删除补充块时连带它前面的分隔空行，但保留 canonical 与下一内容间的恰好一个空行
  （与第 2 阶段同一教训）。
- `skills/issuemd/SKILL.md` 的「sync never deletes a body」改为「`sync --merge-nearby`
  会删除被合并的补充判据块（内容已并入 canonical）」。

**验收判据**

1. `**验收判据** + **补充判据**（含新条目）`：`sync --merge-nearby` 后
   W264=0，`show --json .criteria` 同时含两组条目，正文里不再有 `**补充判据**`。
2. `**判据（不变）**` 纯指针：只删除该块，canonical 逐字不变。
3. 两块文本相同：只删除重复块，canonical 逐字不变。
4. `--dry-run` 打印 diff 且不写；`--strict` 在只有 W264/W250 的台账上 exit 0。
5. 真·新增条件的块（#117 的正面价值）**不能被静默丢弃**：内容进入 canonical。
6. W264 文案点名 `issuemd sync FILE --merge-nearby`。

---

## 7. D：字符串与死胡同小修

**7.1 W250 文案失真**

`src/cli.ts:1900`、`src/ledger-check.ts:374`、`skills/issuemd/SKILL.md:141`
仍写 `(verified v2/v3 archives only)` / 「markerless legacy has no provable deletion boundary」。
改为：`remove with 'issuemd prune FILE ID'`（不再限定版本），SKILL 补一句
「safe markerless legacy archives can be pruned; unsafe ones are refused with a reason」。

**7.2 `--strict` 帮助**

`OPTION_HELP.strict` 改为列出 `W201, W202, W250, W264, W271, W272`。
`--help` 的 `--strict` 行同理。`docs/spec.md`/SKILL 的豁免清单同步。

**7.3 #160 W203 文案与可控性**

- W203 在**受控块内**（`guide:begin/end` 之间）→ 文案点名 `issuemd sync FILE --guide` 可修；
- 在受控块**外** → 文案明说「这条只能手改：改 guide 引用或恢复节名」。
- 不改 W203 的 strict 归属（删除节导致悬空引用，保留失败合理）。

**7.4 #111 `--criteria` 有损输入提示（复审 S5：已实现，只补文档）**

- 现状已正确：`close --criteria`（开放分支）在 `criteriaPipeNote` 里打印
  W205 + `stored value is "…" (write \\| …)`；已关闭分支同口径（`src/cli.ts:1672`）。
  第 9 阶段不新增代码路径，只在 `--help`/SKILL 写清「`--criteria` 是表格单元格文本，
  `\|` 表示字面竖线；要记录反斜杠+竖线写 `\\|`」。
- 不改 `unescapeCell` 语义（文档既定约定）。

**验收判据**

1. 两处 W250 字符串与 SKILL 不再含 `verified v2/v3`。
2. `issuemd --help` 的 `--strict` 行含 W271 与 W272。
3. W203 在受控块内 / 外的文案不同，且各给可执行动作。
4. `close --criteria 'a\|b'` 的 stderr 含 `stored value` 与 `\\|` 写法提示。

---

## 8. 复核结论（不改代码）

以下各条以当前 `main`（`37db54c`）构建实测已达标，留给测试者复测关闭：
#107（`--version` 带 build 路径）、#118（`limits` 可配置 + W201 报实测值/维度 + 密度对照）、
#121 判据 4（无 high-water、删区间行后写 `#7`，`new` 得 8 且 `check` 报 W271）、
#127（`find` 命中归档）、#138（纯指针/同文块不报 W264）、#152（`见本台账 #N` 仍占号）。

## 9. 非目标

- 不实现 #158/#159 的精简工具箱（legacy 升级动词、`body --archive-to`、
  `section --move-to/--drop`、批量 manifest、按小节体积构成、折叠候选）。
- 不实现 #161 写路径增量、#123 闭表字面分号编码、#107 的 git sha 粒度。
- 不改变 `parseLabelLine` 的标签语法（用户裁定 3）。
- 不改 `unescapeCell` 的既有约定（只补提示）。

## 10. 兼容与风险

- W271 退出 strict 后，dogfood 台账 `--strict` 将由 exit 3 变 exit 0；
  Orca/cafe 不受影响（它们没有 W271 之外的 strict 失败项）。
- 块级来源继承会**少报** W271（把「先声明来源、后裸写编号」判为外部）。
  以 advisory 为前提接受；`#149` 这类同段裸写仍在（无来源声明）。
- `sync --merge-nearby` 会改写正文（合并判据块），必须 `--dry-run` 可预演、
  且不删除任何判据文本；纯指针/同文块只删除标签块本身。
- prune 区间扩大只覆盖已证明为空的块尾行；payload/framing 快照守卫保留。