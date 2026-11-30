# 写安全回执与读视图真相（第三十三轮）

日期：2026-11-30
依据：`issuemd_dogfooding/issue-20261124.md` 第四十九轮复测与 owner 会话裁定（A 组 + B 组 + #164；#155 只出边界 spec）
基线：`main` `3e463db`，`npm test` 1339 pass / 0 fail

## 意图

测试者第四十九轮给了两类反馈：

1. **工具自己制造的噪声与静默**：判据记录帧的 `cell=` 指纹被 W202 当成 commit hash；`reopen → append → close` 丢弃追加证据且不报告；正文里的围栏示例被当成伪造的 close-note 历史。
2. **读视图与写提示不完整**：首个标签前的正文在结构化视图消失；`find` 零命中无法区分「没扫到」；空 canonical + 非空补充判据被当成「没有判据」；`new` 静默跳过被正文引用的编号。

本轮修这些「小而确定」的点，并让写命令提供机器可读回执。数据安全优先：任何行为变化都要在 dry-run 与实际回执里可见。

## 目标 / 非目标

**目标**

- `check` 不再对工具写入的受控元数据行报 W202（#27 复发）。
- `close` 删除正文时，dry-run 与成功回执点名删除的行数/字节并给 `--keep-body`；已关闭项可用 `close --note` 追加复核记录，不必再走 reopen（#183）。
- 正文（`## 正文` 内的 issue 块）里**完全位于围栏内**的 close-note 示例不再被当成结构冲突；正文里可见的伪造帧仍拒绝并给行号（#187）。
- `narrow --note` 的内层标签/标题/注释报错给出行号与触发片段（#184）；SKILL 写明各入口的差异。
- 裸写「验收判据」等标签词的提示由 `new`/`body`、W261、`close` 共享并带行号（#185）。
- `close --criteria` 在开放项上的拒绝文案首行给出可执行命令（#188）。
- `show --json` 与 `list --json --with-body` 提供首个标签前的 `preamble` / `preambleLines`（#180）。
- `find` 零命中时给出扫描范围与跳过统计，退出码不变（#181）。
- `new` 因正文引用跳号时打印跳过原因；显式 `--id` 的拒绝文案说明引用位置与可执行出路（#171）。
- `sync --merge-nearby` 能把非空补充列表折进**空的** `验收判据`；W261/close 文案点名该命令（#176）。
- 写命令支持 `--json` 回执：`{ok, code, command, id, snapshot, dryRun, wrote, receipt, warnings}`，成功与失败都可被脚本消费（#164）。

**非目标**

- 不改「close 默认删除正文」这一 ADR-0003 契约。
- 不改 W202 对裸 8 位十六进制（thread id 形状）的歧义判定。
- 不改 `criteria` 扁平字符串语义；补充判据的条目只在机械合并后进入 canonical。
- 不做 `body --from-manifest`、整节外置、批量写、单条增量（#158/#159/#161）。
- #155 只写边界 spec，不实现。

## 约束

- 所有写命令保持原子写、`--dry-run`、`--if-unchanged`；新提示不得改变退出码语义（除 #164 的新选项）。
- 写入字节契约：`close` 的 note 帧格式不变，已关闭项追加 note 也复用 `serializeCloseNote`。
- 新增 JSON 字段只增不改；既有字段名与语义保持。
- `--json` 对写命令是**新增**能力，原先 exit 2 的行为属有意变化，需同步 spec/SKILL/测试。

## 设计

### 1. W202 豁免受控元数据行（#27）

`checkHashes` 在逐行扫描前判断：整行是一个受控元数据注释时跳过该行的 W202 收集，但仍参与 `--verify-commits` 的既有逻辑（元数据不含 commit，无需验证）。

判定：`/^ {0,3}<!--\s*issuemd:[a-z][a-z0-9-]*(?::[a-z0-9-]+)*[\s:]/` 且该行以 `-->` 结束，行内无其它可见文本。覆盖 `criteria-items:v1`、`close-note:v1`、`kept-body:*`、`high-water`、`limits`。行内夹带其它文本的注释不豁免（`close-note-protection.test.ts` 已有同类回归）。

理由：这些行是工具生成、按固定格式校验的元数据，不是作者钉死的 commit。指纹是 16 位 hex，与短 commit 形状不可区分；豁免比收窄形状更安全。

### 2. 关闭回执点名删除 + 已关闭项可追加 note（#183）

**(a) 回执与预演**：`cmdClose` 在决定删除正文时计算 `bodyText` 去掉标题行后的行数与 UTF-8 字节数；在 `report` 中加一行：

```text
removed 14 body line(s), 823 bytes from #57 (criteria promoted into the table); use --keep-body to keep the body in 附录
```

`--keep-body` 路径改为 `kept 14 body line(s), 823 bytes in 附录`。`--dry-run` 走同一 `report`。

**(b) 已关闭项追加 note**：`found.table === "closed"` 分支中，若给出 `--note/--note-file` 且**不带** `--criteria`、`--criteria-file`、`--keep-body`、`--criteria-from-body`、`--no-criteria`、`--if-plan`，则：

- 用 `inventoryCloseNotes(ledger)` 校验该 id 的历史无 problem；从已有 key 取下一个序号；
- 生成 `serializeCloseNote(id, localDate(), seq, note.lines)`，按现有 note 帧插入逻辑写入附录（复用 `itemsFrame/noteFrame` 同一段代码路径）；
- 表格行、判据、正文一律不动；回执 `note: ID.seq` 与 `note-sha256`；
- 若同时给出上述任一写选项，按现有「already closed」语义 exit 2，文案点名只允许 `--note`（与 `--note-file`）。

**与既有 same-state 重试的关系**（`cli.ts:1962-1975`）：`close CLOSED --note X --status <当前状态>` 属于「只带 note + 与当前相同的 status」——**追加 note 并退出 0**，因为 status 与现值相同、不构成对表格的第二次修改；但若 `--status` 与当前不同，仍按「已关闭只允许 `--criteria`」拒绝 exit 2。

**不做幂等去重**：同一文本重复追加得到新 key。理由：review 里有时需要记录「同一结论在另一轮再次确认」；内容去重会把真实记录当成重复吞掉。调用方若要避免重复，读 `show --json.noteList` 后自行判断。

**`--if-plan` 不适用于追加路径**：`manifestPlanToken` 是为「开放项关闭候选」设计的；已关闭项追加 note 不经过该候选，故拒绝 `--if-plan`，文案说明「已关闭项的 note 追加不需要 plan token」。

### 3. 正文围栏内 close-note 示例（#187）

`inventoryCloseNotes` 在匹配签名前判断隐藏类别：

- `masks.fenced[line]`（**代码围栏**）且该行位于某个 `### Issue N:` 正文块内、且不在附录：`continue`，当作代码示例；
- `masks.comments` / `masks.rawHtml`：保持现状（problem）——注释或 raw HTML 里藏帧仍视为可疑历史（`close-note-protection.test.ts` 的 W273 用例锁定）；
- 附录内（含围栏）：保持现状；
- 可见且不在附录：保持现状（problem），message 增加值：`close note signature outside 附录 at Lx: <heading|marker|end>`。

关键：豁免只认「正文内的代码围栏 + 整帧都在围栏内」，不认注释、不认 raw HTML、不认附录。实现时对 heading 行与整帧（heading→end marker）逐行验证 `masks.fenced`。

`commit` 的拒绝文案改为列出 candidate inventory 的 problems（带行号），并把「正文内可见伪造帧」与「附录历史被改动」区分成两句。

验收：围栏内完整帧示例 `new`/`body` 成功；注释内帧、可见伪造帧仍 exit 3 且点名行号；附录 note 数量与 check 诊断不变。

### 4. note 规则与裸标签提示（#184、#185）

**(a) #184**：`cmdNarrow` 的 `inner` 判定改为逐行检查并返回首个违规行：`--note may not contain a label/heading/comment at input Lx: '<snippet>'`。`close` 的 note 是字面帧，不受影响；SKILL 写明「close note 可含任意文本；narrow note 嵌入正文，故禁止内层标签」。

**(b) #185**：新增 `bareLabelHint(lines, offset)`（`ledger-edit.ts`）：找可见、非粗体、独占一行、内容等于 `验收判据`/`判据`/`现象`/`根因`/`期望` 之一且下一非空行是列表项的行，返回 `{line, label}`。三处共用：

- `new`/`body` 写入成功后 stderr：`note: Lx: '验收判据' is plain text; write **验收判据** so close can promote it`；
- W261 的 hint 在无粗体别名时也用它；
- `close` 缺判据失败的文案在存在该行时直接给出 `Lx: make '验收判据' bold (**验收判据**)`，取代泛泛的 rename 建议。

### 5. 读视图：preamble 与 find 范围（#180、#181）

**(a) #180**：`ledger-read.ts` 的 body 视图在切分 `labelBlocks` 时保留首个标签前的行，**去掉 `### Issue N:` 标题行与首尾空行、保留内部空行**（即 `body.content` 里第一个标签之前的那段正文），输出为 `preambleLines: string[]` 与 `preamble: string`（`join("\n")`）。开放正文与带 keep-body 归档的已关闭正文都输出；为空时不出现字段。`show --json` 与 `list --json --with-body` 两处共用。`paragraph`/`paragraphLines` 维持仅在 `--label` 下出现，SKILL/spec 注明四者差异。

**(b) #181**：`find --json` 顶层新增：

```json
"scope": { "summaries": 2, "criteria": 158, "bodies": 34, "archives": 5,
           "archivesSkipped": 1, "complete": true }
```

口径冻结：

- `summaries` = 扫描的开放行数；`criteria` = 扫描的已关闭行数（其判据列也搜）；`bodies` = 扫描的开放正文块数；`archives` = 成功归属并搜索的归档载荷数；`archivesSkipped` = 未搜索的归档载荷数（归属不唯一、payload 不可定位、或被隐藏）。
- `complete` = **「find 打算搜索的每个区域都搜了」**，不是「全文每一行都搜了」。附录散文、前言、guide/状态口径小节本就不在 find 范围内，不计入也不影响 `complete`。以下任一成立则 `complete:false`：存在不可读表行（`ledger.unreadable`）、某归档存在但未搜索（`archivesSkipped > 0`）、索引或已关闭表缺失。
- 文本模式零命中：`(no matches; scanned 161 rows, 34 bodies, 5 archives, skipped 1)`。退出码仍为 0；SKILL 的退出码表补一行说明零命中是 0 而非 1。

### 6. 跳号与编号提示（#171）

`cmdNew` 默认分配循环记录被跳过的**prose 保留**（id + 引用行号）。分配结束后若发生 prose 跳过，stderr：

```text
note: skipped #21 (reserved by a prose reference at L88); filed #22
```

其余跳过来源（表占号 `cited`、close-note 占号、不可读行）沿用现有诊断（W225/`citedRows`/W273 已点名），**不**新增每号一行。一次跨越大区间的 `cited` span 只报一行汇总：`note: skipped #21–#900000000 (cited table at L82); filed #…`。

`--dry-run` 同样输出。显式 `--id` 被 prose 拒绝时，文案改为：

```text
issuemd new: id 21 is reserved by a prose reference at L88 ('见本台账 #21'); nothing written.
Register it by removing that reference, or file under a different id
```

（不改变「显式 --id 拒绝」语义；只让 W271 的 "register the id" 可执行。）SKILL 更正：默认分配对 prose 保留是**跳过并提示**，只有表占号与自指是 exit 2。

### 7. 空 canonical + 非空补充判据（#176）

`mergeNearbyCriteria`：

- 若没有非空 canonical，但恰有一个**空的** `验收判据` 块，且其后的补充块全部通过现有安全检查（列表项、无 markup、非指针矛盾），则把这些列表行折入空 canonical（canonical 变为非空），删除补充块；
- 若补充块不是纯列表或含 markup/引用，仍返回原有 `review it by hand` 错误，并点名行号。

`criteriaLabelHint`/W261/close 文案：当存在空的 `验收判据` 且其后有非空 `补充判据` 列表时，提示 `Lx: merge **补充判据** into the empty **验收判据** with 'issuemd sync FILE --merge-nearby'`，不再建议「rename 结论句」。

### 8. 写命令 `--json` 回执（#164）

`CliResult` 增加可选内部字段 `meta`（不影响现有文本输出）：

```ts
meta?: {
  command: string;
  id?: string;
  dryRun?: boolean;
  /** 供下一次 --if-unchanged 使用的快照：成功写入=写后快照，dry-run/no-op=当前快照。 */
  snapshot: string;
  diff?: string;             // --dry-run 的 diff；no-op dry-run 时为 "(no changes)"
  receipt?: string;          // 与 stderr 回执同文
  report?: string;           // 动词在 commit 之后追加的提示（W250、skipped 列表、note 行等）
  plan?: string;             // close --note 的 --if-plan token（dry-run 也给出）
  warnings: Diagnostic[];    // 见下
  ok: boolean;
}
```

**`warnings` 的口径**：`commit()` 计算出的「候选新增」warning（`after` 减去 `before` 预算后的剩余项），加上动词在 commit 之后追加的提示里可结构化的部分。自由文本提示（W250 行、`skipped #21 …`、`note: Lx: … is plain text`、sync 回执）统一并入 `report`，不伪造 diagnostic code。若某台账每次写都因 W274 等产生几十条既有 warning，`warnings` 只含**本次新增**，既有 warning 不在其中。

**快照字段**：顶层 `snapshot` 是唯一「下一次 `--if-unchanged` 用哪个」的答案——真实写入时为写后快照，`--dry-run`/no-op 时为当前（写前）快照。不另设 `wrote.snapshot`，避免两个字段语义打架。

**分发层怎么拿到这些**：`commit()` 返回 `meta`，动词在 commit 之后追加的提示通过 `{...result, stderr: result.stderr + extra, meta: {...result.meta, report: ..., plan: ...}}` 合并。`adopt` 走独立写盘路径，同样自行填 `meta`（不与 `--report` 文件冲突：`--report` 仍照写，JSON 里 `report` 字段是该转换摘要）。

**`--json` 的覆盖面**：写命令（new/close/reopen/status/rename/body/criteria/narrow/priority/split/prune/sync/adopt/limits）。命令函数本身不感知 JSON；分发层统一序列化。

- 成功与 `(no changes)`：stdout 一行 JSON；stderr 为空；
- 失败（**exit 1/2/3/4 一律**，包括 `missingIssue` 的 exit 1）：stdout 一行 JSON `{ok:false, code, command, error:"<stderr 文本>"}`；stderr 仍保留原文；
- `--dry-run --json`：含 `diff`、`snapshot`、`plan`（close note 时）；
- 文本模式（不带 `--json`）逐字节不变；读命令的 `--json` 不受影响。

JSON 顶层形状：

```json
{ "ok": true, "code": 0, "command": "body", "id": "16",
  "dryRun": false, "receipt": "#16 body appended",
  "snapshot": "…",
  "warnings": [ { "code": "W264", "line": 61, "id": "16", "message": "…" } ] }
```

序列化在分发层完成；`meta` 缺失时退化为 `{ok, code, command, error}`。

**`--if-plan` 与 `--json` 的配合**：`close --note --dry-run --json` 必须给出 `plan` 字段，否则脚本拿不到 token。保持「`--if-plan` 不能与 `--dry-run` 同用」的既有契约（`--if-plan` 是应用，不是预演），脚本流程是：`--dry-run --json` 取 `plan` → 真跑加 `--if-plan TOKEN --json`。

## 有意行为变化（需知会消费者）

1. 写命令 `--json` 从 exit 2 变为支持（#164）。
2. `close` 成功 stderr 多一行删除正文的统计（文本模式；`--json` 里在 `report`）。
3. 已关闭项 `close --note` 从 exit 2 变为追加 note（只给 note、或只给与当前相同的 status 时）。
4. 正文围栏内的 close-note 示例从 exit 3 变为可写入。
5. `new` 跳号时 stderr 多一行 note；显式拒绝文案改写。
6. `show --json`/`list --json --with-body` 在有前言时多 `preamble`/`preambleLines`。
7. `find --json` 多 `scope`；文本零命中文案变化（退出码不变）。
8. `sync --merge-nearby` 对「空 canonical + 纯列表补充」从报错变为可合并。

## 验收（每条对应反馈判据）

- #27：关闭一条双判据项后 `check` 的 W202 不增加；`fixtures` 与真实台账副本 W202 归零（记录帧不再报）。
- #183：副本上 `reopen → append → close` 的 stderr 含删除行数/字节；已关闭项 `close --note` rc=0 且 `closeNotes` 多一条，正文与判据不变。
- #187：围栏内帧示例可写入、check 0 error；可见伪造帧 exit 3 且点名行号。
- #184：内层标签报错含 `Lx` 与片段；#185：三种入口都给出裸标签行号。
- #180：`show --json.preambleLines` 逐字节等于首个标签前的正文；无前言时字段不出现。
- #181：零命中 JSON 含 `scope.complete` 与计数；文本含扫描范围；exit 0。
- #171：默认跳号 stderr 含被跳号与引用行号；显式拒绝文案含引用行号。
- #176：`sync --merge-nearby --dry-run` 把空 canonical 填成非空；合并后 close 成功且条目数正确。
- #164：`new --json` 输出可解析 JSON 且顶层 `snapshot` 可用于下一次 `--if-unchanged`；`close --note --dry-run --json` 的 `plan` 可用于真跑 `--if-plan`；`--json` 失败码与文本模式一致（含 exit 1）；全部既有测试通过。

## 风险

- #187 的隐藏判定放宽可能让「附录里被围栏遮住的帧」漏报：用 `inAppendix` 限定，附录内维持现状，并加回归。
- #164 的 JSON 出口若从 `commit` 之外拼装会与真实快照脱节：只在 commit 内生成 `snapshot`。
- #176 合并空 canonical 会产生一次正文改写：必须走 `--dry-run` 预览与 `--if-unchanged`，不自动触发。

## 附：#155 标签边界（只出 spec，本轮不实现）

`docs/superpowers/specs/2026-11-30-label-boundary-design.md`（另文）冻结规则：什么形状才算标签（粗体长度上限、句末标点、已知标签词表与括注）、句子形粗体从 `labelBlocks`/`--label`/`--before` 移除的迁移路径、对既有台账的影响与两个版本的兼容窗口。