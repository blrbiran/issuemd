# 第四十四轮：判据归属保护、关闭预览与可执行提示（设计）

日期：2026-12-04。状态：**已独立审阅，§F 为最终裁定**。依据：测试者台账 `issue-20261124.md` 的 #124/#155/#241、#284、#193/#256/#260/#234；第八十九轮复测（`6f31b14`）与当前 `main`（`2cdf9d3`）逐条对照，隔离夹具复现。基线：`main` `2cdf9d3`，全部测试 2,910 通过（第四十三轮记录）。

## owner 范围裁定（2026-12-04，会话中）

- 本轮处理：判据保护（#124/#155/#241）、#284、#193/#256/#260/#234。
- #277 外部整份覆盖另立设计议题，本轮不改行为，也不承诺检测整份回滚；现有 `concurrency.md` 契约措辞保留。
- #279/#281、#271 等已实现项由测试者复测；本轮不改测试者台账。
- push 授权不延续；合入 `main` 后由 owner 决定推送。

## 意图与用户影响

测试者最痛的不是「少一个诊断码」，而是**以为记下了、实际关闭结果里没有**：

1. `**验收判据**` 下列 `1. A`、`2. B`，中间夹普通说明或短粗体 `**注意**`，再接 `- C` 或重启编号 `1. C`。当前 `show --json` / `list --with-body` 的 `criteriaItems` 只有 A、B；`check --strict` 通过；`close --criteria-from-body --drop-body` 成功，关闭表的判据只有 A、B。默认关闭会备份正文、`--keep-body` 保留正文，所以 C 仍可找回，但**关闭行本身丢失 C**。
2. 旧问题 #241 的「照 W268 提示给散文加 `**复核记录**` → 续编号 `3. C` 移出判据」已由 W281 修复；但换列表类型、重启编号等形态仍漏。
3. 关闭预览把同一份待备份正文在台账删除 diff 和归档新增 diff 各打印一遍，真实台账一次审阅 30 KB 量级（#284）。
4. 若干提示会给出**不可执行**的下一步（#193 W272 仍建议直接 prune 合并行；#256 成功后建议撞重名的 `--id` 重试；#260 候选含不可定位句子、重名无结构化既有 id；#234 已有 note key 只在散文中）。

目标：正文来源的判据不再有「无声遗漏」的关闭路径；存在归属歧义时必须让用户看见并审阅；不把明确写出的独立复核列表误伤。关闭预览在保留可审阅信息的前提下缩短。提示给出的下一步必须可执行。

非目标：

- 不引入「判据完整语法」的新可寻址块类型，不改变 `labelBlocks` 的既有读视图语义（除非本设计明确指定）。
- 不把 `docs/spec.md` 的全部 `--help` 镜像重写；只同步受影响动词。
- 不检测外部整份回滚（#277 另议）；不删除归档帧；不恢复已外移判据；不改测试者台账。
- 不改变 `close --criteria TEXT` / `--no-criteria` 的显式覆写语义：显式提供判据始终放行。

反目标：为消灭告警而扩大判据块导致把独立复核记录计入关闭判据；为提高预览可读性而删掉台账 diff 或 `nextCommand`；为「可执行」而自动改用户正文。

## A. 判据归属保护（#124/#155/#241）

### A1 现象边界（已在 `2cdf9d3` 的隔离夹具确认）

触发形态（`**验收判据**` 块内已有列表，之后出现边界行，再出现列表）：

- 边界为普通散文段落（空行后整段文字）；
- 边界为短独立粗体标签（`**注意**`、`**注意：**`），无复核语义；
- 之后列表**换型**（`1.` → `-`）或**重启编号**（`1.`）；
- 或 `**必须**先跑完 A。` 这类粗体句（句号结尾）之后接上述列表。

四种组合均为 `criteriaItems=["A","B"]`，正文原文仍有 C；`check --strict` 0；`close --criteria-from-body --drop-body` 0 且产物无 C。换成 `**复测记录（2026-12-04）**` 这类明确复核边界、或 `body --append` 写入的带章复核块时，实测全绿——这是必须保留的负对照。

口径：`show`/`list --with-body` 与 `close` 取同一份 `criteriaItems`；`close` 依赖 `check` 已产生的 W268/W281/W264 拦截。问题的根因是**归属判定与关闭保护之间的缺口**，不是读视图单独算错。

### A2 设计选择

**不改变既有判据归属**（C 仍不进入 `criteriaItems`），只补「候选风险」诊断与关闭闸门。理由：

- 正文无法仅凭 Markdown 可靠区分「C 属于判据」与「C 是独立列表」；自动纳入会把普通清单（例如「后续步骤」）写进关闭表。
- 既有 spec `2026-11-30-criteria-list-boundary-design.md` 明确维持「普通叙述后新列表且无句形粗体」的归属；推翻它需要更强的证据，且会改变所有台账的读视图。
- 用户可恢复：默认 close 已备份正文，`--keep-body` 保留正文；真正要修的是**关闭表**与**用户预期**的落差。

备选（未选）：把换型/重启列表自动并入判据——会大量误吞；关闭时静默要求 `--criteria TEXT`——会让合法关闭全部卡住；只改 `show` 文案——无法阻止 `--drop-body` 丢数据。

### A3 新诊断 W290（非 advisory，最终契约见 §F）

`check` 每个开放项一条，当且仅当：canonical `**验收判据**` 块内已有**非空列表**，块边界之后（到下一个 label/heading/E123 边界前）存在**可见的非空列表项**，且边界或其后内容**不是**明确的复核/独立节边界。判定复用现有 `criteriaBoundaryHints` 的扫描顺序与可见性，扩为「换型/重启/普通散文/短粗体」四类，输出：

- `line`、`id`；
- 候选行号（第一个不会被纳入的列表项）；
- 文本：`L<n>: a list after the criteria boundary may not be included in 验收判据 (currently N items); review it and move it under **验收判据** if it holds criteria`；
- `--json` 增加结构化字段 `criteriaCandidates: [{line, firstItemLine, reason: "prose"|"short-label"|"list-change"|"restart"}]`（`check --json` 顶层按 id 汇总或每条 warning 带 `candidates`；实现时择一并写进 spec 的接口节）。

不噪声化：

- 明确复核节（`复核记录`/`复测记录`/`已盖章复核头`/`非目标`/`风险点`/`补充实测` 等既有 `isReviewSectionLabel` 语义）不报；
- 边界后无列表、或列表为空不报；
- 封闭围栏/HTML 注释内的列表不单独报（沿用现有可见性）。

W290 不进入 `STRICT_EXEMPT_WARNINGS`（`--strict` 失败），理由：这是「关闭会丢判据」的数据风险，不是历史观测；与 W281 同级。真实三本台账上线前先只读计数，若出现大量误报则退为 advisory 并说明（此判断留给实现者，但必须在 handoff 记录实测）。

### A4 关闭闸门

`close` 从正文取判据（默认、`--criteria-from-body`、`--keep-body`、批量）时：

1. 若该项有 W281 或 W290，exit 2，字节不变，列出候选行号与三个明确出口：
   - 把候选列表移到 `**验收判据**` 下（或并入条目）；
   - `--status S --criteria TEXT` 使用审阅过的显式判据；
   - `--no-criteria` 明确不带判据。
2. `--keep-body` **不再**作为绕过 W290 的理由（与 W281 同口径：单元格仍缺候选）。W268 的旧行为不变；W290 与 W268 同时出现时只报一次合并文案。
3. `--drop-body` 的预演与真实写入都必须被上述闸门拦截；预演额外在 diff 后打印候选行清单与「关闭表将只写 N 条」。
4. 显式 `--criteria TEXT` / `--no-criteria` 始终放行。
5. 批量 close：任一 id 命中 W290 即整批 exit 2，`nothing written`，逐 id 列出候选（沿用 W281 的批量语义）。

### A5 读视图提示

`show` / `list --with-body` 在 stderr 加一行（不改变 JSON `criteriaItems`）：

- `note: #ID criteria may also include L<n> … (W290); run 'issuemd show FILE ID --json' for candidates`

`--json` 在 `show` 顶层加 `criteriaCandidates`（与 A3 同结构）；`list --with-body` 默认视图不新增字段以免体积回涨，仅在 `--fields` 显式请求时给。文本模式下 `show` 在判据块后附 2–3 行候选摘要（有界，最多 3 行）。

### A6 固定负对照（测试必须保留）

- `**复测记录（2026-12-04）**` 下的独立列表：不报 W290，close 正常。
- `body --append` 写入的带轮次戳 `**现场**：…` + 无序列表：不报 W290。
- `**非目标**` 后的列表：不报。
- 围栏内示例列表：不报。
- 普通正文没有 canonical 判据：不报（走既有 W261/W206）。

## B. 关闭预览去重（#284）

### B1 现状

`commitWithArchive` 预览默认 `archiveTailDiff()`，把整个归档 payload 以 `+` 行打印；同一正文在台账 diff 里已以 `-` 行出现。受影响的默认路径：单条 `close` 备份正文、批量 `close`、`prune --to-archive`。已有 `archiveSummary: true` 的路径只是少数。

### B2 设计

1. 单条与批量 `close` 的归档预览改用**帧摘要**（`archiveFrameSummary`）：帧头、行数、字节数、sha256 前 16 位，并保留台账 diff 与 `nextCommand`。摘要文案明确 `payloads are the ledger diff's removed lines`，让用户知道归档内容可从删除行逐字核对。
2. `--json` 的 `archive` 字段保持现有结构（`{file, created, frames:[{key,sha256,lines,bytes,appended}]}`），`diff` 字段仍只含台账 diff；如需完整归档补丁，新增显式选项 `--archive-patch`（默认关闭）并在 `--json` 的 `archive.patch` 给出。这样脚本兼容，文本默认变短。
3. `prune --to-archive` 暂不改默认：其 JSON 没有 `archive` 元数据，先补元数据再评估；本轮若时间允许，给它同样的摘要并补 `archive` 字段（同一规则），否则在 handoff 记为遗留。
4. 文档与测试：`references/new-and-close.md:18` 与 `docs/spec.md` 第 7 条、`round36-close-archive.test.ts:132` 的 `+++ b/x.archive.md` 断言需同步；新增测试断言摘要存在、载荷不在 diff 重复、`--archive-patch` 时补丁出现、应用字节不变。
5. 行为变化需知会：默认文本与 `--json.diff` 不再含归档载荷；`--archive-patch` 是可选恢复。预览体积上限（例如 97 行正文）应显著下降，测试记录实测字节。

### B3 验收

- 单条/批量 close 预览：同一非空正文行只出现一次（台账 `-` 行）；归档段只有摘要；`close` 应用后字节与 base 一致。
- `--archive-patch` 输出旧形状，且仅在该选项下。
- `--keep-body` 路径无归档段，不变。
- `prune --to-archive`：若改，断言摘要与 `archive` 字段；若不改，测试保持旧形状并记录。

## C. 可执行提示（#193/#256/#260/#234）

### C1 #193 W272 与 W250 共用候选所有权

- W272 的每个候选显示完整 ID、关闭表行号、归档块行号；若候选在合并/区间行上，下一步必须是 `issuemd split FILE ID` 再 `prune`，不得直接给 prune。
- W250 已有合并行 split 提示（`src/ledger-check.ts:434`），W272 复用同一判定函数。
- 测试：合并行夹具断言 W272 文案含 `split`、不含直接 `prune --to-archive`；拆分后同一预演 exit 0。

### C2 #256 跳号后的 `new` 建议

- 预演阶段（`--dry-run`）若 `skipped` 含被正文引用的 id，给出可执行的 `--id N` 重跑命令（已存在部分行为，补同一行命令与 `show` 路径）。
- 真写成功后，提示不得再建议用同一标题 `--id N` 重试（会撞重名）。改为：`filed #M; #N stays reserved by the citation at L<n>; to file #N anyway use --allow-duplicate-title (this creates a second issue)`。
- `--json` 的 `skipped[]` 增加 `reason: "cited"|"table"|"archived"|"marker"` 与 `action` 字段（可选，保持向后兼容）。
- 测试：真写后按旧提示重试应 exit 2；新提示不含撞重名的组合；`--allow-duplicate-title` 是显式另一件事。

### C3 #260 候选与重名

- `--before` 未命中时，`available` 只列**可定位**标签（句子形粗体标为 `unaddressable` 或排除并单列一行说明），命中分支不再拒绝被列出的项。
- `new` 重名拒绝的 `--json` 增加 `existingId`（或 `existingIds`）、`existingSummary`；文本给 `issuemd show FILE ID` 可复制命令。既有 `--allow-duplicate-title` 语义不变。
- W275 文案保持；不新增分组字段（此前裁定拒绝 `alternatives`，本轮不翻）。
- 测试：句子标签不出现在 `available`；重名 JSON 有 `existingId`；`show` 命令可执行。

### C4 #234 重复 note key

- 连续重放相同 `--note-file` 时，`--json` 在顶层给 `noteKey`（已有）**并且**在 `duplicate:true` 时给 `noteKey` 或 `existingKey`（与 `duplicate` 并列），脚本无需解析 `report` 散文。
- 文本仍打一行 note。
- A → B → A 是否再记是既有语义（只比最新帧），本轮不改。
- 测试：连续重放 JSON 有 `duplicate:true` 和独立 key；`show` 仍只见 `1.1`。

## D. 接口与兼容

- 新码 W290（`--strict` 失败）；`check --json` 新增 `criteriaCandidates`（形状见 A3，实现时敲定）。
- `show --json` 新增 `criteriaCandidates`（有则出现）；`list --with-body --fields` 可请求。
- `close` 在 W290 下 exit 2，与 W281 同级；文案必须含 `--criteria TEXT`、`--no-criteria`、移动候选三条出口。
- `--archive-patch` 新选项（close、可选 prune）；默认输出变化需同步 docs/spec、references、help。
- `new --json` 重名失败新增 `existingId/existingSummary`；`skipped[]` 可选 `reason/action`。
- `close --note --json` 的 `duplicate` 回执新增独立 key 字段。
- 不改 `criteriaItems` 的语义；不改 W268/W281 的既有判定（W290 是补充层）。
- `STRICT_EXEMPT_WARNINGS` 不新增 W290；文档 `check-codes.md`、SKILL.md advisory 清单同步。

## E. 测试与验证计划

- 每个改动遵守 TDD：先在 `2cdf9d3` 上写 RED（隔离夹具或直接单测），再实现 GREEN。
- 判据：四类触发形态 + 五类负对照；`show`/`list`/`check`/`close` 四条路径一致；批量 close；`--keep-body` 不绕过；`--drop-body` 预演与真写都拒绝。
- 预览：单条/批量/`--keep-body`/`--archive-patch`/`prune`；字节级应用等价。
- 提示：合并行 W272、真写后重试、句子候选、重名 JSON、重复 note key。
- 全量 `TZ=UTC npm test`、`npm run typecheck`、`npm run build`；真实三本台账只读 `check` SHA 不变；测试者台账只读，不改状态。
- 独立任务审阅 + 全分支终审；W290 在真实台账的计数写入 handoff（若误报多，回头调阈值而非静默降级）。

## 留给实现方的裁定

- W290 的 `--json` 结构：每条 warning 带 `candidates` vs 顶层按 id 汇总；选一种并保持 `show`/`list` 一致。
- W290 在真实台账的计数与是否维持 `--strict` 失败：先用只读计数验证，误报高则退回 advisory 并在 handoff 说明；不得静默放宽。
- `--archive-patch` 是否也用于 `prune --to-archive`：先补 `archive` 元数据再决定；不做则记录。
- W290 候选扫描的边界细节（嵌套列表、缩进、thematic break、HTML）复用现有可见性逻辑，不新增第二套规则。
- 测试文件命名沿用 `round44-*.test.ts`。

## F. 独立设计审阅后的裁定（本节优先于上文）

独立 builder check 提出八项接口与边界问题；owner 已授权遇问题按推荐执行。以下是实现方裁定，并非 owner 逐项选择：

1. **候选的证据与负对照**：W290 报既有 W268/W281 未涵盖的有证据候选，避免重复改变 W268 的 `--keep-body` 契约。普通说明接重启或换型列表、`**注意**` 类提示接重启或换型列表须覆盖；明确复核标签、带章块、`**非目标**`、`**后续步骤**`、已有 `**另一半：headless 路线的 concurrency 是 N 个进程**` 独立块作负对照。其他未知标签无法可靠识别语义，宁可保持原归属而不承诺穷尽；限定规则和未覆盖边界写入文档，禁止声称彻底消除所有隐患。W290 为非 advisory；若真实台账误报高先改进识别并记录，不能以 advisory 代替关闭保护。
2. **候选字段**：每条 W290 diagnostic 携带 `candidates: [{line, firstItemLine, reason}]`（绝对 1-based 行）；show 的 diagnostic 保留同一字段，避免为 list 增加新的 `--fields` 模式。`criteriaItems` 不变。W290 关闭拒绝不提供假想 diff：stderr/JSON 说明候选位置、已提取数量和操作出口；批量只报告拒绝项并确保整批零写入。
3. **归档预览**：单条与批量 `close` 的 `archive` 形状分别保持现状。默认预演台账 unified diff 加归档帧摘要，JSON `diff` 与文本 stdout 一致；默认输出不再保证可作为完整跨文件 patch。`--archive-patch` 作为仅影响预览展示的选项恢复原完整组合 diff，JSON `diff` 同步恢复，不另加 `archive.patch`；该显示选项不绑定写操作、不得使预览令牌或 nextCommand 不可重放。摘要不能声称所有载荷必定是 diff 的删除行：diff 可能把相同行匹配为上下文；明确让用户以原正文及哈希核对。`prune --to-archive` 本轮保留既有输出，另列后续评估。
4. **跳号收据**：保持 `skipped[]` 现有意义和内容，不扩大为所有占号来源的清单。预演只在指定 ID 确认可用时给可执行重跑命令；不确定或存在其他占号时说明原因、不伪造命令。成功后说明分配结果，不建议同标题再创建。
5. **W272**：保留按体积排序的最大块与整体统计；逐候选报告关闭行/归档行和可执行动作。仅在 split 实际支持的合并行提示 split，过宽范围或其他不能处理的形态给原因和人工审阅，不给必失败命令；缺失或多重归属也不提供虚假动作。
6. **标签候选**：`available` 只承诺标签可被寻址，重复标签标明 `--occurrence`；后续插入仍须通过写入守卫。带章句子可寻址，未盖章句子不可寻址且不能作为近似建议。
7. **重复 note key**：重复回执增加 `noteKey: latest.key`；不改变 A-B-A 或旧计划令牌的判定。
8. 先独立审阅本 spec，再基于审阅后契约正式修订计划。此前过早创建的计划草稿与 RED 测试只是草稿；开始实现前须按以上契约重审并运行 RED。