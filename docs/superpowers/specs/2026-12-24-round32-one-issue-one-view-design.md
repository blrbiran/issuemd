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

伴档的位置只由台账名决定（`<stem>.archive.md`，不变）。归属行只是一条记录，不是钥匙：

> 归属行写着本台账，或者台账的字节里至少有一处 16 位小写十六进制串，等于伴档某一帧 sha256 的前 16 位 ⇒ 这是它的伴档。

台账里每一种指针、记录和 `archived-rows` 条目都用这 16 位点名，所以不需要按种类解析，也不会漏掉将来的种类。64 位摘要偶然相等可以忽略。只要一处就够：其余缺帧照旧逐条报 W278，写入前的“台账点名的帧都在”检查也不变，拿错或拿旧了的伴档仍不能追加。

归属行缺失或损坏（没有可读的第 2 行）照旧不接管。

唯一实现：`archive-file.ts` 的 `archiveOwnerProblem`，四个调用点（缓冲读、流式读、写前检查、发布后核对）都经过它。只有归属行对不上时才读台账字节；台账读不到就按对不上处理。

### 2.2 一处都对不上

- 台账一个帧都没点名，或点名的一个都不在：W277，写入 exit 3，`foreign` 照旧。
- 文案改为：`'b.archive.md' records ledger 'x.md' and holds none of the frames b.md names; it belongs to another ledger. Move it away, or restore the matching file (for example from git)`。
- 一个帧都没点名时（全部 reopen 过再改名），内容不能证明，文案另加：`if b.md was renamed from x.md, set line 2 of the archive to ...`。这是唯一还需要手改的情形；此时没有任何内容依赖伴档，只影响下一次归档写入。

### 2.3 归属行自动更新

认领了但归属行是旧名时，下一次**真正追加帧**的写入把前两行换成本台账的（`ARCHIVE_HEADER`），其余字节不动。预演的伴档 diff 显示这两行。只读命令、以及没有新帧要追加的写入不改它。

行数不变，所以帧的行号不变；字节偏移由发布后的扫描重新得出，`.idx` 随之重写。写入仍走原来的整文件原子替换与 sha 核对。

ADR 0006 “从不改写已有字节”改为“从不改写已有的帧；归属头两行可随台账改名更新”。

### 2.4 删除 `archive --adopt`

伴档不再绑定名字，复制或改名就是全部操作，`check` 负责核对。删除 `archive` 命令、`archiveAdoptionTarget`、`publishAdoptedArchive`、`archiveAdoptionOwnerMatches`、`adoptionCandidate`，以及只为它存在的 `createArchive` 暂存核对分支（若别处不用）。

缺伴档时（W278、写入拒绝、`--archive-lost`）的同目录提示只剩一种：

- 某个 `*.archive.md` 含有台账点名的**全部**帧：`'x.archive.md' beside it holds every frame it points to; if this ledger was copied, copy that file to 'y.archive.md'; if it was renamed, rename that file. Nothing in it needs editing`。它若缺少更深一层的依赖，再加 `(it lacks …; issuemd check will name each)`。`--archive-lost` 在这种情况下仍拒绝。
- 多个都符合：列出名字，请用户选原来那个。
- 只含一部分：照旧说明只含一部分。

`SiblingFrame.dependencies` 改为必填，删掉 `payload` 回退，问题 2 随类型消失。

## 3. B：搬走的行对读命令透明

### 3.1 规则

> 已关闭的 issue 就是已关闭的 issue。行在表里还是在伴档里，只影响文件大小。

- `list --closed`、`list --all`、按已关闭状态过滤、`--with-body`、`--ids-only`、`--expand`、`--priority`、`--relations` 的行集合都包含搬走的行，排在表内已关闭行之后，按编号升序。默认 `list` 只列开放项，不变，也不读伴档。
- `counts`、`check` 的 `closed`、`byStatus`、`byPriority.closed` 包含搬走的行。
- `show --json` 的 `table` 改回 `closed`；`find` 对搬走的行也报 `closed`。`expunged` 只剩一个意思：编号退休了，issuemd 手里没有它的行。
- 列表项和 `show` 的 JSON 带 `archiveFile`，说明行在伴档里；此时 `line`/`end` 是伴档的行号（`show` 已如此）。
- 去掉 `list` 的“还有 N 行”提示。`check` 的提示保留一句，说明表里为什么看不到：`3 of the closed rows are in X.archive.md`。

这推翻第三十一轮规格 2.1 的“`list`、`counts` 不含它”。当时的理由是“移出去就是为了让表变短”；文件已经变短，用户明确要看已关闭项时不该少给。

### 3.2 读不到时

伴档缺失、来自 stdin 或帧损坏时：

- 总数仍对：编号来自台账自己的标记。`counts.closed` 含这些编号，另给 `closedUnreadable: N`（仅 N>0）；文本是 `closed 63 (3 unreadable)`。`byStatus`、`byPriority` 只含读得到的。
- `list`：列出读得到的；读不到的进 `unreadableRows`（行号是标记所在行，带 `ids` 与原因），文本给一条 `warning:`，说明编号、原因和 `issuemd check`。退出码只看列出的行数，不变。
- 有状态或优先级过滤时，读不到的行同样要报：不能证明它不符合。

### 3.3 实现

`archived-row.ts` 的 `putRowBack` 改为一次放回多行：`putRowsBack(ledger, ids, file, archive)`，返回放回后的行、每行在伴档的位置、读不到的编号与原因。`show` 传一个 id，`list` 传全部。`read.ts` 的 `readShownRecords` 与 `list` 共用同一个“放回再读”的入口和行号映射。

计数只在 `ledger-check.ts` 一处算。它从 `checkSource`（流式或缓冲，两者都有 `load`）读行帧，用 `parseRowPayload` 取状态和优先级；`parseRowPayload` 多返回这两格。`cmdCounts` 在有搬走的行时把伴档交给检查，因此 JSON 的诊断同时变完整（W278 会出现）。没有搬走的行时，任何命令都不多读一次伴档。

不做：写命令直接改搬走的行。仍提示先 `reopen`。

## 4. D：开账语言

`inputLanguage` 的次序改为：

1. 显式状态是某种起始词（不变）；
2. 正文里出现的格式标签（可见、行首的粗体标签，词表里认识的）全部属于同一种语言 ⇒ 用它；两种都有则跳过这一步；
3. 标题、状态、判据含汉字 ⇒ 中文，否则英文（不变）。

正文散文里的汉字仍不算。`new` 的 `--body-file` 与清单条目的正文都参与。标签的识别复用 `foreign-spellings.ts` 判 W293 的同一套规则，这样“刚建好就报 W293”在单条新建时不会出现。

## 5. E：脚本测试

- `npm test` 在 `bun test tests` 之前跑 `node --test scripts/*.test.mjs`（9 条约 0.7 秒）。CI 的 `test`、`windows`、nightly 都调用 `npm test`，自动覆盖。
- 删除 `scripts/refactor-probe.mjs` 与其测试（545 行）：`parity` 已被黄金回放取代且跑不通，`bench`/`e2e` 没有门禁或文档在用；增长门禁仍在。

## 6. 兼容

- 0.1.0 台账没有伴档，不受影响。
- rc.1 写的伴档照读。rc.1 读新版写的伴档也照读（格式没变）。
- `archive --adopt` 消失是对 rc.1 的破坏性变化，写进 CHANGELOG。
- `show --json.table`、`find` 的 `table` 对搬走的行从 `expunged` 变 `closed`：rc.1 没有搬走的行，不影响已发布版本。

## 7. 验收

1. 台账与伴档一起改名：`check` 无 W277/W278；`show`、`list --closed`、`find`、`reopen` 可用；下一次 `close` 后归属行是新名，其余旧字节逐字节相同，`.idx` 可用。
2. 只改台账名：`check` 提示改名或复制旁边的伴档，照做后与 1 相同。覆盖没有关闭记录的行、带记录的行、只有正文指针三种台账。
3. 放一个无关的伴档：读写都拒绝，文案点名；字节不变。旧版本的伴档（缺帧）：可读到的照读，写入拒绝。
4. 对任意一组已关闭行，`expunge` 前后 `counts` 文本与 JSON 计数逐字相同；`list --closed --json` 的条目去掉 `archiveFile`、`line` 后集合相同；含 `--status`、`--priority`、`--with-body`、`--ids-only`、`--expand`。
5. 伴档缺失、stdin：总数不变，读不到的编号都被点名。
6. D 的各种组合；单条 `new --create` 后 `check` 不报 W293。
7. 故意弄坏一条脚本测试，`npm test` 失败。

## 8. 审阅处置

（待独立审阅后填写。）
