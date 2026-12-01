# 第三十六轮 A：外置归档文件——close 先备份后删除

日期：2026-12-01
状态：设计第二版（已按独立 subagent 审阅修订，见 §16；裁定由主会话在 owner 不在时按推荐给出，待 owner 复核）
依据：owner 第三十六轮裁定「方案 A」（Q3：用 `--keep-body` 作常规做法会让附录增长太快，close 应尽可能先备份再删除；Q5：跨文件外移）；dogfood #158（精简没有机械出口）、#219（工具生成的帧必须能检索）。
上位设计：`2026-11-30-ledger-compaction-design.md`「审阅后的实施门槛」；`2026-12-01-round35-compaction-batch-design.md` §0、§7（B1–B4、S2–S4、S9、S10、S13）。
相关 ADR：ADR-0003（关闭即删正文；第三十五轮修订为显式选择）、ADR-0006（命令面只做台账）。
依赖：批次 1 的 #222（锁内容、超时诊断、`issuemd unlock`）与 W276（写时判据丢失）先合入。

## 0. 一句话与 v1 范围

每本台账最多配一个同目录归档文件 `<stem>.archive.md`。issuemd 只往里面加帧，从不改写已有字节；每帧由「种类 + 键 + 载荷 sha256」确定，相同的帧不会写第二次。close 遇到正文有散文时，默认先把正文作为帧写进归档文件并落盘，再从台账删除正文，台账里只留一行不带日期的指针注释。

这个设计与第三十五轮初稿的根本区别在于：目标不是「每次写一个新文件 + 一份恢复凭证」，而是一个只追加、按内容寻址的帧库。如果上次只完成了一半（帧已写、台账未替换），下一次运行同一条命令会识别出「帧已在」，补齐它的持久化后直接续做。因此不需要恢复凭证、`--resume-plan`，也不需要带日期的 token。

**v1 只做**：

- 归档原语；
- close 默认备份 + 指针；
- reopen 从帧恢复；
- `check` 的 W277/W278；
- `find` 检索归档帧（`where:"archive-file"`）；
- `prune FILE ID --to-archive`（单个 id，沿用现有的 `--dry-run` / `--confirm --if-unchanged` 门禁）。

**推迟到后续轮次**：

- `section --move-to-archive`（含移出 `### 小节`）；
- `body --move-evidence --to-archive`；
- `show --body-only` 从归档文件读取正文；
- `check --no-archive-file`；
- `prune` 多 id。

`section --drop` 对 `## 附录` 下 `###` 小节的支持（#214 判据 1–3）在批次 1 单独交付。

## 1. 名称、发现与归属

- **由真实文件名推导**：先在台账所在目录 `readdir`，找到与台账 `lstat` 的 dev/ino 相同的目录项，以它的真实名字（而不是命令行里传入的写法）为准：`issue-x.md` → `issue-x.archive.md`（去掉末尾 `.md` 再加 `.archive.md`；没有 `.md` 后缀则直接加）。
  - 找不到对应目录项、或找到多个（硬链接），exit 3。
- **不做前言声明**：只用推导出的名字，台账里不写声明行。
- **名字冲突**：拿目录里每个项与推导名比较，先 NFC 规范化、再按大小写折叠。
  - 恰好有一项字节完全等于推导名：就是它。
  - 只在大小写或规范化形式上相等：歧义，exit 3，点名该项。
  - 推导名不得命中保留名（`.issuemd-*`、`.<x>.issuemd-lock`）。按构造不可能与台账同名，但仍断言一次。
- **归属头**：文件前两行固定为
  ```
  # issue-x.md 归档
  <!-- issuemd:archive-file:v1 ledger=issue-x.md -->
  ```
  `ledger=` 的值在标记里做转义（`-->` 和换行一律拒绝）。已存在的文件缺这个头、或 `ledger=` 指向别的台账，一律 exit 3（「不是本台账的归档文件，不接管」）。这样两本台账不可能共用一个归档文件，每本台账一把锁就够了（§4）。
- **台账自身是硬链接（nlink>1）**：会写归档文件的写入一律 exit 3。另一个名字可能是另一本「台账」，此时一把锁不再覆盖全部写者。
- **把归档文件当台账传给命令**：任何以 FILE 为台账的命令，只要读到的文件以归档归属头开头，就 exit 2：`'issue-x.archive.md' is the archive file of 'issue-x.md'; pass the ledger`。
- **`check -`（从 stdin 读台账）**：没有目录，不读归档文件，也不报 W277/W278。

## 2. 帧格式（只用 LF、无 BOM、合法 UTF-8）

```
### #191 关闭正文（issuemd 外置，勿手改）
<!-- issuemd:archive:v1 kind=body key=191 sha256=<64hex> lines=K date=2026-12-01 -->
~~~~
<K 行载荷，逐字>
~~~~
<!-- issuemd:archive:end -->
```

- v1 只有 `kind=body`（close 备份、kept-body 迁出），`key` 是 issue id。解析器遇到未知 `kind` 时整帧照常计数、保留，但不解释它；为后续的 `section` / `evidence` 预留。
- **载荷**的定义：reopen 时紧跟 `### Issue N: …` 行恢复回去的那些行，逐字。
  - close 备份时：载荷 = 正文块去掉标题行之后的全部行，与 v3 kept-body 的载荷同一口径。
  - 从 legacy 归档迁出时：载荷 = 现有 reopen 对 legacy 归档恢复的行（`loaded.lines.slice(archived.line_start, range.end)`，含原 H3 与出处说明）。
  - reopen 运行时才加的 `**关闭时判据**` 行是派生内容，不进载荷。
- **sha256** 取载荷 UTF-8 字节：行用 `\n` 连接、无尾换行、无 BOM。
- **date** 只给人看，不参与身份，不进指针，也不进 token（B1）。
- **围栏**：波浪线围栏，长度 = 载荷里最长的行首波浪线串 + 1，至少 3。`lines=K`、闭合围栏和 end 标记必须恰好出现在计数声明的位置，不向后搜索（复用 `readFrame` 的规则）。
- **排版**：帧与帧之间恰好一个空行，文件以 `\n` 结尾。
- **编码**：
  - 写入的字节只有 LF。
  - 读取时，若归档文件含 BOM、CRLF 或非法 UTF-8：报 W277，并拒绝一切会追加归档的写入（exit 3）。只读路径照常解析：先按 LF 切行；若某行含 `\r`，该帧判为畸形。
- **不写重复帧**：已存在 `(kind, key, 完整 sha256)` 相同的完整帧时不再追加。同一 key、sha 不同（例如关→开→改→关）则作为新帧按时间顺序追加。
- **git 合并后的重复帧**：两边各追加同一帧，合并后会出现字节完全相同的两帧。读取时按 `(kind, key, 完整 sha256)` 去重，计 1 帧并给 note，不报错。
  - 文档写明：归档文件按普通文本合并；**不要用 `merge=union`**，它按行交错合并，会把帧切坏。
  - 合并冲突时，按整帧保留两边。
- 帧标题里的「勿手改」与 SKILL 的说明一致：帧只由工具写，手改会让 sha 对不上，进而触发 W278（§9）。

## 3. 台账里的指针（每条 ≤ 80 字节，无日期）

```
<!-- issuemd:archived kind=body key=191 sha256=<前 16 位> -->
```

- **位置**：`## 附录` 开头（自动节说明行之后），所有指针连续排成一块，按 `compareIds` 排序，不与其他帧交错。没有 `## 附录` 时，按 `--keep-body` 现有的建节方式新建（`## 附录` + `APPENDIX_AUTO`）。
- **用途**：
  1. reopen 据此确定恢复哪一帧；
  2. `check` 据此发现「备份没了」；
  3. `--drop-body` 不写指针，所以不会误恢复旧帧。
- **旧客户端写过之后的状态**（版本错位）：第三十六轮之前的客户端不认识指针，可能留下「开放 id 上的指针」，或在台账合并后出现「同一 id 两条指针」。这些情况都由 `check` 报 W278（§9）。新客户端 close 某个 id 时，会把该 id 已有的陈旧指针替换为新指针；reopen 遇到同一 id 多条指针时 exit 3。

## 4. 写入顺序与锁（B3、B4、S3、S4、S10）

批次 1 已把 `lockedWrite` 拆成 `withLedgerLock(path, fn)`：加锁和释放分开，`fn` 在锁内执行。锁文件内容为 pid、主机名、开始时间和 token，配有 `unlock`。

外置写的步骤：

1. **锁外准备**：
   - 照现有流程读台账，构造台账候选和要写的帧，跑完 `commit` 的全部门禁（不新增 error、W273、criteria 记录、W276……）。
   - 读归档文件：先 `lstat`，再 `open(O_RDONLY|O_NOFOLLOW|O_NONBLOCK)`；`fstat` 必须与 `lstat` 的 dev/ino 一致，且是普通文件、`nlink === 1`、与台账同 dev。然后读出全部字节，解析出全部帧，判断要写的帧是否已存在，并检查尾部是否完整（§5）。
   - 文件不存在时，台账里若已有任何指针，exit 3：「台账引用了 N 帧，但归档文件不在；恢复它（例如从 git）后重试，不新建」（SHOULD-FIX 7）。
2. **加锁**。
3. **锁内重读**（B4）：
   - 重读台账字节，sha256 必须等于步骤 1 的台账字节 sha，否则 exit 4，什么都不写。比的是字节而不是 stat。
   - 重读归档文件字节（或确认它仍不存在），sha 必须等于步骤 1 的结果，否则 exit 4。
   - 字节相同，就证明锁外门禁对应的仍是当前内容，不需要重跑。
4. **写归档**：
   - **新建**（S3）：
     1. 在同目录用 `wx` 创建 `.issuemd-<uuid>.tmp`，写入「归属头 + 帧」；
     2. `fchmod` 为台账的权限位（S4）；
     3. `fsync(tmp)`；
     4. `linkSync(tmp, archive)`，不覆盖：EEXIST 时 exit 4；EPERM/ENOTSUP/EXDEV 时 exit 2「this filesystem cannot publish without overwrite (hard links unsupported); use --keep-body or --drop-body」，此时还什么都没发布；
     5. `unlink(tmp)`；
     6. `fsync(目录)`。
   - **追加**：整文件原子替换，用新增的 `writeBufferAtomically(path, buffer, expectedSha)`。新内容 = 旧字节逐字节 + `\n`（仅当旧尾部只有一个 `\n` 时补成恰好一个空行）+ 帧 + `\n`。步骤为：tmp → 继承旧文件权限 → fsync → rename 前再按字节 sha 比一次 → rename → `fsync(目录)`。
   - **复用**（帧已存在，BL-1）：不写入，但仍要对归档文件 `open` → `fstat` 检查身份（dev/ino 与锁外一致、普通文件）→ `fsync(文件)` → `fsync(目录)`。上一次崩溃时帧可能只在页缓存里，这一步保证替换台账之前它已经落盘。
   - **`nlink === 2` 的恢复**（BL-2）：上一次在 `link` 之后、`unlink(tmp)` 之前崩溃，会留下第二个名字。如果另一个名字恰好是同目录的 `.issuemd-*.tmp` 且 dev/ino 相同，就删掉这个 tmp、`fsync(目录)` 后继续。其他 `nlink>1` 情形 exit 3。
5. **回读验证**（B3）：用新的 fd 重读归档文件，确认：
   1. 旧字节是前缀（新建时为空）；
   2. 本次的帧存在且只有一份（复用时则是去重后存在）；
   3. 解析器能读出该帧，sha 匹配。

   任一不满足 exit 3，台账不动。
6. **替换台账**：`writeAtomically(ledger)`，然后 `fsync(台账目录)`（新增，批次 1 的锁重构顺带给所有单文件写补上）。
7. **释放锁**。

**目录 fsync 失败**：在 rename 或 link 已经成功之后，EINVAL/ENOTSUP/EISDIR 不改退出码。回执多一行 `note: written; durability not confirmed (directory fsync: <code>)`，`--json` 带 `durable:false`。这类失败与「平台不支持」（exit 2，此时什么都没写）区分开。

### 故障表（任何一步失败都不删除已有数据）

| 失败点 | 磁盘状态 | 退出 / 回执 | 怎么恢复 |
|---|---|---|---|
| 1–3 | 无改动 | 2 / 3 / 4 | 正常重跑 |
| 进程在持锁期间被杀 | 锁残留 | 之后的写超时 exit 4，并带锁诊断（pid / 主机 / 年龄 / 是否存活） | `issuemd unlock FILE --dry-run`，确认后 `--confirm`（同主机 + pid 已死 + 年龄 > 60 s + 删除前重读内容未变） |
| tmp 写入中 / fsync 后、link 前 | 残留 `.issuemd-*.tmp`，归档文件未变 | 被杀则无回执；异常则 exit 4 并点名 tmp | 重跑。tmp 不影响正确性，`check` 不报（W279 已取消），SKILL 说明可手动删除 |
| link 后、unlink(tmp) 前 | 归档文件与 tmp 是同一 inode，`nlink=2` | — | 重跑：按 §4 的 `nlink=2` 恢复规则删 tmp 后续做 |
| 归档 rename 或 link 完成后、台账替换前 | 帧已在归档，台账未变 | — | 重跑：帧已存在 → 复用路径 fsync 后替换台账 |
| 台账 rename 后、目录 fsync 前 | 两边都已写，持久性未确认 | — | 掉电后可能回到「前态 + 帧在」，重跑即续做；若已是后态，close 走 `(no changes)` 并核对帧（§6） |
| 台账替换时发现内容已变（非合作写者） | 帧在，台账未变 | exit 4：「备份帧已写入 X（无害，重试会复用）」 | 重新读取后重跑 |

- **B2（证明完成）**：「已完成」= 台账已是后态（该 id 已关闭且有指针）并且帧存在。close 对已关闭项本来就返回 `(no changes)`；这条路径现在还要核对指针指向的帧存在且 sha 唯一，不满足则 exit 3，并报与 W278 相同的原因（SHOULD-FIX 11）。
- **B1**：帧身份、指针和归档部分的 token 字段都不含日期，跨天重试结果相同。
- **S9**：续做就是重跑同一条命令，前提由「帧已存在」证明，不需要 `--resume-plan`。

## 5. 归档文件的完整性

解析器从头扫描：归属头 → 若干完整帧，帧之间只允许空行。

- **尾部不完整**：最后一帧缺 end 标记、计数对不上，或最后一个完整帧之后还有非空、非帧的行。
  - 只阻止会向归档文件追加的写（close 的默认备份、`prune --to-archive`），exit 3，点名行号并说明「从 Lx 起的尾部不是完整帧；手工删除或补齐后重试」。
  - 只写台账的操作（其他写命令、`close --keep-body`、`close --drop-body`、reopen 那些帧完好的 id）照常（SHOULD-FIX 8）。
  - `check` 报 W277。
  - 工具不自动截断：截断就是删除用户文件里的字节。
- **中间有畸形帧**：允许追加。新帧落在最后一个完整边界之后，旧字节逐字节不变；回执附 `note: existing W277 left unchanged (Lx)`，与 #202 同一口径。
- **符号链接、非普通文件、跨 dev、除 §4 恢复情形之外的 `nlink>1`**：exit 3，不读也不写。
- **归档文件只读**（EACCES/EPERM）：会追加归档的写入 exit 2，沿用 `writeFailure` 的措辞，并给出 `--keep-body` / `--drop-body` 两个出口。

## 6. close 的新默认（修订 ADR-0003 第三十五轮条款）

| 情形 | 行为 | 回执（stderr） |
|---|---|---|
| 正文只有骨架 + 被提升的判据 | 照旧直接删除，不备份 | 不变 |
| 有散文，没带 flag | 先备份到归档文件，再删除正文；台账写入（或替换）指针 | `#191 body backed up to issue-x.archive.md (12 lines, 845 bytes, sha256 1a2b3c4d); reopen restores it`；新建归档文件时再加 `note: created issue-x.archive.md — commit it together with the ledger` |
| `--keep-body` | 照旧归档到 `## 附录`（W250） | 不变 |
| `--drop-body` | 删除，不备份、不写指针 | 不变 |
| 有散文，但归档文件不可用（§4 / §5 的 exit 2/3 情形，或在 Windows 上） | **不会退回静默删除**：退出码同该情形，给出原因与 `--keep-body` / `--drop-body` 两个出口 | — |

- **释放的编号**：正文里的散文引用（`#N`）可能为 `new` 保留着编号；备份删除后这些编号不再保留。close 用 `freedIds(before, after)` 给一行 `note: no longer reserved after the body moved out: #N, …`，不拒绝，因为关闭本来就会删除正文。
- **`--json`**：新增 `archive: {file, kind, key, sha256, lines, bytes, appended, created, durable}`。`appended:false` 表示帧已存在、本次复用；`created:true` 表示本次新建了归档文件。
- **`--dry-run`**：stdout 先给台账 diff，再给归档文件 diff（只含尾部新增部分，头为 `+++ b/issue-x.archive.md`）。stderr 给帧摘要。
- **带 `--note` 的 close**：沿用现有 note plan token。注意 note 帧本身带日期，所以这个 token 绑定日期，跨天重试会 exit 4（现有行为，这里写明）；归档帧部分的 token 字段不含日期。
- **guide 受控块、TEMPLATE、`adopt`**：关闭行改回 `issuemd close FILE ID --criteria-from-body`。新默认已经安全，所以第三十五轮 Q4 带来的 adopt 输出差异随之消失，adopt 输出回到第三十四轮的字节。SKILL 与 guide 各加一句「归档文件与台账一起提交」。

## 7. reopen 的恢复顺序

1. 同一 id 同时有 `## 附录` 里的 kept-body 归档和指针（只可能来自手改或版本错位）：exit 3，点名两处。
2. 只有 kept-body 归档：照旧恢复（行为不变）。
3. 只有指针：从归档文件读取 sha 前缀匹配、去重后唯一的帧，恢复正文并删除指针行。归档文件里的帧保留（只追加）。
   - 帧缺失、sha 前缀不唯一、或文件不可读：exit 3 并点名原因，同时给出出口：「`reopen --skeleton` 显式用骨架重开」。v1 新增这个 flag，只在这种情况下有意义。
4. 两者都没有：照旧用骨架重建（第三十四轮的提示不变）。

**共享后处理**：把现有 `cli.ts:2910-2921` 与 `3020-3035` 抽成 `restoreArchivedBody(row, payload, …)`，由 kept-body 与归档帧两条路径共用，包括 `**关闭时判据**` 的追加规则和「恢复后的载荷与原载荷逐行相同」的校验。

reopen 只写台账，不碰归档文件，仍是单文件原子写。

**往返承诺（收窄后的表述）**：默认 close → reopen 后，正文块的行与 close 前逐行相同，块间空行按现有 `terminate` / `insertBlock` 规则规范化；不承诺整份文件逐字节相同。

## 8. `prune FILE ID --to-archive (--dry-run | --confirm --if-unchanged S)`

- 单个 id，门禁与现有 `prune` 相同。
- 把该 id 在 `## 附录` 里的 kept-body 归档（v2/v3，以及 prune 已能证明边界的 legacy）按 §2 的载荷定义迁成 `kind=body` 帧，台账里的归档块替换为一行指针。
- **释放的编号**：用 `freedIds(before, after)` 计算，非空时 exit 3 并点名编号，与 `section --drop` 的口径一致。
- **其他前提**：归档文件尾部必须完整；已有相同帧则复用（幂等）。
- **对只有指针、没有附录归档的 id 跑普通 `prune`**：exit 2，`#N's kept body is in issue-x.archive.md; frames there are never pruned (v1)`。不定义「删帧」。

## 9. check / find

- **check**：读取推导出的归档文件，只读，失败不影响退出码，只产出诊断。
  - **W277**：归档文件有问题——尾部不完整、畸形帧、BOM / CRLF / 非法 UTF-8、归属头缺失或不符。warning，`--strict` 失败。名字歧义（或台账是硬链接，名字无法推导）不报 W277：实现里由依赖它的指针报 W278（「归档文件不可读」），没有指针时不报。
  - **W278**：指针有问题——指向的帧不存在、sha 不唯一、归档文件缺失或不可读、指针挂在开放 id 或不存在的 id 上、同一 id 多条指针、指针所在的 id 同时有 kept-body 归档。warning，`--strict` 失败。这是「备份没了」的唯一信号。
  - W279 取消。
  - `check --json.size` 新增 `archiveFile: {name, bytes, frames}`；文件不存在时省略。
- **find**：默认也检索归档帧。命中带 `where:"archive-file"`、`id`、`kind`、`file`、`line`（归档文件里的行号）。`scope` 新增 `archiveFrames`、`archiveFileSkipped`；归档文件存在但读不了时 `complete:false`。附录里 evidence 帧和 close-note 帧的检索（#219）在批次 1 交付，这里只约定字段同形。

## 10. plan token

只有带 `--note` 的 close 有 token。归档部分不进 token，原因如下：

- close 的默认备份照旧只接受可选的 `--if-unchanged`（台账内容哈希）；
- `prune --to-archive` 用 `--confirm --if-unchanged`；
- 两者都在锁内重读台账与归档字节核对（§4 步骤 3）。

预演时打印的归档快照是 `archive: <name> sha256 <前 16 位>`，或 `absent`。这只是信息，不含 dev/ino。

## 11. 退出码

- **2**：输入无效——选项冲突、把归档文件当台账、平台或文件系统不支持外置写、归档文件只读。
- **3**：结构或保护失败——归档文件不属于本台账、尾部不完整、BOM/CRLF、符号链接或硬链接、台账 nlink>1、有指针但归档文件缺失、回读验证失败、帧缺失、释放了编号（prune）。
- **4**：并发或过期——锁内字节变化、锁超时（带诊断）、发布时 EEXIST。回执必须说明归档文件里是否已写入新帧。
- **1**：目标不存在。

## 12. 平台（S10）

- **Linux / macOS 支持**。目录 fsync 用 `openSync(dir, "r")` + `fsyncSync`。macOS 上 libuv 的 `fs.fsync` 已经使用 `F_FULLFSYNC`（审阅 NIT 更正），持久性等同于平台能提供的最强保证。
- **Windows**：外置写 exit 2（`archive file writes are not supported on this platform; use --keep-body or --drop-body`）。读路径（check / find / reopen）照常。
- **非合作写者**（编辑器、git checkout）：只靠锁内字节比对缩小窗口，不保证互斥，与现有单文件写的口径相同。
- **NFS / 共享盘**：`link` 与 rename 的原子性取决于服务器，不作保证。锁只在同主机上可靠（`unlock` 也只认同主机）。

## 13. 测试（S13）

- **单元**：
  - 帧序列化与解析往返：波浪线串、空载荷拒绝、计数不符、end 缺失、CRLF / BOM / 非法 UTF-8；
  - 去重；
  - 名字推导：readdir 按 ino 找真实名、大小写折叠与 NFC 歧义、保留名；
  - 归属头。
- **故障注入（BL-2）**：
  - 环境变量 `ISSUEMD_TEST_FAULT=<stage>`。进程走到该阶段时执行 `process.kill(process.pid, "SIGKILL")`，模拟真实被杀：没有 finally、锁残留、文件状态停在原处。
  - 阶段：`tmp-written`、`tmp-fsynced`、`linked`、`tmp-unlinked`、`archive-renamed`、`archive-dir-fsynced`、`verified`、`ledger-renamed`。
  - 每个阶段：子进程被杀 → 断言磁盘状态（台账字节、归档字节、tmp 是否存在、nlink、锁是否存在）→ 必要时 `unlock --confirm` → 重跑同一命令 → 最终字节与一次成功运行完全相同，且没有重复帧。
- **并发**：两个进程同时 close 不同 id，结果是一个成功、另一个 exit 4（锁或锁内字节变化）；后者重跑也成功，最终两帧两指针（SHOULD-FIX 2）。同一 id 并发时，一个成功，另一个 exit 4，重跑得到 `(no changes)`。
- **跨天**：伪造帧的 date，重试仍复用帧（B1）。
- **reopen**：四种顺序各一例；关→开→关→开恢复最新一帧；`--drop-body` 后 reopen 得到骨架；`--skeleton`；同一 id 两条指针 exit 3。
- **版本错位**：开放 id 上的指针、同一 id 两条指针、git 合并后的重复帧，都由 W278 报出或去重并给 note；新 close 替换陈旧指针。
- **check / find**：W277、W278 各个分支；find 命中归档帧，`scope` 计数正确。
- **其他边界**：把归档文件当台账传入 exit 2；`check -` 不报 W277/W278；台账 nlink>1 exit 3；有指针但归档文件缺失 exit 3；尾部撕裂时 `--drop-body` 仍可关闭。
- **真实台账**（只读副本）：cafe、orca、dogfood 各取 5 条有散文的开放项默认 close，再全部 reopen，正文块逐行相同，归档文件帧数为 5。再对附录 kept-body 逐条做 `prune --to-archive` 预演，统计台账的净减少量。
- **回归**：
  - `--keep-body`、`--drop-body`、`--note`、`section --drop` 的现有测试不变；
  - adopt 输出与第三十四轮构建逐字节相同；
  - 第三十五轮「有散文时 close exit 2」的测试改为断言备份成功（逐个确认意图）。

## 14. 风险

1. **归档文件必须和台账一起提交 git。** 如果它被 `.gitignore`，备份只存在于本机。工具不依赖 git，所以不检查这一点；首次新建时的回执、SKILL 和 guide 各写一句提醒。
2. **每次备份都要重写整个归档文件。** 在 5 MB 量级下，单次耗时约几十毫秒，可以接受。
3. **默认行为变化影响面大**：几乎每次 close 都会多写一个文件。在 handoff 的「有意行为变化」中点名。
4. **指针被手工误删**：之后 reopen 退化为骨架，而 `check` 不报，因为帧还在，只是没有指针指向它。v1 不做「有帧无指针」的检查：`--drop-body` 不写任何标记，无法和误删区分。写入 SKILL。

## 15. 已采纳的裁定（主会话在 owner 不在时按推荐给出，待 owner 复核）

- **Q1**：v1 只允许一个归档文件，外移动词推迟。
- **Q2**：每次 close 备份都在附录写一行指针。
- **Q3**：`check` 默认读取归档文件，W277/W278 让 `--strict` 失败。
- **Q4**：guide 与 adopt 的关闭行改回 `--criteria-from-body`。
- **Q5**：Windows 上外置写 exit 2。
- **Q6**：故障注入用环境变量加 SIGKILL。
- **Q7**：文件名为 `<stem>.archive.md`。
- **Q8**：已有的附录归档不自动迁出，由用户执行 `prune --to-archive`。

## 16. 审阅修订（第一版 → 第二版）

**BL-1**：帧已存在的复用路径原先跳过了 fsync。现在复用时也要检查身份、`fsync(文件)` 和 `fsync(目录)`，然后才替换台账（§4 步骤 4）。

**BL-2**：
- 故障表补上两种状态：锁残留（指向批次 1 的 `unlock`）和 `nlink=2`（link 后、unlink 前崩溃，删掉同 inode 的 tmp 后续做）。
- 故障注入从「抛异常」改为子进程 SIGKILL，测试断言磁盘状态后再重试（§13）。

**SHOULD-FIX**：

1. 锁内改为重读字节并比对 sha，不再比 stat（§4 步骤 3）。
2. 并发测试的预期改为一个成功、一个 exit 4（§13）。
3. 新增基于 Buffer 的 `writeBufferAtomically`；归档文件含 BOM、CRLF 或非法 UTF-8 时拒绝追加（§2、§4）。
4. 台账 nlink>1 时拒绝会写归档文件的写入（§1）。
5. 名字由 readdir 按 ino 找到的真实名推导，比较时先 NFC 再大小写折叠（§1）。
6. 删除前言声明，只保留归属头（§1）。
7. 有指针但归档文件缺失时 exit 3，不新建（§4 步骤 1）。
8. 尾部不完整只阻止会追加归档的写入（§5）。
9. 按完整 sha 去重；文档写明合并方式，并禁止 `merge=union`（§2）。
10. 只接受 LF：写入只有 LF，读到 CRLF 判为畸形（§2）。
11. 已关闭项的 sameState 路径核对帧（§4 B2）。
12. 写明 close `--note` 的 token 绑定日期（§6）。
13. 区分目录 fsync 失败（「已写入；持久性未确认」）和 link 不受支持（exit 2，尚未写入）（§4）。
14. reopen 顺序按 1–4 重排；抽出共享后处理 `restoreArchivedBody`；明确载荷定义；legacy 迁出与 reopen 恢复的行完全一致（§2、§7）。
15. 新增释放编号检查：`prune --to-archive` 拒绝，close 给 note（§6、§8）。
16. `prune` 统一用一种门禁、只接受单 id；对只有指针的 id 跑普通 `prune` 时 exit 2（§8）。
17. 版本错位的各种指针状态由 W278 报出，新 close 替换陈旧指针（§3、§9）。
18. 回执写明归档文件名；`--json` 增加 `archive.created`；guide 与 SKILL 写明「与台账一起提交」（§6）。

**NIT**：
- 更正：macOS 上 libuv 的 fsync 已经使用 F_FULLFSYNC（§12）；
- 读取用 `O_NOFOLLOW|O_NONBLOCK`（§4）；
- 归档文件只读时 exit 2（§5）；
- token 与快照不含 dev/ino（§10）；
- 把归档文件当台账传入时拒绝（§1）；
- `check -` 跳过归档（§1）；
- 链接目标的转义问题随外移动词一起推迟（v1 的指针是注释，不含链接；`ledger=` 的值要转义）；
- section 的标识符随外移动词推迟；
- 指针块按 `compareIds` 排序（§3）；
- W 码协调：W276 已被批次 1 占用，本设计用 W277/W278，取消 W279；
- 文档写明「勿手改帧」（§2）；
- 往返承诺收窄为「正文块逐行相同」（§7）。

**范围**：按审阅的「保留」清单收窄（§0）。

## 17. 二审补充（第二版 → 实现版）

二审没有新的 blocker。补充下面几条，实现以本节为准：

- **N1 陈旧指针**：凡是关闭路径（默认备份、`--keep-body`、`--drop-body`）都要先删掉该 id 已有的指针；只有默认备份会再写入新指针。否则旧客户端 reopen 后留下的指针，会在 `--drop-body` 之后让下一次 reopen 静默恢复旧帧。
- **N2 措辞**：§4 步骤 1 的「`nlink === 1`」应读作「`nlink === 1`，或 §4 步骤 4 所述可恢复的 `nlink === 2` 形态」。§5、§11 的 exit 3 同样不包括这种可恢复形态。
- **§4 更正**：批次 1 **没有**拆出 `withLedgerLock`，由本设计的 T0b 完成（行为不变），单文件写的目录 fsync 也在 T0b 补上。
- **测试钩子**：`ISSUEMD_TEST_FAULT`、`ISSUEMD_TEST_LOCK_AGE_MS`、`ISSUEMD_TEST_DATE` 只在 `ISSUEMD_TEST_HOOKS=1` 时生效。批次 1 已对锁年龄这么处理。
