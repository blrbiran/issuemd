# 写安全收口与读写一致性（第三十四轮）

日期：2026-12-01
依据：`issuemd_dogfooding/issue-20261124.md` 第五十五轮后的开放项；owner 会话裁定范围 = A + B + `body --from-manifest` 接线
基线：`main`（第三十三轮后），`TZ=UTC npm test` 1391 pass / 0 fail
审阅：独立 subagent 首轮 1 blocker + 8 should-fix，全部折入本版

## 意图

上一轮把「写命令会说话」补到了回执层，但测试者在真实台账上仍然遇到三类问题：

1. **数据静默丢失**：#191 `close → reopen` 得到看似合法的空骨架；#196 整篇 `--body-file` 丢块完全不可见；#201 写入端允许造出重复标签、定位端却要求唯一。
2. **读视图与命令行不一致**：`check --json` 缺 `diagnostics`；`show --label` 不认 `**LABEL**`；`find` 的 `-` 开头模式报错不可执行；`list` 重复 flag 静默取最后一个；`counts` 缺 `byPriority`；错误文案把标签一行逗号平铺、把合并行说成「singleton」。
3. **批量写没有入口**：`body --from-manifest` 的库层与 spec 已冻结，CLI 未接线。

本轮收口这三类。原则：不扩 scope，不改既有退出码语义（除本文列出的），所有新提示在 `--dry-run` 与真实写入中一致可见。

## 目标 / 非目标

**目标**

- A1  `reopen` 在**没有归档可还原**时，stderr 明确指出「原正文已在 close 时删除，本次重建的是空骨架」，并给 git 恢复路径（#191）。
- A2  `body --body-file` 整篇替换时，`report` 点名被删除/新增的可见标签块，非空块消失至少一行警告；`--dry-run` 与 `--json` 一致可见（#196）。
- A3  `body --append` 拒绝与现有标签重名的新块（W206 豁免的 `Q`/`A` 除外），报错给三条可执行出路；写入端与 `--before` 共用同一条「标签唯一」规则（#201）。
- B1  `check --json` 顶层新增 `diagnostics: {errors, warnings}`，与 `list`/`show`/`counts` 同形；旧键保留（#189）。
- B2  `TEMPLATE.md` 以单个 `\n` 结尾；新建台账因此以换行结尾。既有文件尾字节仍逐字节保留（#190）。
- B3  `show --label` 接受 `**LABEL**` 与裸名；已关闭项的关闭复核记录排在正文**之前**；`close --keep-body` 回执点名归档行号（#194）。
- B4  `--before` 未命中：最多 6 条候选 + `did you mean` + `--before` 语义说明；`show --label` 未命中的标签列表逐行带引号、可直接复制（#199、#192）。
- B5  `list` 的 `--priority`/`--status` 接受重复 flag 合并与逗号分隔；`counts --json` 新增 `byPriority`（#200）。
- B6  `find` 的 `-` 开头模式：错误文案给出可照抄的完整命令；`--help` 与 SKILL 各给一例（#197）。
- B7  `prune` 对合并 id 行 / 开放项 / 无归档三类失败分别给可执行文案；`W250` 对合并行提示 `split`（#193）。
- B8  `W203` 加入 advisory 豁免集合；SKILL 写明「删节后手改 guide 引用」（#160）。
- C1  `body FILE --from-manifest MANIFEST --dry-run | --if-plan TOKEN` 接线：一次提交多条正文，单快照、原子、失败零写（#159、#161 的批量面）。

**非目标**

- 不改 `close` 默认删除正文（ADR-0003）；#188 维持开放项 `close --criteria` exit 2，只改测试者判据口径（owner 裁定）。
- 不做 `section --move-to/--drop`、`body --archive-to`、legacy→v3 升级、轮次块候选、`priority/status/rename` 批量（#158/#159 剩余/#198）。
- 不做 `--from-manifest` 对 `priority`/`status` 的扩展。
- 不实现 #155 标签边界（spec 已冻结）。
- 不新增 `check` 对「空骨架」的诊断（见 A1 说明）。
- 不做写路径增量/性能优化（#161 的性能面）。

## 约束

- 所有写命令保持原子写、`--dry-run`、`--if-unchanged`；文本模式既有成功输出逐字节不变，除非本文列出。
- 新增 JSON 字段只增不改；退出码语义不变（例外：无）。
- `--json` 写回执形状不变；新信息进 `report`。
- `--from-manifest` 复用 `src/body-manifest.ts` 的捕获与 `manifestPlanToken`。

## 设计

### A1. reopen 的无归档提示（#191）

`cmdReopen` 在 `archived == null`（没有可还原的 kept-body 归档、本次生成的是合成骨架）时，在成功回执的 stderr 追加：

```
note: #N had no kept-body archive, so this reopened body is a skeleton rebuilt
      from the table row; its acceptance criteria (and closure reason, if any) were
      restored, but the previous free-form body is not available here. Recover it
      from git (git log -p -- FILE), or keep bodies with 'close --keep-body' / record evidence with 'close --note'.
```

- 措辞只声明「没有归档可用」，不声称「close 时删除」——归档也可能已被 `prune` 删除，工具无法证明删除时机。
- 仅在**成功生成骨架**的分支（`archived == null` 且本次实际写入）出现；`--keep-body` 还原路径不变；`--dry-run` 也打印。
- 若该行有判据或 `关闭理由` 被还原，文案点名「criteria（and closure reason）were restored」。
- 既有 W261 提示（重建后无判据时）保留，两者都在；顺序固定为「无归档提示 → W261」。
- `--json` 模式进 `report`。

**为什么不加 `check` 级诊断（W276）**：开放表行没有判据列（实测 `list --json` 的开放项无 `criteria` 字段），「空骨架 + 判据非空」的判定条件不存在；而纯骨架与 `new` 刚建出的项不可区分，W261 已覆盖后者。加 W276 只会对每条新建项重复报警。故只做 reopen 侧的点名，并在 SKILL 记录该形态。

### A2. `body --body-file` 的块级回执（#196）

替换路径（非 `--append`）在写前、写后各取一次**可见标签块的逐次出现**（`labelBlocksIn`，按 label 分组，保留逐次出现的原始行与行号；不是 label→一个值的映射）：

- `removed`：旧正文里非空的出现，在最终候选正文里找不到**逐字节相同**的块（重复出现按多重集一一配对，配对不上的才算删除）。
- `added`：新正文里非空的块，在旧正文里找不到逐字节相同的块。

`report` 追加（仅当 `removed`/`added` 非空；`--dry-run` 与真实写入都打印，`--json` 进 `report`）：

```
body blocks: +1 -2 (根因, 影响)
```

`removed` 非空时再追加一行：

```
warning: removed non-empty block(s) from #ID: 根因 (L12, 5 lines, 120 bytes); use --append or edit only that block if this was accidental
```

- 回灌同一正文（`show --body-only` → `--body-file`）不产生该行。
- 与 `--drop-criteria` 的关系不变：判据条数丢失仍走既有拒绝/提示；块级回执是补充可见性，不新增拒绝。
- 既有 `wrote … replaced, N bytes` 行不变。

### A3. 写入端拒绝重复标签（#201）

`cmdBody` 的 `--append` 分支，在注入/插入**之后**对最终候选正文取可见标签出现，与执行前正文比较：

- 若**非豁免标签**在插入后出现次数 `after > max(1, before)`（`before` 为插入前该标签的出现次数），exit 2。`before == 0` 时 `after` 必须 ≤ 1，所以全新标签只出现一次是允许的（含自动注入的 `复测记录 N`）；只有把已有标签变成并列的第二次出现才拒绝。`Q`/`A` 对话块按 W206 口径豁免。

```
issuemd body: append would create duplicate label **X** in #ID (existing at L56, new at L61);
  rename it (e.g. **X 2**), insert before the existing block with --before **X** (only when the appended text has a different label), or replace the whole body with --body-file
```

- 自动注入的 `复测记录 N` 走既有唯一化逻辑，不受影响。
- append 目标 issue 尚无正文块时（块缺失分支），同样执行该检查。
- `--before` 的定位端行为不变（仍要求唯一），但报错改为同一句规则并给「先重命名或删除重复块」的出路。
- 不新增 `--allow-duplicate-label`。

### B1. `check --json` 的 `diagnostics`（#189）

`cmdCheck` 的 JSON 分支追加 `diagnostics: diagnosticsField(report.errors, report.warnings).diagnostics`（即 `{errors, warnings}`），保留顶层 `errors`/`warnings`。新增跨视图回归：干净台账上 `list`/`show`/`counts`/`check` 的 `--json` 都含同形 `diagnostics`。

### B2. TEMPLATE 尾换行（#190）

- `TEMPLATE.md` 以单个 `\n` 结尾（当前无）。
- 改写路径不动：既有文件写入仍逐字节保留 `finalNewline`（`terminate()` 契约）。由此 `cp TEMPLATE.md` + `new` 得到的新台账以换行结尾；既有「无尾换行」文件保持不变。
- **需同步修改的既有测试**（有意的口径变化）：`src/dogfood.test.ts` 中依赖「`file()` 得到的 TEMPLATE 副本无尾换行」的用例，改成显式构造无尾换行内容；断言「无尾换行 diff 可 patch」保留。
- SKILL 加一句：issuemd 保留源文件尾部换行状态；从 TEMPLATE 新建的台账以换行结尾。

### B3. show 的标签与顺序、close 的归档行号（#194）

- `show --label`：输入先做与 `--before` 相同的规范化（去首尾 `*`、去首尾空白），再 `labelName`。`--label '**根因**'` 与 `--label 根因` 返回同一块、rc 一致。已关闭项的判据列分支（`closedCriteriaLabel`）用同一规范化结果判断。
- `show` 文本视图顺序改为：头部 → `判据` → 关闭复核记录（每条：空行 + 标题 + 文本）→ 正文。`--body-only`、`--json`、`--label` 不变。
- `close --keep-body` 的 `kept N body line(s), M bytes in 附录` 追加 ` at L<n>`，n 为**写入候选**里归档标题的实际行号（在候选数组上重新定位，不用旧坐标）。`--json` 的 `report` 同步。

### B4. 未命中标签的可执行文案（#199、#192）

`--before` 未命中：

```
issuemd body: no visible label **不存在的标签** in #263; did you mean **验收判据**?
available (7):
  **现象**
  **根因**
  … 1 more; use 'issuemd show FILE ID --label NAME' to list them
--before LABEL inserts the new text just before that label
```

- 候选 ≤ 6 条逐行平铺，> 6 条只列前 6 条 + 剩余数 + 查看命令。
- 近似匹配：归一化（去空白、NFKC、大小写折叠）后相等或互为包含，或编辑距离 ≤ 1；取最优一条。

`show --label` 未命中：

```
(no label: **根因**)
labels in #1:
  **现象**
  **验收判据**
```

- 逐行、带 `**`、可直接复制；不再逗号平铺。

### B5. `list` 多值过滤与 `counts.byPriority`（#200）

- `OPTIONS.priority` 与 `OPTIONS.status` 改为 `{ type: "string", multiple: true }`（Node `parseArgs`）。这会改变所有命令的 `values.priority`/`values.status` 类型为 `string | string[]`。
- 新增 `one(value)` 取最后一个（非 list 命令的既有语义：后写覆盖先写）；`many(value)` 拆逗号、去重、保序。
- `list`：`priority`/`status` 按 `many()` 得集合；逐值校验（非法值走既有 `unknown priority/status` exit 2，点名非法值）；`filterRows` 接受 `string | string[]`（集合成员匹配）。
- `wrongTable`/`wrongPriority`/`undeclaredStatus` 对多值：仅当集合**全部**落在另一张表/未声明状态时给出。
- 其他命令（`new`/`close`/`reopen`/`narrow`/`status`）统一用 `one()`，行为与今日逐字节一致。
- `counts --json` 的 `counts` 增加 `byPriority`：按 id 计（与 `byStatus` 同口径，跨开放/关闭表），键 `"P0".."P3"`、`""`（未设）及任何未声明值；按 P0→P3→`""`→其余排序；零桶省略。`check --json` 的 `counts` 同源因此同步出现该键。
- `counts` 文本与 `--markdown` 输出不变。
- 更新 `fixtures/canonical-clean.expected.json` 的 `counts`（新增 `byPriority`），这是有意的 golden 更新。

### B6. `find` 的 `-` 开头模式（#197）

`run()` 的 `parseArgs` 异常分支：错误码为 `ERR_PARSE_ARGS_UNKNOWN_OPTION` 且 `argv[0] === "find"` 时，从错误消息取回原始 token（`/Unknown option '(.+?)'/`），从 `argv` 取第一个非选项位置参数作为 FILE，生成：

```
issuemd: Unknown option '--file'.
To search for a pattern starting with '-', put it after FILE and '--':
  issuemd find ledger.md -- '--file'
If '--file' was meant as an option, run 'issuemd find --help'.
Try 'issuemd --help'.
```

- 重建的命令对 FILE 与 token 做 shell 单引号转义（`'` → `'\''`）。
- 原有 `ambiguous` 提示保留；其他 `parseArgs` 错误原样透出。
- `find FILE --json ...` 这类已知选项不会被该分支捕获；`cmdFind` 的参数缺失文案补一句 `--` 用法。
- `--help` 的 find 行与 OPTION_HELP 补一句；SKILL 的 find 节加一个 `-` 开头示例。

### B7. prune / W250 的三类失败（#193）

`prunableArchive` 按**所有权**与**归档是否存在**分别判定（不再用 `!owner.exact` 一刀切）：

1. 同一 id 命中多个 owner（开放/关闭/不可读行）→ 既有「conflicting owners」，列出各行号。
2. owner 是开放表行 → `#197 is open, not a closed row; only a closed issue can have a kept-body archive`（exit 2）。
3. owner 是关闭行但行内有多个 id（合并行）→ `L93 row holds N ids (263, 262); split it first with 'issuemd split FILE 263'`（exit 2；仅当该行可 split，否则给「用全名/先合并」）。
4. owner 是关闭行但 id 是区间的一部分（非精确单号）→ 点名该行与可用写法。
5. owner 精确且关闭，但无归档 → 既有 `no kept-body archive for #N` 保留。
6. 其余（多归档、边界无法证明等）保持现状。

`check` 的 W250：若该 id 是关闭**合并行**的一部分，文案改为
`Issue body kept in 附录; the closed row L93 holds several ids — run 'issuemd split FILE ID' first, then 'issuemd prune FILE ID'`；
单号行逐字不变。

### B8. W203 advisory（#160）

- `STRICT_EXEMPT_WARNINGS` 增加 `W203`。理由：成因（删/改节名）是合法编辑，修复只能手改文案。
- `check` 文案不变；SKILL 的 W 表补 W203 一行（「删节后要手改 guide 引用」）；`--strict` 的 OPTION_HELP 列表补 W203。
- **需同步修改的既有测试**：`src/round30-small.test.ts` 中「块外 W203 使 `--strict` exit 3」改为 exit 0，保留「warning 仍出现」断言。

### C1. `body --from-manifest`（#159/#161 批量面）

**CLI**

```
issuemd body FILE --from-manifest MANIFEST --dry-run
issuemd body FILE --from-manifest MANIFEST --if-plan TOKEN [--if-unchanged SNAPSHOT]
```

- 该模式不得传 ID、`--body-file`、`--append`、`--before`、`--move-evidence`、`--drop-criteria`；`--dry-run` 与 `--if-plan` 互斥，恰好其一。
- 输入捕获完全复用 `captureManifest`（严格 JSON、去重键、UTF-8、no-follow 稳定读取、拒绝别名/软链/FIFO、拒绝裸 CR、manifest BOM 接受）。台账也来自同一次 `captureManifest` 的 `ledger` 捕获，**不**再走 `loadWritable`，避免两次读取不一致。

**构建候选**

1. 用捕获的台账字节解码；先做与 `loadWritable` 相同的编码/行尾闸门（非法 UTF-8、混合行尾），并**无条件**拒绝裸 CR（`writeBlockReason` 只在有 close-note 签名时才查裸 CR，不能依赖它）。
2. 每个 item：id 经 `idText` 比对 `bodyBlocks`；必须**恰好一个**可见归属正文块；id 是唯一 owner（开放/关闭/不可读行合计恰好 1 个 owner，且为开放表行）。正文按单项规则规范化（去 BOM、折 CRLF、去首行空行、拒绝未闭合围栏、拒绝 `#`/`##` 标题、拒绝 `### Issue …` 首行）。
3. 目标正文载荷区间两两不重叠；按**逆序**替换载荷（保留 `### Issue N: title` 标题行），得到候选行数组。
4. **守恒证明（核心）**：从旧行数组与候选行数组中分别剔除所有被替换的载荷区间，剩余数组必须逐字节相同。这同时覆盖未选正文、表格、受控块、可见/隐藏/损坏归档、块状态掩码。
5. **引用定义守恒**：`--body-file` 只替换正文载荷，但选中正文可以重定义一条链接引用（`[ref]: /old` → `[ref]: /new`），从而悄悄改变未选正文或附录里 `[x][ref]` 的指向。对每个选中正文，抽出一条正文内**引用定义**（`^\s{0,3}\[[^\]]+\]:\s*\S` 行）的多重集；同一台账内的引用定义按「定义名 → 目标」比较写前/写后必须完全相等，否则拒绝并点名定义名（预览也拒绝）。
6. 每个替换区间写回后，重新解析候选并从该块读回，必须逐字节等于输入正文（规范化后）。
7. 任一条件不成立 → 整批拒绝，点名 ID/行号；文件字节不变。

**判据变化报告**：对每个选中正文，用 `criteriaOccurrences`（含 canonical 与补充）计算 `before → after` 的条目多重集差异，预览逐项列出 `#ID criteria: N → M`，有删除列出前 3 条首行。仅报告，不新增拒绝（与 `body --body-file` 的 `--drop-criteria` 口径一致：单项替换允许改判据，批量同样允许并逐项可见）。

**预览（`--dry-run`）**

- stdout：整批 unified diff（沿用 `unifiedDiff`）。
- stderr：逐项 `#ID body replaced, N bytes`、`#ID criteria: old → new`（如有）、`body blocks: +a -b`（如有）、`plan: v1:…`、`snapshot: …`。
- `--json`：`{ok, code, command:"body", dryRun:true, snapshot, diff, plan, report, warnings}`。

**应用（`--if-plan`）**

- 先校验 token 语法（`/^v1:[0-9a-f]{64}$/`），不合法 → exit 2。
- 重新 `captureManifest`、重建候选、重算 token；不一致 → **exit 4**，点名能定位到的变化输入（manifest / 某个正文 / 台账），要求重新预演。
- 锁内复核：`commit` 的 `loaded.doc.stat` 取自 `captureManifest` 捕获的台账 `stat`；`writeAtomically` 在 rename 前按 dev/ino/size/mtime/ctime 比对，变化即 exit 4。这与其余所有写命令同一保证（不额外声称检测父目录在两次核验间被替换）。
- token 一致 → 走共享 `commit`（锁、原子写、新错误拒绝）。
- 全批 no-op（所有正文与当前一致）→ `(no changes)`，exit 0；plan 核对在 no-op 之前。
- 重建过程中的结构性失败（id 非开放单号、正文非法、守恒证明失败）→ exit 2（输入非法）或 3（候选校验失败），零写入；区别只在 token 有效且原计划本可重建、但当前输入已变时用 4。

**plan token 内容**

```
v1:sha256(canonical({
  version: 1,
  ledger: {path, parentIdentity, bytesHash},
  manifest: {path, parentIdentity, bytesHash},
  items: [{id, path, parentIdentity, bytesHash}] (按 manifest 顺序),
  candidateHash: sha256(terminate 后的最终字节，含 BOM/EOL/finalNewline),
  options: {dryRun: false}
}))
```

`captureManifest` 已返回 `ledger.parentIdentity`、`manifestParentIdentity`、每项 `parentIdentity`；直接绑定，不重算。`--if-unchanged` 是独立附加门禁。

**不做**：stdin 正文、`priority/status` manifest、跨文件外置、增量写。

### 文档更新

- `docs/spec.md`：`body --from-manifest`、`check --json.diagnostics`、`counts.byPriority`、`list` 多值、`show --label` 规范化与顺序、W203 advisory、`prune` 文案、`body` 块级回执与重复标签规则、`reopen` 无归档提示。
- `skills/issuemd/SKILL.md`：同上要点 + find `-` 模式示例 + TEMPLATE 尾换行说明。
- `--help`：`body` 的 `--from-manifest`/`--if-plan`，`list` 多值，`find` 示例。

## 验收

1. `TZ=UTC npm test` 全绿；`npm run typecheck`、`npm run build`。
2. 三份真实台账只读复测：`check` 0 error；前后 SHA-256 不变。
3. 每条 A/B 项至少一条回归测试，命名引用台账编号。
4. `body --from-manifest`：3 条成功只产生 1 个 snapshot；第二条非法时零写入；预演后改一个正文 → `--if-plan` exit 4；预演后改台账 → exit 4；任一区间外字节改动 → 拒绝。
5. 文本模式既有输出逐字节不变，除本文列出的 4 处（`show` 顺序、`--before`/`show --label` 未命中文案、`prune`/W250 文案、`reopen` 无归档提示、`close --keep-body` 的 `at L<n>`）与 3 处测试口径更新（TEMPLATE 尾换行相关、W203 strict）。