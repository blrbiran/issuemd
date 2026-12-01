# 第三十五轮 B：整节/单块外移与删除、priority/status 批量

日期：2026-12-01
状态：设计（实现前经独立 subagent 审阅）
依据：`issuemd_dogfooding/issue-20261124.md` #159（整节）、#196（单块）、#158 判据 2（`--archive-to`）、#198（批量调档）、#161/#177/#184（文档）。
上位设计：`2026-11-30-ledger-compaction-design.md`（已审阅的门槛清单）。本文是它的**v1 实现切片**：只实现门槛允许的最窄形状，凡门槛要求「无法证明就拒绝」的地方一律拒绝。

## 1. 共同原语：可证明的原始区间

外移和删除都作用于一个**半开原始行区间** `[from, to)`（1-based 行号，`to` 为区间后第一行），由同一个函数算出，预演、应用、恢复共用：

- **节**（`section`）：可见 H2 行（不在围栏/注释/raw HTML 内）之后，到下一条可见 H1/H2 之前；尾部空行归区间（保留一个空行给下一节的分隔由拼接保证）。
- **块**（`body` 的 `--archive-to` / `--drop-block`）：`labelBlocksIn` 给出的唯一可见标签块，从标签行到块末非空行；其后连续空行归区间，拼接后正文内只留一个空行分隔。

拒绝条件（exit 2 用法类 / exit 3 结构类，均不写）：

- 区间内或边界上有：`### Issue` 形标题（任何级别）、kept-body 归档标题或 marker、关闭备注帧、criteria 记录帧、`issuemd:` 受控注释（high-water/limits/guide/statuses/appendix:auto）。
- 区间起止落在围栏、HTML 注释或 raw HTML 块内部，或区间内有未闭合的上述容器（W270/W262 形状）。
- 节：标题是核心节（`索引`/`已关闭`/`正文`/`附录`/`怎么用`/`状态口径`）、标题不唯一、或不可见。
- 块：判据类标签（`isCriteriaLabel`/`关闭时判据`）、标签不唯一、标签不可见、块为空。
- 区间内有引用式链接定义（`[x]: url`）、HTML 锚点（`<a id=` / `<a name=`）或被区间外引用的 `#fragment`（v1 一律拒绝，不尝试证明）。
- 区间内的 `#N` 编号引用会改变占号（复用 `new` 的保留集合计算：移出前后保留集合必须相同；否则拒绝并点名编号）。

## 2. `section FILE "TITLE" (--move-to PATH | --drop) (--dry-run | --if-plan TOKEN)`（#159）

- 新增台账命令 `section`（符合 ADR-0006：它只作用于台账里的自定义 H2，不是通用 Markdown 编辑）。
- `--move-to PATH`：**目标必须是与台账同目录的新文件**（不存在、非软链、文件名不含锁保留名、不等于台账本身）。目标内容 = 节标题行 + 区间原始字节（保持 EOL/无 BOM），以换行结尾。源中区间替换为一行指针：`> 本节已移至 [PATH](PATH)（YYYY-MM-DD）`，H2 原行保留（guide 的 W203 不受影响）。
- `--drop`：删除整节（含 H2 行）。若 guide 受控块或其他可见文本引用该标题，预演与回执点名（W203 advisory 会出现）。
- **预演**（`--dry-run`）无副作用：stdout 为源 diff；stderr 给 `lines: N, bytes: B (pointer P bytes, net −D)`、目标路径与目标 sha256、`plan: v1:…`。
- **应用**必须 `--if-plan TOKEN`（无 token → exit 2）。token 绑定：台账路径与父目录身份、台账字节摘要、命令、选择器、目标路径、目标字节摘要、候选摘要。重算不符 → exit 4。
- **提交顺序**（move-to）：在台账写锁内，① 再次校验 plan；② 以独占创建（`O_CREAT|O_EXCL`，0644）写目标、`fsync` 文件与目录；③ 按普通写入门禁原子替换源（含 `check` 新错误拒绝）；④ fsync 源目录。② 之后失败：stderr 明说「目标已写入 PATH，台账未改；用同一 `--if-plan` 重试会复用该目标（字节相同才复用）」，exit 3/4。
- **恢复**：应用时若目标已存在且字节与计划完全一致、源仍是计划前态 → 跳过 ② 继续 ③；若源已是计划后态且目标一致 → `(no changes)` exit 0；其余目标已存在情况 → exit 2，不覆盖。
- 净减量 ≤ 0（指针比原文还长）时 `--move-to` 拒绝。

## 3. `body FILE ID --move-evidence LABEL --archive-to PATH`（#158 判据 2）

- 与 §2 同一协议与恢复语义；区间为 §1 的块。目标内容 = `# #ID <摘要> — <LABEL>` 一行标题 + 空行 + 块原始行。正文中块替换为 `**LABEL**：已移至 [PATH](PATH)（YYYY-MM-DD）` 一行（标签保留，可寻址）。
- 只作用于开放项；判据块拒绝；不带 `--archive-to` 的 `--move-evidence`（同文件附录）不变。

## 4. `body FILE ID --drop-block LABEL [--dry-run] [--if-unchanged S]`（#196）

- 删除开放项正文里一个唯一可见的非判据标签块（§1 区间），同一文件，普通写入协议（单文件原子写，`--if-unchanged` 可选）。回执 `dropped **LABEL** (N lines, B bytes) from #ID`；`--json` 带 `blocks.removed`。
- 判据块、`关闭时判据` 拒绝；重复标签拒绝并列行号（先改名）。

## 5. `priority` / `status` 多 id 一次写（#198）

- `issuemd priority FILE ID [ID…] VALUE`、`issuemd status FILE ID [ID…] STATUS`：最后一个位置参数是值，其余是 id；**一次候选、一次提交、一个 snapshot**。任一 id 不存在/非单号行/越过开闭边界（status）→ 整批 exit 1/2、字节不变，stderr 逐条点名。已是目标值的 id 跳过并在回执说明；全部已是目标值 → `(no changes)`。
- 逗号写法（`263,262`）文案改为：`'263,262' is not one issue; pass ids as separate arguments (issuemd priority FILE 263 262 P1), or split the row first if one row holds both`。
- `rename` 收到多个 id 时：`rename changes one issue per write; titles differ per issue` exit 2。
- `--json` 信封：`id` 省略，新增 `ids: [...]`。

## 6. 文档（#161、#177、#184）

- SKILL：写路径成本随文件大小线性增长（实测 824 KiB 上单条 `body` ≈ 0.4–0.5 s）；多条正文用 `--from-manifest`（同台账 10 条 0.74 s vs 串行 5.5 s）。
- SKILL：三个记笔记动词的差别写成一张表——`body --append`（复测证据，无标签时注入 `**复测记录**：`）、`narrow --note`（收窄判据时的复核，注入 `**复核记录**：日期`，逐行拒绝标题/注释与第 2 行起的内层标签）、`close --note`（关闭复核帧，内容进计数围栏原样保存，允许任何文本）。行为不改，只写清。

## 7. 验收

1. `section F 复核记录 --move-to review.md --dry-run` 打印行数/字节/净减；`--if-plan` 后 `review.md` 等于节原文（逐字），F 中该节只剩 H2 + 指针，`check` 0 error，文件字节下降。
2. 含 `### Issue 12:` 的节、核心节、含归档/备注帧/受控注释的节 → 拒绝，字节不变，目标未创建。
3. 目标已存在（不同内容）→ exit 2 不覆盖；目标与计划相同而源未改 → 重试完成；完成后再跑 → `(no changes)`。
4. `section F X --drop --dry-run` / `--if-plan` 删除整节；被 guide 引用时回执点名。
5. `body F 2 --move-evidence 根因 --archive-to ev.md` 后文件字节下降、`ev.md` 含块原文、正文留标签指针、`check` 0 error；判据块拒绝。
6. `body F 2 --drop-block 根因` 删块；判据块拒绝；`--json` 带 `blocks.removed`。
7. `priority F 2 3 P1` 一次写、一个新 snapshot；含不存在 id 时整批不写、exit 1 点名；`status` 同理且拒绝跨开闭；`rename F 2 3 x` 给出「one issue per write」。
8. 全量测试绿；三份真实台账只读 SHA 不变。
