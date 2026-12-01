# 第三十七轮 C：台账精简——把历史搬进归档文件

日期：2026-12-02
状态：设计第二版（第一版经独立审阅：4 blocker + 7 should-fix + 6 question，全部折入，见 §14）
依据：
- dogfood #158（精简没有机械出口）、#159（整节搬出）、#214 判据 4（附录 H3 外移）；
- 测试者第五十五、五十九、六十三轮在 cafe/orca 台账上的手工精简记录；
- owner 第三十七轮会话裁定（§1）。

上位设计：`2026-12-01-round36-archive-file-design.md`（§17 优先）。本设计在它的帧库、写入协议、故障矩阵上扩展，不重新定义它们。
**基线**：第三十七轮分支 X（`fix/round37-read-hints`：show/list 读归档帧）与 Y（`fix/round37-criteria-labels`：`--occurrence`、manifest 修正等）合入 main 之后。
相关 ADR：ADR-0006（归档文件是台账的附属件）。

## 0. 一句话

工具可以把台账里三类历史内容搬进同目录的 `<stem>.archive.md`，原位留一个指针块：

- 开放项正文里被取代的旧轮次；
- 整节（H2，或 `## 附录` 下的 H3）；
- 已关闭项过长的判据单元格。

搬走的内容仍可被 `show`、`read`、`find` 读到，也能原样搬回。`issuemd compact` 把三者组合成一次预览、一次提交。

## 1. 已定的事（owner 第三十七轮会话）

- **目标文件**：只用 `<stem>.archive.md`，不支持自选路径。测试者既有的 `evidence-*.md` 不迁移、不识别。
- **开放项选块**：以「只留最新 N 轮」为主，按标签点名为兜底。能不能搬要看内容：预览必须给出足够的内容让人或 agent 判断，并能用 `--keep` 排除个别块。
- **已关闭项判据**：允许外移。原单元格逐字进归档，单元格换成短文本。短文本由用户给，或用 `--summary auto`（主会话代定，见 §13）。
- **实现方式**：
  - 一个通用外移原语，挂在 `body` / `section` / `close` 三个入口；
  - 再加一层 `compact`，把三者组合成一次提交。

## 2. 非目标与反目标

- **非目标**：
  - 不做通用多文件能力；
  - 不删除归档文件里的帧；
  - 不做自动定时精简；
  - 不改判据语义——外移前后 `criteriaItems` 与 `reopen` 的结果必须相同。
- **反目标**：
  - 内容丢了，`check` 却静默变绿；
  - 搬走的内容读不回来；
  - 一次精简把台账留在半完成状态且无法续做。

## 3. 帧种类（扩展第三十六轮 §2）

帧格式、围栏、sha、去重、编码规则全部沿用。帧头注释**不加任何新字段**：第三十六轮的 `FRAME_MARKER` 以 `date=… -->$` 锚定行尾，加字段会被旧客户端判成 W277。它对 `kind` 的取值本来就宽容（`[a-z][a-z0-9-]*`），所以新增 kind 不影响旧客户端解析。人读的信息只放在帧标题行。

| kind | key | 载荷 | 帧标题（人读） |
|---|---|---|---|
| `body`（已有） | issue id | 关闭时的正文 | `### #191 关闭正文（issuemd 外置，勿手改）` |
| `evidence` | issue id | 一个**连续区间**的原始行，逐字（§5.6） | `### #120 外移的旧轮次：<首个轮次头标签>（N 块；issuemd 外置，勿手改）` |
| `section` | `s-` + `sha256(标题行 + "\n" + 载荷)` 前 12 位 | 节的内容行（不含标题行），逐字 | `### 外移的小节「复核记录」（issuemd 外置，勿手改）` |
| `criteria` | issue id | 第 1 行：该行判据单元格的原始字节（转义后的形态）；若有 criteria-items 记录帧，空一行后附上该帧的全部原始行 | `### #191 外移的判据（issuemd 外置，勿手改）` |

- 同一 `(kind, key)` 可以有多帧（例如分两轮搬走），按追加顺序即时间顺序排列。
- 标题行里的标签文本、节标题按第三十六轮 §2 的规则转义：含 `-->` 或换行时 exit 2，并点名该行。
- section 的 key 取「首次外移的标题 + 载荷」，因此同名节、重复的 H3 不会撞 key。节与帧的对应关系**以台账里标记所在的位置为准**，不靠 key（§4.2）。

## 4. 台账里的指针

指针是两行：一行可见的说明（给人看），一行机器标记（给工具看）。标记写法统一为：

```
<!-- issuemd:archived kind=<kind> key=<key> sha256=<前16位> -->
```

### 4.0 解析（第一版 B1）

- `ARCHIVED_POINTER` 扩成 `kind=(body|evidence|section|criteria)`；key 接受 issue id 或 `s-[0-9a-f]{12}`。
- `ArchivedPointer` 增加 `kind` 字段。按位置分两类扫描：
  - **附录指针块**（`## 附录` 开头那一组连续标记）：只放 `body`、`criteria`，按 `(kind, compareIds)` 排序。`rewritePointers` 只整理这两种 kind。
  - **就地标记**：`evidence` 出现在开放项正文里，`section` 出现在其节的标题之后。两者都不属于附录指针块，`rewritePointers` 不得收拢、移动它们。
- **各消费者的规则**：凡按 id 查指针的地方都改为按 `(kind, id)` 查。

| 消费者 | 新规则 |
|---|---|
| reopen（`cli.ts:3368` 一带） | 只看 `kind=body`；同 id 的 criteria 指针按 §6.3 处理 |
| close 续做（`cli.ts:2730`） | 只看 `kind=body` |
| prune（`cli.ts:5367`） | 只看 `kind=body` |
| `commitWithArchive` 的 `relied`（`cli.ts:1674`） | 统计**全部** kind（§9） |
| W278（`ledger-check.ts:640-660`） | 多指针、「kept-body 与指针并存」都按 `(kind, id)` 判断。kept-body 只与 `kind=body` 冲突 |

- 标记行在所有读视图里与其他工具注释同等对待：不算标签，不进判据，W202 豁免。

### 4.1 evidence：每个连续区间一个指针块（第一版 B3）

```
**外移记录**：2 块旧轮次已外移到归档文件（逐字保留；`issuemd show FILE 120 --archived` 可读）
<!-- issuemd:archived kind=evidence key=120 sha256=<前16位> -->
```

- **一个连续区间对应一个帧、一个指针块。** 搬走的块之间夹着保留的块时，分成多个区间、多个帧、多个指针块，各自留在原位。恢复时各回各位，不会重排。
- **区间边界（字节守恒）**：区间 = `[首块标签行, 末块最后一个非空行]`，不含区间后面的空行。指针块的两行恰好替换掉这个区间，区间前后的空行原样留在台账里。所以「把指针块两行换回载荷」与原台账逐字节相同，不经过 `splice` 的空行规范化。
- **标签**：
  - 第 1 个指针块用 `**外移记录**`，第 k 个（k ≥ 2）用 `**外移记录 k**`，不触发 W275。
  - 指针块按**标记**识别，不按标签文字。测试者自己写的 `**更早的复测**`、`**历史轮次复核（外置）**` 等是普通标签，属于 §5.1 的停止标签，永不搬走。
- **措辞**：可见行写「归档文件」，不写文件名，避免台账改名后过时。可见行可以由工具重写，恢复只看标记。
- **不作为候选**：指针块不是轮次块，不计入 N，也永不被搬走。

### 4.2 section（H2 或附录 H3）

保留标题行，把内容换成指针块：

```
## 复核记录

**外移记录**：本节 162 行（165,021 字节）已外移到归档文件（逐字保留；`issuemd read FILE "复核记录" --archived` 可读）
<!-- issuemd:archived kind=section key=s-1a2b3c4d5e6f sha256=<前16位> -->
```

- **为什么保留标题**：guide 与正文对节名的引用仍然有效，不会触发 W203；`read` 仍能按名字定位；恢复位置不变。代价是每节约 200 字节。
- **再次外移**（第一版 S6）：日志类节会在指针块下方继续增长。再次执行外移时，只搬走「该节内不属于指针块的内容」，形成新的区间。新的指针块（`**外移记录 k**`）写在已有指针块之后。`read --archived` 按标记顺序把各帧拼起来。只剩指针块的节返回 `(no changes)`。
- **受控行规则**：`managedProblem`（`drop.ts:63`）原先拒绝一切 `<!-- issuemd:` 行，现在放行**本节自己的 section 标记**。其他受控行照旧拒绝。

### 4.3 criteria（关闭表单元格）

```
| 191 | 已修 | P2 | 标题 | 3 条判据（全文已外移） |
```

- 单元格 = 短文本 + 固定后缀 `（全文已外移）`。`--summary auto` 的短文本是「N 条判据」。
- 标记放在附录指针块里：`<!-- issuemd:archived kind=criteria key=191 sha256=… -->`。
- 该 id 的 criteria-items 记录帧（`### 关闭判据记录 #191…`）随单元格一起进入载荷，并从附录删除。
- 合并 id 的关闭行（`| 3, 5 | …`）exit 2，提示先 `split`。

## 5. 入口一：`body … --to-archive`

```
issuemd body F ID --to-archive (--keep-latest N | --block LABEL …) [--keep LABEL …] [--occurrence N] (--dry-run | --if-unchanged S) [--json]
issuemd body F --all-open --to-archive --keep-latest N [--keep LABEL …] (--dry-run | --if-unchanged S) [--json]
issuemd body F ID --from-archive (--dry-run | --if-unchanged S) [--json]
```

### 5.1 轮次头与停止标签（第一版 B4）

**轮次头**：标签（去掉 `**` 和末尾的 `：`）**同时**满足以下两条：

- (a) 含可解析的**序号**：`第\s*([0-9]+|[一二三四五六七八九十百]+)\s*轮`，或日期 `\d{4}-\d{2}-\d{2}`；
- (b) 含**复核词**：`复核|复测|复跑|补记|实测|现场验收|踩中`。

且不命中下面任何一条**停止标签**规则。

**停止标签**（永不作为轮次头，永不被搬走，并且会结束前一个轮次块）：

1. 骨架：`现象`、`根因*`、`期望`、`影响`、`诚实边界`，以及它们带括注的形态。
2. 判据族：标签里含 `判据|判定|验收|完成标准|必须满足|未达成|未达标|未满足|仍未`。
3. 结论/决策族：以 `结论|建议|修法|优先级|档位|范围` 开头，或含 `裁定|口径`。
4. 指针族：工具的指针块（按标记识别）；标签含 `外置|外移|历史|历轮|更早`。
5. 句子标签：属于第三十七轮 `sentenceLabels` 的键，**只有**同时满足 (a)(b) 时才可能是轮次头。

**续接**：以 `本轮|补充|同轮` 开头的标签不是轮次头，跟随前一个轮次块。

**轮次块** = 轮次头 + 其后行，直到下一个「轮次头或停止标签」为止。中间的其他标签（`注`、`本轮实测`、`复现`、`量化（第X轮取证）`、`diff 角度`……）随所属轮次一起移动，并在预演中**单独列为「随行标签」**。正文里第一个轮次头之前的内容不属于任何轮次块。

**排序**（第一版 B4）：按序号排序，不按文档顺序。序号 = (日期, 轮次数字)，缺的分量记为空，空排在最前；两者都有时先比日期。序号完全相同的块之间按文档顺序。轮次头的序号无法比较（例如一个只有日期、一个只有轮次数且日期缺失）时，该 id 在预演中标为 `unordered`，`--keep-latest` 对它 exit 3，`--all-open` 跳过并点名。出口：用 `--block` 点名。

规则只在一处实现（`src/compaction.ts` 的 `classifyLabel()`）。夹具取三份真实台账的标签统计；审阅时找到的反例全部写成回归用例：

- `第五十八轮 owner 裁定` → 停止；
- `历史轮次复核（外置）` → 停止；
- `本轮实测（…）` → 续接；
- `判据 3 未达标` → 停止；
- `复核结果总表` → 不是轮次头（缺序号）；
- cafe #200、dogfood #159、orca #546/#590 的乱序 → 按序号排。

### 5.2 `--keep-latest N`

- 候选 = 该 id 的全部轮次块，按 §5.1 的序号排序，保留最新 N 个，其余搬走。N ≥ 1；N=0 exit 2，提示要全部搬走请用 `--block`。
- **`--keep LABEL`**（可重复）：只能指向轮次头，被指的块不搬走，也不计入 N。
  - 单 id 模式：LABEL 不存在或不是轮次头 → exit 2，并列出该 id 的轮次头。
  - `--all-open` 模式：某个 id 里没有该轮次头 → 跳过，在预演中注明。
- **块内含受控内容时，该块不搬走、在预演中注明原因**（`--all-open` 下不让整批失败）。受控内容包括：
  - `--move-evidence` 生成的链接（`#issuemd-evidence-`，见 `move-evidence.ts:113`）；
  - 其他 `<!-- issuemd:` 行；
  - 未闭合的围栏或注释。

  单 id 的 `--block` 模式遇到同样情况 exit 3。
- 候选数 ≤ N：该 id `(no changes)`。

### 5.3 `--block LABEL`（兜底）

- 可重复；遇到重复标签时用 `--occurrence`（第三十七轮 Y），但它只作用于唯一一个 `--block`。
- **范围**：标签是轮次头时，取轮次块的范围；否则取 `labelBlock` 的范围（遇到标题即停，与 `--move-evidence` 一致）。
- 停止标签（骨架、判据族、指针族）exit 2，点名该标签。
- 与 `--keep-latest` 互斥。

### 5.4 `--all-open`

- 对每个开放 id 跑一遍 `--keep-latest N [--keep …]`。
- 只有 exit 2/3 类的**输入或结构错误**才让整批不写，例如某个 id 解析失败、守恒校验失败。逐个块的跳过不算错误，只在预演中列出。
- 一次写入：一个 snapshot，一次归档追加（每个区间一帧）。

### 5.5 预演（给判断内容用）

stderr 示例：

```
#120 move L812-L861 (50 lines, 4,213 bytes) **第五十五轮复核（2026-11-30，HEAD `5c549e9`）** [round 55, 2026-11-30]
     | 判据 1/2 已达标，判据 3 仍红：`section --move-to` 不存在……
     | … 48 more lines; riding labels: **注**, **复现（2026-11-30）**
#120 keep L870-L902 **第五十九轮复核（2026-12-01…）** [latest 1]
#120 keep L760-L790 **根因 A 已验证…** [stop label]
#120 skip L700-L720 **第五十一轮复核…** [contains a --move-evidence link]
#120 total: move 3 blocks in 2 runs, 9,870 bytes; keep 2; skip 1
```

- 每个搬走的块：首行非空正文（截断到 120 字符）、剩余行数、随行标签。
- `--json`：`items:[{id, runs:[{from, to, lines, bytes, blocks:[{label, order, riding:[…]}]}], kept:[{label, reason}], skipped:[{label, reason}], freedIds}]`，每个块附全文 `lines[]`。
- **归档部分不打印载荷 diff**，只打印每帧的帧头与字节数。几百 KB 的输出没有审阅价值，载荷已经出现在台账 diff 的删除行里。

### 5.6 写入前的保证（锁内对最终候选重算；任一不成立则 exit 3、不写）

1. **守恒**：把每个指针块换回对应帧的载荷后，与原台账逐字节相同。
2. **其他内容不变**：该 id 的 `criteria` 与 `criteriaItems` 读视图不变；其他所有 id 的正文和表格行逐字节不变。
3. **编号保留**（第一版 S3，裁定 C3 修订）：搬走的散文里引用了 `#N`，而 N 不再被任何保留来源占用时，把台账的 high-water 标记抬到 `max(现值, max 释放号)`，并给 note。这样 `new` 永远不会重新分配这些号。没有 high-water 标记时在前言新建一个（复用 `new` 已有的写法）。`--json.freedIds` 列出这些号。
4. **check 不变差**：error 数不增加；W278 不增加。

### 5.7 `--from-archive`（搬回）

- 把该 id 正文里的每个 evidence 指针块原位换回帧载荷。帧仍留在归档文件里。
- 帧缺失或 sha 不唯一 → exit 3，提示看 `check` 的 W278；本次不做部分恢复。
- 已关闭的 id → exit 2。关闭项的正文在 body 帧里，reopen 会把其中的 evidence 指针块一并带回，之后再执行 `--from-archive`。

## 6. 入口二、三

### 6.1 `section F "TITLE" --to-archive [--occurrence N] (--dry-run | --if-unchanged S)`

- 定位与拒绝规则沿用 `section --drop`（第三十五轮 B §2；重复标题用 `--occurrence N`，与标签一致），但放行本节自己的 section 标记（§4.2）。
- 编号保留与 §5.6.3 相同（抬 high-water）。
- 预演打印行号范围、行数、字节、节内 issue 引用与 guide 引用。
- `read F "TITLE" --archived`：按标记顺序打印本节各帧载荷。不带 `--archived` 照旧打印台账里的内容。
- `section F "TITLE" --from-archive`：按位置恢复，删除指针块。

### 6.2 `close F ID --criteria-to-archive [--summary TEXT | --summary auto] (--dry-run | --if-unchanged S)`（单条）

### 6.3 `close F --criteria-manifest m.json (--dry-run | --if-plan TOKEN)`（批量）

**适用范围与输入**

- 只作用于**已关闭**、单 id 的行。开放 id → exit 2；合并行 → exit 2，提示先 `split`。不改状态。
- manifest 格式：`[{ "id": "191", "summary": "TEXT" | null }]`，`null` 表示 auto。
  - 读取复用 `body-manifest.ts` 的安全读取。
  - token 由 `manifestPlanToken(台账快照, manifest 字节摘要, 选项)` 生成，与 `body --from-manifest` 一致。
  - 锁内重读台账与 manifest 并重算 token，不一致 exit 4。
- `--summary TEXT` 的约束：
  - 必须单行；
  - `|` 按标题约定转义；
  - 比原单元格还长时给 warning。

**单一来源**（第一版 S4）

新增 `closedCriteriaSource(ledger, archive, id)`，返回 `{cell, record?, archived?: {file, sha256}, unavailable?: reason}`。下列各处一律改为调用它，不再各自读单元格：

- `show --json` 的 `criteria`/`criteriaItems`；
- `list --with-body`（`ledger-read.ts:452`、`:827`）；
- `cli.ts:3519`；
- `reopen` 的 `**关闭时判据**`；
- `sync --criteria-items`；
- `unrecordedSplitableCells`。

**各视图的行为**

| 视图 | 行为 |
|---|---|
| `show --json` | `criteria` = 当前短单元格；新增 `criteriaArchived: {file, sha256}`；`criteriaItems` 由帧载荷计算，有记录用记录，没有则对原单元格用现有启发式，与外移前逐项相同 |
| `show F ID --archived` | 打印原判据 |
| `list --closed` | 显示短单元格 |
| `reopen` | `**关闭时判据**` 用帧载荷里的原判据；删除 criteria 标记，帧保留 |
| `sync --criteria-items` | 跳过已外移的单元格，不为短文本写记录 |
| `unrecordedSplitableCells` / W274 | 不计已外移的单元格 |

**归档文件缺失或帧缺失**

`criteriaItems: []`，附 `criteriaUnavailable: reason` 和 stderr warning；**不得**对短文本做切分。W278 照常报。

**其他情形**

- 已外移的 id 再次外移 → `(no changes)`。
- 用 `close --criteria` 改写已外移的单元格 → 删除 criteria 标记，并给 note `#191 criteria were archived; the new cell replaces the short summary, the archived frame stays`。

## 7. 读回与 check

- **`show F ID --archived`**：不带 `--label` 时是新用法，现有的 `--label … --archived` 保持不变。
  - 开放项：正文中每个 evidence 指针块原位展开为帧载荷，stderr 标注每段来自哪一帧。
  - 关闭项：body 帧（第三十七轮 X 已实现）加原判据。
- **`show --json`（开放项）**：新增 `archivedEvidence: [{file, sha256, lines, bytes, line}]`，`line` 是指针块在台账中的行号。不内联全文。
- **`find`**：默认检索全部帧，`kind` 取帧的 kind。
  - section 帧的命中给 `id: null` 与 `section: "<标题>"`，标题取自帧标题行。
  - evidence 与 criteria 帧给 `id`。
- **`check`**：
  - **W278 扩展**：标记指向的帧缺失或 sha 不唯一；标记位置非法；criteria 标记挂在开放 id 上；evidence 标记出现在开放项正文之外（kept-body 归档的载荷除外，因为 `archivedPointers` 本来就不扫那里，见第一版 S5）。
  - **W279（新增，advisory）孤儿帧**：evidence、section、criteria 帧既没有台账标记指向，也不在任何 body 帧或 kept-body 载荷里被引用。`body` 帧不报，沿用第三十六轮 §14.4 的口径。
  - **`size`**：新增 `archivedOut: {evidence, section, criteria}`。

## 8. 其他动词与标记（第一版 S2）

- `body --body-file` / `--from-manifest`：替换后的正文里少了原有的 evidence 指针块 → exit 2（与 `allowRemove` 同类的守卫），出口是先执行 `--from-archive`，或在 manifest 条目中写 `allowRemove: ["(archived)"]`。单条 `--body-file` 用 `--allow-archived-drop`。
- `--move-evidence`、`--drop-block`：目标是指针块 → exit 2，点名「这是外移指针，用 `--from-archive`」。
- `close --drop-body`：正文含 evidence 指针块时照常删除，但 stderr 给 warning，列出这些帧现在成了孤儿（W279 会继续报）。用户显式要求删除，所以不拒绝。
- `section --drop`：节内含 section 标记 → exit 3（现有规则），提示先 `--from-archive`。

## 9. 写入协议

全部沿用第三十六轮 §4、§17。新增要求：

- **`relied`**（第一版 S1）：统计台账里全部 kind 的标记，包括就地的 evidence/section 标记，以及附录里 kept-body 载荷之外的标记。有标记但归档文件缺失时 exit 3，不新建文件。
- **多帧追加**：一次提交可能追加多帧，回读校验逐帧进行。
- **校验钩子**：`commitWithArchive` 增加 `beforePublish(lockedLedger, lockedArchive)`，在锁内重算守恒（§5.6）与 manifest token（§6.3）。
- **故障矩阵新增**：多帧追加在 `archive-renamed` 与 `ledger-renamed` 之间被杀，重跑后字节与一次成功运行相同且无重复帧；`compact` 同理。

## 10. `issuemd compact`

```
issuemd compact F [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …] [--criteria-manifest m.json]
                  (--dry-run | --if-plan TOKEN) [--json]
```

- 在同一份内存台账上按固定顺序依次应用 criteria → section → bodies 的「算候选」函数。任一入口出现 exit 2/3 类错误 → 整体拒绝，逐项点名。
- 一次 `commitWithArchive` 提交全部改动。
- **token**：`compactPlanToken(台账快照, 规范化选项, manifest 摘要)`；锁内重算，不一致 exit 4。
- **预演**：三部分合并清单 + 台账 diff + 帧头摘要（不含载荷 diff）。
- **`--json`**：合并三个入口的 items。
- 放在计划的最后一个阶段；时间不够可以整体推迟，不影响 §5–§9。

## 11. 退出码

沿用第三十六轮 §11，新增如下：

- **2**：`--keep-latest 0`；`--block` 指向停止标签；外移开放 id 的判据；对已关闭 id 执行 evidence 的 `--to-archive`/`--from-archive`；合并行；替换正文时丢了指针块。
- **3**：`--block` 选中的块含受控内容；守恒校验失败；帧缺失；单 id 的 `--keep-latest` 遇到序号无法比较。
- **4**：锁或字节变化；token 不符。

## 12. 测试

- **单元**：
  - `classifyLabel()`：三份台账标签统计中的全部形态，以及 §5.1 列出的审阅反例；
  - 四种标记的解析与位置合法性；
  - 多区间 evidence 外移与恢复往返，逐字节相同；
  - `closedCriteriaSource` 在各视图下结果一致。
- **CLI**：
  - 每个入口的预演、应用、搬回往返；
  - `--all-open` 中跳过与整批拒绝的边界；
  - `--keep` 与 `--occurrence`；
  - 判据外移前后 `criteriaItems` 相等，reopen 用原文；
  - section 外移后 guide 引用不报 W203；
  - section 二次外移；
  - 其他动词丢指针块被拒（§8）；
  - 编号保留会抬高 high-water；
  - 归档文件缺失时 `relied` 拒绝。
- **故障注入**：§9 新增的两个场景。
- **真实台账**（只读副本）：
  - cafe、dogfood、orca 各跑 `compact --bodies keep-latest=1 --dry-run`；人工抽查 10 个块的分类，记录误判。
  - 真跑之后要求：`check` 0 error、W278 为 0、全部 id 的 `criteriaItems` 前后相同。
  - 全部 `--from-archive` 之后，台账与原台账**逐字节相同**；high-water 行例外，应逐处说明。
  - 记录净减少量。

## 13. 主会话代 owner 做的裁定（待复核）

- **C1**：section 外移保留标题行。
- **C2**：所有外移写入必须用 `--dry-run`，或用 `--if-unchanged`/`--if-plan` 门禁。
- **C3（修订）**：释放的编号不拒绝，而是抬高 high-water 来保留。理由是外移内容仍在、可读、可搬回，拒绝会让批量精简几乎总是失败。代价是 high-water 可能上升，`new` 跳过这些号。
- **C4**：`--summary auto` = 「N 条判据」，加固定后缀「（全文已外移）」。
- **C5**：轮次头与停止标签的词族按 §5.1，v1 不可配置。
- **C6（修订）**：`--keep-latest` 按序号（日期、轮次数）排序；无法比较时用 `--block`。
- **C7**：可见指针的标签用 `外移记录`（k ≥ 2 时加序号），不写文件名。
- **C8**：`close --drop-body` 遇到 evidence 指针块只警告，不拒绝。

## 14. 审阅修订（第一版 → 第二版）

| 第一版问题 | 处理 |
|---|---|
| **B1** 指针代码不区分 kind | `ArchivedPointer.kind`；附录指针块只放 body/criteria；各消费者按 `(kind, id)` 查（§4.0） |
| **B2** 新帧头字段会被旧客户端判坏 | 帧头不加字段，人读信息只放标题行（§3） |
| **B3** 不连续搬运无法恢复、不守恒 | 每个连续区间一帧一指针块；区间不含尾随空行，换回即逐字节相同（§4.1） |
| **B4** 轮次规则在真实台账上误分 | 轮次头需同时有序号和复核词；新增停止标签、续接规则；按序号排序；预演列出随行标签（§5.1） |
| **S1** 缺失归档的守卫可被绕过 | `relied` 统计全部 kind（§9） |
| **S2** 其他动词可无痕删掉标记 | §8 |
| **S3** 释放编号只给 note | 抬 high-water（§5.6.3，C3 修订） |
| **S4** 判据读路径未全覆盖 | `closedCriteriaSource` 单一来源；缺帧时不切分短文本（§6.3） |
| **S5** kept-body 冲突 | evidence 标记在 kept-body 载荷中合法；kept-body 只与 body 指针冲突（§4.0、§7） |
| **S6** section 不能二次外移、key 冲突 | 二次外移只搬非指针内容；key 含载荷；以标记位置对应节（§3、§4.2） |
| **S7** 生成的证据链接会被搬走 | 含受控内容的块跳过或 exit 3（§5.2） |
| **Q1** 基线 | X、Y 合入后的 main |
| **Q2** 单条判据外移的门禁 | `--if-unchanged`；批量用 `--if-plan`，token 定义见 §6.3 |
| **Q3** 指针按标记还是按标签识别 | 按标记；工具标签改为 `外移记录`；测试者的 `更早的复测` 是停止标签 |
| **Q4** section 帧在 find 里的 id | `id:null` 加 `section` |
| **Q5** `--block` 与 `--keep` 的范围 | §5.2、§5.3 |
| **Q6** compact 的 manifest 重读、归档 diff | `beforePublish` 钩子；归档只打印帧头 |
| **NIT** auto 文本重复；可见行含文件名；`--all-open --keep` 语义 | 分别见 C4、C7、§5.2 |

## 15. 二审修订（第二版 → 实现版，本节优先于前文）

1. **W278 的多指针规则（二审 B1）**：body、criteria 两种 kind 每个 id 只许一个指针；evidence、section 两种 kind 每个 key 可以有多个指针块，只有同一个 `(kind, key, sha16)` 出现两次才报 W278。§5.6.4 的「W278 不增加」按此口径计算。
2. **编号保留（二审 B2，C3 再修订）**：不改 high-water。新规则：`allocation()` 与 `reservedProseReferences` 把归档文件里 evidence、section、criteria 帧载荷中的散文引用也计为保留号（读取失败时按「保留来源不完整」处理，与现有 W271 的保守口径一致）。归档文件读取失败时，`new` 给出警告但不阻止分配。这样一来，§5.6.1 的逐字节守恒严格成立，没有例外行。`freedIds` 字段与相关 note 取消。
3. **轮次头分类（二审 S1，取代 §5.1 的判定部分）**：
   - 记 `head` = 标签中第一个 `：`/`:` 之前的部分，`outer` = head 去掉全部括注后的文本。
   - **停止标签**的第 2、3 族（判据族、结论/决策族）只在 `outer` 上匹配，并新增停止词 `现状|答案`。骨架族、指针族的规则不变。
   - **轮次头**满足以下任一条件，且不是停止标签：
     - (i) `outer` 以序号（`第…轮` 或日期）开头；
     - (ii) head 中任意位置有序号，且 `outer` 中有复核词。
   - 不满足以上条件、但 head 括注里含序号的标签（例如 `量化（第X轮取证）`、`已修的一半（…复核仍在）`）不是轮次头，随前一块移动。
   - 续接规则（`本轮|补充|同轮` 开头）不变。
   - 二审列出的真实台账样例全部写成回归用例：orca #498/#508/#518/#527/#543/#576，cafe #127/#176/#200/#266，dogfood #104/#115/#123/#124/#127/#134/#159/#213。
4. **排序（二审 S2，取代 §5.1 的排序部分）**：两个轮次块**可比**，当且仅当两者都有日期（先比日期，再比轮次数），或两者都没有日期但都有轮次数。只要有不可比的一对，该 id 就是 `unordered`：单 id 时 exit 3，`--all-open` 时跳过并点名，出口是 `--block`。
5. **W279（二审 S3）**：以下帧不计为孤儿：
   - 载荷逐字出现在台账里的帧（已搬回）；
   - criteria 帧所属 id 当前是开放项，或单元格已被改写的帧。

   W279 改为**每台账一条汇总**（advisory，不使 `--strict` 失败），`check --json` 给出 `archive.orphanFrames: [{kind, key, sha16}]`。
6. **标记消失守卫（二审 S4，取代 §8 的逐动词清单）**：
   - 共享的候选闸门（`gateCandidate`/`validateCandidate` 一带）比较写前、写后台账中 evidence、section 标记的多重集 `(kind, key, sha16)`。只要有标记消失，就 exit 2。
   - 以下情形放行：
     - 本轮的外移、搬回动词；
     - 默认 close：标记随正文进入 body 帧载荷，闸门在载荷里核对它确实存在；
     - `--keep-body`：标记随正文进入附录载荷；
     - `close --drop-body`：放行，但给出 warning；
     - `body --body-file --allow-archived-drop`；
     - manifest 的 `allowRemove: ["(archived)"]`。
   - 合并的开放行（一个正文对应多个 id）执行 evidence 外移时 exit 2，提示先 `split`。
7. **section 的区间（二审 S5）**：
   - 区间从标题之后（或该节最后一个指针块之后）的第一个非空行开始，到下一个同级或更高级标题之前的最后一个非空行为止。H2 的区间包含其下的 H3/H4。
   - 多个指针块按位置各自换回，因为它们在节内本来就是按时间先后排列的。
   - 与 §4.1 一样，区间不含尾随空行。
8. **relied（二审 S6）**：`relied` 包含 kept-body 载荷里的标记；过滤条件改为 `(kind, key)` 而不是只看 key。
9. **块的终点（二审 Q1）**：轮次块和 `--block` 的范围遇到任何标题行（`#` 到 `######`）即结束，否则延续到正文结束。
10. **空行与换行（二审 Q2）**：只含空白字符的行算空行。指针块沿用台账既有的行模型与换行写法，与现有写路径同一套。守恒在字节层面校验。
