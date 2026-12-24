# 第三十二轮：一条 issue 只有一种读法，伴档由内容认领

日期：2026-12-24。范围：A 伴档归属、B 搬走的行、D 开账语言、E 脚本测试。收拢性能（C）另有规格。
0.2.0 尚未正式发布；0.1.0 没有伴档，也没有 `archive --adopt`。

## 1. 问题（都在当前 main 上复现）

1. 台账和伴档**一起**改名（最自然的做法）后，伴档第 2 行还写着旧名，于是搬走的行、归档正文全读不了，写入也被拒。工具要用户手改伴档第 2 行，而 skill 说伴档不要手改。
2. 只复制台账时，`check` 说旁边的伴档“不是一行表格，所以 `--adopt` 会拒绝”，实际 `--adopt` 能成功；`sync --archive-lost` 也用这个错误理由拒绝。原因：`siblingIdentities` 在依赖为空时省略字段，`siblingCoverage` 把省略当成“没读过”，拿空载荷重算。
3. `expunge` 搬走 3 行后，`counts` 从 63 变 60，文本和 JSON 都不提；`list --json` 也不提；`list` 文本让用户去看隐藏标记。`find` 和 `show --json` 说这一行是 `expunged`，与真正退休的编号同名。
4. 英文标题配 `--body-file` 里的 `**验收判据**`，`new --create` 建出英文台账，下一次 `check` 就报 W293；同样的判据用 `--criteria` 传则建中文台账。
5. `scripts/*.test.mjs` 不在 `npm test`，也不在 CI，坏了没人知道。

## 2. A：伴档由内容认领

### 2.1 规则

伴档的位置只由台账名决定（`<stem>.archive.md`，不变）。归属行是一条记录，不是钥匙。归属行写着别的名字时：

- **读**：台账字节里只要有一处独立的 16 位小写十六进制串（前后不再是十六进制字符）等于伴档某一帧 sha256 的前 16 位，就是它的伴档。指针、记录、`archived-rows` 都用这 16 位点名，不必按种类解析。读到的每一帧仍按“种类 + 键 + 摘要”核对，误认最多多搜到几行文字。
- **写**：要求更严。台账的活指针（`reliedPointers`，含搬走的行）至少有一个，且全部在伴档里。后一半就是写入前已有的检查。散文里抄来的摘要不算。
- **例外**：归属行写的那个文件就在同一目录、并且推导出同一个伴档名（`x` 与 `x.md`）时，伴档是它的，不认领。否则两本台账会各拿各的锁写同一个文件。

归属行缺失或损坏照旧不接管。

唯一实现是 `archive-file.ts` 的 `archiveOwnerProblem`。只有归属行对不上时才读台账字节，读不到就按对不上处理。`.idx` 的读取在归属行没更新前退回整文件扫描，结果不变。

### 2.2 不认领时

W277，写入 exit 3，`foreign` 照旧。文案：`'b.archive.md' records ledger 'x.md', and b.md names no frame in it; move it away, or if b.md was renamed from x.md, set its line 2 to \`ledger=b.md\``。

接受的限制：改名后还没写过归档，就把所有归档过的项都重开，这时台账不再点名任何帧，下一次归档写入会停在这句话上。此时没有内容依赖伴档，挪走它或改一行都可以。不为它让 `reopen` 多改一个文件。

### 2.3 归属行自动更新

认领了但归属行是旧名时，下一次**真正追加帧**的写入把前两行换成本台账的（`ARCHIVE_HEADER`），其余字节不动。发布的拼接、读回比较、见证摘要和重扫都用换好的前缀；写前的 sha 与 inode 核对仍用原字节。预演的伴档部分说明这一行会变（diff 与摘要两种形式都说）。只读命令、只复用已有帧的写入不改它。

行数不变，所以帧的行号不变；`.idx` 由发布后的扫描重写。

ADR 0006 “从不改写已有字节”改为“从不改写已有的帧；归属头两行可随台账改名更新”。

### 2.4 删除 `archive --adopt`

伴档不再绑定名字，复制或改名就是全部操作，`check` 负责核对。删除 `archive` 命令、`archiveAdoptionTarget`、`publishAdoptedArchive`、`archiveAdoptionOwnerMatches`、`adoptionCandidate`。`createArchive` 的暂存核对分支发布时也用，保留。

缺伴档时（W278、写入拒绝、`--archive-lost`）的同目录提示只剩一种：

- 某个 `*.archive.md` 含有台账点名的**全部**帧：`'x.archive.md' beside it holds every frame it points to; if this ledger was copied, copy that file to 'y.archive.md'; if it was renamed, rename that file. Nothing in it needs editing`。它若缺少更深一层的依赖，再加 `(it lacks …; issuemd check will name each)`。`--archive-lost` 在这种情况下仍拒绝。
- 多个都符合：列出名字，请用户选原来那个。
- 只含一部分：照旧说明只含一部分。

`SiblingFrame.dependencies` 改为必填，删掉 `payload` 回退，问题 2 随类型消失。

## 3. B：搬走的行对读命令透明

### 3.1 规则

> 已关闭的 issue 就是已关闭的 issue。行在表里还是在伴档里，只影响文件大小。

- `list --closed`、`list --all`、按已关闭状态过滤、`--with-body`、`--ids-only`、`--expand`、`--priority`、`--relations` 的行集合都包含搬走的行，排在表内已关闭行之后，按编号升序。默认 `list` 只列开放项，不变；它只在带 `--status`、`--priority` 或 `--relations` 时才为搬走的行读伴档，因为“没有这个状态”“只在已关闭表里有”和依赖对象的状态都要看全部行。
- `--relations` 里，搬走的行与表内已关闭行一样是 `live`，带状态和摘要；`selected` 按编号判断，不按行号。
- `counts`、`check` 的 `closed`、`byStatus`、`byPriority.closed` 包含搬走的行。
- `show --json` 的 `table` 改回 `closed`；`find` 对搬走的行也报 `closed`。`expunged` 只剩一个意思：编号退休了，issuemd 手里没有它的行。
- 列表项和 `show` 的 JSON 带 `archiveFile`，说明行在伴档里；此时 `line`/`end` 是伴档的行号（`show` 已如此）。
- 去掉 `list` 的“还有 N 行”提示。`check` 的提示保留一句，说明表里为什么看不到：`3 of the closed rows are in X.archive.md`。

这推翻第三十一轮规格 2.1 的“`list`、`counts` 不含它”。当时的理由是“移出去就是为了让表变短”；文件已经变短，用户明确要看已关闭项时不该少给。

### 3.2 读不到时

伴档缺失、来自 stdin 或帧损坏时：

- 总数仍对：编号来自台账自己的标记。`counts.closed` 含这些编号，另给 `closedUnreadable: N`（仅 N>0）；文本是 `closed 63 (3 unreadable)`。`byStatus`、`byPriority` 只含读得到的。
- `list`：列出读得到的；读不到的进 `unreadableRows`（行号是标记所在行，带 `ids` 与原因），文本给一条 `warning:`，说明编号、原因和 `issuemd check`。退出码只看列出的行数，不变（一行都读不到时是 1，原因在 stderr 和 `unreadableRows`）。
- 有状态或优先级过滤时，读不到的行同样要报：不能证明它不符合。

### 3.3 实现

`archived-row.ts` 的 `putRowBack` 改为一次放回多行 `putRowsBack(ledger, ids, archive)`：对帧建一次索引，返回放回后的行、每行在伴档的位置、读不到的编号与原因。`show` 传一个 id，`list` 传全部。两者共用同一个“放回再读”的入口、同一份已解析的伴档和同一个行号映射（插入 n 行：`[at, at+n)` 映射到各自的帧，之后的行减 n）。

计数由一个函数算：`countIssues(ledger, moved)`。`check` 从 `checkSource` 读行帧，`counts` 从伴档读，二者都用 `parseRowPayload` 取状态和优先级。搬走的行只进计数，不进 `ids.closed`；结构检查、W265、W282 以及 `new`、`drop`、`sync` 仍只看台账本身。没有搬走的行时，任何命令都不多读一次伴档。

不做：写命令直接改搬走的行。仍提示先 `reopen`。

## 4. D：开账语言

`inputLanguage` 的次序改为：

1. 显式状态是某种起始词（不变）；
2. 正文里出现的格式标签（可见、行首的粗体标签，词表里认识的）全部属于同一种语言 ⇒ 用它；两种都有则跳过这一步；
3. 标题、状态、判据含汉字 ⇒ 中文，否则英文（不变）。

正文散文里的汉字仍不算。`new` 的 `--body-file` 与清单条目的正文都参与。标签的扫描与名单和 `foreign-spellings.ts` 判 W293 的共用。中文标题配英文标签因此开出英文台账，这是有意的：标签是格式词，标题是内容。

## 5. E：脚本测试

- `npm test` 在 `bun test tests` 之前跑 `node --test scripts/*.test.mjs`（9 条约 0.7 秒）。CI 的 `test`、`windows`、nightly 都调用 `npm test`，自动覆盖。
- 删除 `scripts/refactor-probe.mjs` 与其测试（545 行）：`parity` 已被黄金回放取代且跑不通，`bench`/`e2e` 没有门禁或文档在用；增长门禁仍在。

## 6. 兼容

- 0.1.0 台账没有伴档，不受影响。
- rc.1 写的伴档照读。rc.1 读新版写的伴档也照读（格式没变）。
- `archive --adopt` 消失是对 rc.1 的破坏性变化，写进 CHANGELOG。
- `show --json.table`、`find` 的 `table` 对搬走的行从 `expunged` 变 `closed`：rc.1 没有搬走的行，不影响已发布版本。

## 7. 验收

1. 台账与伴档一起改名：`check` 无 W277/W278；`show`、`list --closed`、`find`、`reopen` 可用；下一次 `close` 后归属行是新名，其余旧字节逐字节相同，`.idx` 可用。只复用已有帧的写入不改归属行。改头之后、替换台账之前崩溃，重跑成功。
2. 只改台账名：`check` 提示改名或复制旁边的伴档，照做后与 1 相同；`--archive-lost` 在这时拒绝并给同样的提示。覆盖没有关闭记录的行、带记录的行、只有正文指针三种台账。
3. 不认领：无关的伴档；散文里抄了一个摘要而没有活指针（写入拒绝）；`x` 与 `x.md` 并存。字节都不变。旧版本的伴档（缺帧）：能读的照读，写入拒绝。
4. 对任意一组已关闭行，`expunge` 前后 `counts` 文本与 JSON 计数逐字相同；`list --closed --json` 的条目去掉 `archiveFile`、`line` 后集合相同；含 `--status`（包括只剩搬走的行在用的未声明状态）、`--priority`、`--with-body`、`--ids-only`、`--expand`、`--relations`。多行的帧在伴档里不相邻时行号仍对。
5. 伴档缺失、stdin、`archived-rows` 标记损坏：总数或 E133 如实报告，读不到的编号都被点名。
6. D 的各种组合；标签只有一种语言、又没有显式冲突状态时，单条 `new --create` 后 `check` 不报 W293。
7. 故意弄坏一条脚本测试，`npm test` 失败。

## 8. 审阅处置

独立审阅 10 条，全部核实。改了规格的：重开后失去证明（1，记为接受的限制并改文案）；计数的传递方式与作用域（2）；写入必须有活指针、摘要串取整段（3）；`x`/`x.md` 共用伴档（4）；依赖视图（5）；过滤的例外（6）；换头涉及的四处与预演摘要（7）；索引、复用伴档、行号映射（8）；开账语言的验收范围（9）；保留 `createArchive` 分支、说明 `.idx` 的比较（10）。没有采纳：全部读不到时改用 exit 3，因为 `list` 的退出码一直只表示有没有列出东西。

## 9. 实现审阅处置

独立审阅 7 条，6 条已修（先写失败测试）：批量收拢误收判据记录损坏的编号；改名后 `body --to-archive`、`compact --bodies` 在选帧时没有拿到台账的指针，仍要求改第 2 行；带 BOM 的正文认不出首个标签；与旧台账同名的目录被当成第二份台账；JSON 读取没找同目录伴档，给的恢复办法与 `check` 不同；只筛开放状态时仍读伴档。第 7 条（均匀双空行的附录不成批）记在收拢规格 §2，不改。门禁另外发现：为判断语言而提前读正文，使“读正文期间台账被改”不再报 E130，改为只在开新账时才读。
