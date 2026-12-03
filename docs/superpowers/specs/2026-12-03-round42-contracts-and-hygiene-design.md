# 第四十二轮：删除闸门、脚本契约与精简可用性（设计）

日期：2026-12-03。依据：测试者第八十四轮复测（`issuemd_dogfooding/issue-20261124.md` #273，HEAD `5fdb675`）与新立的 #267–#283；会话中亲手复现了 #283 #275 #272 #213 #271 #282，#274 #278 由读代码确认。

owner 在会话中的裁定（2026-12-03）：

- 范围：A（静默丢数据 / 误导读数）、B（脚本与 agent 的机器契约）、C（精简可用性）三组合成本轮；#280 裁定已明确、改动小，并入本轮（§A6）。D 组其余（#277 外部整份写回、#279 compact 并发重规划、#281 崩溃重试重复帧）本轮只做设计讨论，不实现。
- 推翻四处旧裁定：#283 删块必须先预览（原 spec.md §body「`--dry-run`/`--if-unchanged` 可选」与 `round35-drop.test.ts` 锁定的行为）；#213 预览令牌绑定文件身份（原判「不是缺陷」）；#278 改第三十八轮的单章号方向规则（spec.md 「方向未知则不搬」）；#280 记录 expunge 去向并检查目标是否还在（原第三十九轮 §9②「纯 Markdown、不做读回」——仍不读回内容，只记路径）。
- #251 推翻第三十九轮「只补文档」，并进统一的 exit 4 信封（§B1）。

目标：照工具提示做，结果正确且不丢数据；脚本只靠 `--json` 字段就能判断成功、失败与重试方式；`check` 的读数和写入、预演用同一口径。
非目标：#277 / #279 / #281（D 组，另行设计）；#124 判据 4、#228 判据 3、#214 判据 4、#158 判据 1；`list`/`show` 的 JSON 层级改形（#269 只补文档）；`lock` 动词。
反目标：为让检查变绿而放松丢数据检测；改变既有 marker / 帧的字节格式（只新增）；让已有脚本的成功路径换形状（只增字段）。

约定：每项给「现状 → 改为 → 验收」。测试放 `src/round42-*.test.ts`。改动的文案同步 `docs/spec.md`（§9 逐行镜像 `--help`，有守护测试）与 `skills/issuemd/references/*.md`；新 advisory 码进 SKILL.md 的 advisory 清单（测试 #207 把它和 `--help` 绑定）。SKILL.md 现 6268 B，上限 8192 B。

## 取舍（会话中已定）

- **#283**：与 `section --drop` 对齐（非预览必须带 `--if-unchanged`），而不是加 `--confirm`。理由：两个删除动词同一闸门，`nextCommand` 机制现成；`--confirm` 会多一种口径。
- **#251 / #282 / #279 判据 4**：一个统一的 exit 4 信封（`reason` + 当前 `snapshot` + 原因细节），而不是给每条各补一个字段。理由：所需的值代码里已经算出（如 `loadWritable` 的 `now …`），一处结构化即可；分别补会积累三套口径。
- **#213**：预览产出的令牌一律是 `S-I`，`I` 同时摘要文件身份与输入。读视图的裸 `S` 保持只看内容（它本来就没有路径可绑），文档写明。备选「只在有输入时绑身份」被否：不读输入的写动词（`status`、`--drop-block`）恰恰也会被跨副本应用。
- **#269**：不改 `list`/`show` 的 JSON 形状（会破坏现有脚本），在 `reading.md` 给同一 issue 两种取法的逐字可执行对照。
- **#267**：预演给 `after / limit / over by` 与可执行下一步，再加 `limits FILE --id ID`；不把超限 append 改成硬拒绝（W201 是 advisory，第三十九轮以来的口径）。
- **#271**：写入侧不再产生 2 连空 + `check` 对附录连续空行给 advisory + 一个显式清理入口。三者都做：只修写入侧，旧债无出口；只给诊断，又是死胡同（#160 的教训）。

## A. 静默丢数据 / 误导读数

### A1 #283 `body --drop-block` 必须先预览，且不删掉证据入口

现状：`bodyDropBlock`（cli.ts ~7256）直接 `commit(..., !!v["dry-run"])`，不带预览/快照也 exit 0 永久删除；`planBlockDrop`（drop.ts ~465）不保护普通正文链接，删掉 `[移动证据](#issuemd-evidence-1)` 后归档内容失去唯一入口，`check` 0/0。

改为：
1. 与 `cmdSection` 同一闸门：非 `--dry-run` 且无 `--if-unchanged` → exit 2、字节不变，文案 `issuemd body: --drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT`。预演走既有 `nextCommand`。
2. 证据入口保护：被删行里有 Markdown 链接 `](#ANCHOR)`，且 ANCHOR 在台账其余部分有定义（`id="ANCHOR"` / `{#ANCHOR}`，删除范围之外），且删除后台账里不再有任何指向 ANCHOR 的链接 → exit 3，文案点名 `**LABEL** holds the only link to #ANCHOR (L<n>); move the link elsewhere first, or drop the target too`。只链到外部 URL 或链接仍有其他入口时不拦。
3. usage、`docs/spec.md`、`references/writing.md` 快速参考同步为 `(--dry-run | --if-unchanged S)`。`round35-drop.test.ts` 里断言「直接成功」的用例改为先预览。

验收：干净夹具上裸 `--drop-block` exit 2、SHA 不变；`--dry-run --json` 给 `nextCommand`，照抄应用 exit 0 且只删目标块；旧快照重放 exit 4；`--move-evidence` 之后删含链接的块 exit 3；删一个只含外链的块正常。

### A2 #276 `expunge` 让「并入 #N」悬空

现状：`planExpunge`（expunge.ts ~66）不看表行的合并关系；删掉目标后 `check` 才报 W210（ledger-check.ts ~348），写入与预览都不提示。

改为：规划阶段，用 W210 的同一判定（抽成共用函数）在「删除后的行集合」上算新增的悬空合并：剩余行里有 `并入 #N` 而 N 在本次 ids 中 → exit 2，文案 `issuemd expunge: #91 is merged into #98; expunging #98 would leave it dangling (W210); add 91 to the ids, or keep 98`（多个时逐条列）。被删行自身指向剩余行的合并关系不受限。

验收：#91 并入 #98，只 expunge 98 → exit 2、字节不变；91 98 一起 → 成功、`check` 0 warning；只 expunge 91 → 成功。

### A3 #275 区间行 `show '7–20'` 丢掉 close note 并误报不完整

现状：`viewIssue`（ledger-read.ts ~963）用 `note.id === found.id` 过滤，区间行的 `found.id` 是 `"7–20"`，永不相等；`closeNotesComplete` 的首项 `parseId(found.id) != null` 恒 false，于是干净台账上也打印「关闭复核记录不完整；请运行 check」。

改为：note 归属复用正文那套整行匹配（`found.row.ids.some(span => covers(span, note.id))`）；同一缺陷的 `movedOut`（:960，`pointer.id === found.id`）一并改。`closeNotes` 是该行覆盖的所有号的 note 并集，按号再按 key 排序；**所有**输出 closeNotes 的地方（`show --json`、`list --json --with-body` 等）每项新增 `id` 字段（只增字段，单号 `show` 也带）；完整性判定对行覆盖的每个号逐一计算后取「全部完整」。`closeNotesComplete: false` 时 `diagnostics.warnings` 必须含对应的 W273（与 `check` 同源），否则视为 bug。

验收：canonical 夹具 `show '7–20' --json` → `closeNotes: []`、`closeNotesComplete: true`，文本无「不完整」；区间内 7、9、20 各有 note 合回区间行 → 三条都在且各带 `id`，与 `show 7` 等逐字段相同；放一个坏帧 → `false` 且带 W273；`round14.test.ts` 的 `body.id` / `inherited` 不回退；逗号行仍 exit 2。

### A4 #271 附录 2 连空的原料、读数与清理

现状：`insertNoteFrames` 顶部插入（cli.ts ~3731）`insertLines(at, ["", ...frames, ""])` 与 `sync --criteria-items`（~8976/8989，frames 自带前导 `""`）在新帧组与相邻块之间留 2 空行；`strayAppendixRuns` 的 `count === 0` 早退（stray-appendix.ts:91）让纯空行 run 不进任何读数；没有清理动词。

改为：
1. **写入侧不变量**：任何在 `## 附录` 内插入或删除受管块的写入，提交前把编辑点两侧相邻的空行 run 收成恰好 1 个（插入点前后已是空行就不再加；删除后上下空行合并）。实现为一个共用 helper，至少覆盖 close 的 note/判据帧顶部插入、`sync --criteria-items`、`prune`、`compact --close-notes`、`section --to-archive/--from-archive`、`expunge`，与 `insertBlock` 的 `before.trim() !== "" ? [""] : []` 同口径。只动编辑点相邻的空行，不碰台账其他位置。
2. **读数**：新码 **W286（advisory）**：`## 附录` 内、受管帧 / 围栏 / 注释 / raw HTML 之外，连续 ≥ 3 个空行 → `blank run L<a>–L<b> (<n> lines) in ## 附录; collapse it with: issuemd sync FILE --blank-lines --dry-run`，`--json` 带 `line`、`lines`。`check --json.size` 加 `blankRunLines`（这些 run 的空行总数）。W284 / `strayAppendixBytes` 的口径不变。
3. **清理入口**：`sync FILE --blank-lines (--dry-run | --if-unchanged S)`：把附录内上述范围外的连续 ≥ 2 空行收成 1 个；受管帧内部、围栏 / 注释 / raw HTML 内的空行逐字不动；预演给 diff 与 `L<a>–L<b>: <n> → 1` 逐段列表；无可收时 `(no changes)`。

验收：同一台账先后 close 两个不同 id，帧组间恰好 1 空行（`round35-batch` 同 id 断言不回退）；`sync --criteria-items` 同；插入 6 连空 → `check` W286、`--strict` rc=0（advisory）；`--blank-lines` 应用后 W286 消失、帧内与围栏内空行逐字不变、其余 warning 不变；测试者台账副本上 38 连空被收成 1；`#162` prune 场景与 `reopen → close --keep-body` 6 轮字节稳定不回退。

### A5 #274 `size:` 与 W201 两种字节口径

现状：`perBody`（ledger-read.ts:751）从 `block.line - 1` 切（含 `### Issue N:` 标题行），`checkBodySize`（ledger-check.ts:161）从 `line` 切（不含）。

改为：抽 `bodyBytesOf(lines, block)`，口径与 W201 相同（不含标题行、末行换行规则同 `checkBodySize`）；`size.openBodies` 的 `bytes` / `largest[]` 与 W201、§C3 的预算都用它。`size:` 行文字不变。

验收：构造「含标题 20,500 B / 不含 20,300 B」的正文（限额 20,480）：`largest` 该条 ≤ 20,480 且无 W201；再加 200 B → 二者同时越线且数字相等。

### A6 #280 expunge 记录去向，`check` 发现目标丢失

现状：expunge 后台账只有 `<!-- issuemd:expunged: 3 -->`；`--to` 路径不落盘；`show` / 二次 expunge 只说「see the expunged marker」；目标改名或删除后 `check` 0/0。

改为：
1. 新增记录行（只增，不改 `expunged` marker 语法）：紧跟 `expunged` marker 之后，每个目标一行 `<!-- issuemd:expunged-to: 3,5-7 path="expunged-closed-20261203.md" -->`。`path` 按台账目录的相对路径写（目标在台账目录之外时写绝对路径）；同一目标再次 expunge 时合并 id 区间，不新增行。路径里的 `"` 与 `\` 用反斜杠转义。
2. 读侧：`show ID`（文本与 `--json` 的 `error`）、`new --id`、`reopen` 与二次 expunge 的拒绝文案带 `(moved to PATH)`；`--json` 的失败信封加 `expungedTo: PATH`。没有记录的旧 id 说 `(destination not recorded)`。
3. `check`：记录的目标文件不存在 → 新码 **W287（advisory）** `expunged rows #3,5–7 were moved to 'PATH', which is missing; restore it (for example from git)`；`--json` 顶层加 `expunged: [{ids, path, exists}]`。只查存在性，不读内容（沿用第三十九轮「不读回」）。
   - **实现方裁定**：W287 定为 advisory，而非测试者判据 2 要的 `--strict` 失败。理由：目标是外部管理的纯 Markdown，工具对它没有修复动词；让 `--strict` 失败而没有出路就是 #160 式死胡同。若 owner 要硬失败，需先给「登记目标已丢失」的出口。
4. `expunge` 的预览与回执写明会写入记录行。

验收：expunge 后台账含记录行、`show 3` 与 `--json` 给出路径；改名目标 → `check` W287、`--json.expunged[].exists=false`；二次 expunge 文案带路径；旧台账（只有 marker）`check` 不新增 warning，`show` 说 `destination not recorded`；W265 / E133 不变。

## B. 脚本与 agent 的机器契约

### B1 #282 + #251 + #279 判据 4：统一的 exit 4 信封

现状：exit 4 的出口有约 20 处（cli.ts E130 / E132 / `--if-plan` 不符 / 锁超时 / 丢锁等），全部是纯文本 `err(…, 4)`；`jsonWriteResult` 只能转发 `error`；E130 的新快照只在文本里（`now …`），E132 不给期望 / 实际摘要。

改为：
1. 引入 `retry(message, reason, detail?)`（替代这些 `err(…, 4)`），在 `CliResult.meta.retry` 里携带结构。`reason` 取值固定：
   - `ledger-changed`：E130 各变体、`--if-unchanged` 的 S 不符；
   - `inputs-changed`：E132；
   - `plan-changed`：`--if-plan` 不符（close / compact / manifest / note）；
   - `lock-held`：等锁超时；
   - `lock-lost`：写入过程中锁被移除或替换；
   - `input-unstable`：manifest 输入在读取中变化（body-manifest.ts 的 `ManifestError(…, 4)`）。
2. `--json` 的 exit 4 信封统一加 `reason` 与 `snapshot`（失败时重新读一次磁盘得到的当前快照；读不到为 `null`）；`inputs-changed` 另加 `inputs: {expected, actual, read: [{flag, path}]}`（`expected` / `actual` 是合并后的 I 摘要）；`lock-held` 另加 `lock: {path, pid, host, ageSeconds}`（能读到的字段）。
3. 文本模式：`ledger-changed` / `plan-changed` / `inputs-changed` 在原文案后多一行 `snapshot: S (current; re-run the preview)`；E132 文案加 `(expected I1, now I2)`。`lock-held` 不加快照行。
4. 不改退出码，不改原有文案首行。`docs/spec.md` 与 `concurrency.md` 写明 `reason` 枚举与各自的处理方式（`lock-held` / `lock-lost` 等一会儿原样重试；其余重新预览）。

验收：每个 `reason` 一个用例，`--json` 可 `JSON.parse`、含 `reason`，`snapshot` 等于当时磁盘 SHA 前 16 位；E132 含两个摘要与输入路径；文本模式行尾 `snapshot:` 行；成功路径逐字不变（`nextCommand` 以 §B3 之后的形状为基线；实现顺序 B3 先于 B1）。

### B2 #272 读命令的 `--json` 失败信封

现状：`show` / `counts` / `find` / `check` 在文件缺失、E120、未知选项时 stdout 0 字节；只有 `list`（`cmdList` 单点包装）与写动词有信封；参数解析失败的条件写死 `WRITE_COMMANDS.has(word)`。

改为：在 `run` 的派发层统一一条规则——命令声明了 `json` 选项、调用带 `--json`、结果 `code ≠ 0` 且 stdout 为空时，包成 `{ok:false, code, command, error}`（`error` 为 stderr 去尾空白；stderr 原样保留）。参数解析失败的分支同样按「该命令的 options 含 `json`」判断。`cmdList` 的单点包装与 `show` 的 id-miss 信封并入这条规则（字段不变）。`check --json` 对「可解析但有错」继续输出完整视图（stdout 非空，不触发包装）。

验收：`counts` / `find` / `check` / `show` × {文件缺失、E120、未知选项} 的 stdout 可 `JSON.parse`、`code` 等于 rc；`list` 现有信封与 `show` id-miss 信封逐字节不变；不带 `--json` 的输出逐字不变。

### B3 #213 预览令牌绑定文件身份

现状：`S-I` 只在读了输入文件时产出，`I = inputDigest(inputs)` 不含路径；同内容副本互相接受预览（tester 复现 rc=0）。`--if-plan` 已绑 `ledgerIdentity`。

改为：
1. 每个以 `--if-unchanged` 应用的写动词，预览一律产出 `S-I`。`I` 仍是 16 位 hex（正则与两段格式不变），但分成两半：前 8 位是 `ledgerIdentity(file)`（realpath + 父目录 dev:ino，与 `--if-plan` 同一函数）的摘要，后 8 位是既有输入摘要（`inputDigest` 截 8 位；无输入时为空输入的摘要）。两半分开校验，所以能分辨「换了文件」与「输入变了」。32 位用于变化检测足够（不是安全边界）。第四十一轮产出的旧 `S-I` 升级后会 exit 4，重新预览即可（预期，handoff 知会）。`--json` 的 `ifUnchanged` 与 `nextCommand`、文本的 `snapshot:` 行随之改为 `S-I`。
2. 应用时 `I` 不符：后半不同走 §B1 的 `inputs-changed`（`expected`/`actual` 为后半）；前半不同报 E132 的新变体 `issuemd: E132 this preview was made for another file (…); re-run with --dry-run`，`reason: "inputs-changed"`，`inputs.read` 为空时不列。
3. 裸 `S` 继续接受（读视图的 `snapshot`、旧脚本），语义为「只比对内容」，带输入时仍打印既有的 `inputs were not compared` note。`concurrency.md` 的「not tied to a path」改写为：「`S-I` from a preview binds the file and the inputs; a bare `S` from a read view checks content only」。
4. `round39-input-snapshot.test.ts` 中断言「无输入时 `ifUnchanged` 为 undefined」的两处按新契约改。

验收：`S.md` 的预览令牌应用到同内容 `T.md` → exit 4、`T.md` SHA 不变；对 `status`（无输入）同样；原文件照 `nextCommand` 应用 rc=0；裸 `S` 跨副本仍 rc=0（兼容，文档化）；改名台账后应用旧令牌 exit 4（身份变化，预期）。

### B4 #268 写回执的快照语义

现状：预演与应用的 `snapshot` 都等于「执行后磁盘的状态 = 下一次 `--if-unchanged` 的值」（预演未写，所以等于写前），但没有文档，测试者靠 `shasum` 反推。

改为：应用成功的 `--json` 回执加 `snapshotBefore`（本次写入读到的快照）；`snapshot` 语义不变。`--help` 的 `--if-unchanged` 一行与 `concurrency.md` 写明：「`snapshot` is always the file as this command leaves it — the value for your next `--if-unchanged`; `snapshotBefore` (writes only) is what the write read」。文本回执不变。

验收：`body --append` / `close` / `status` / `rename` 的 `--json` 有 `snapshotBefore`，等于写前 SHA；`snapshot` 等于写后 SHA；`--dry-run` 不带 `snapshotBefore`。

### B5 #269 list / show 取值对照（只改文档）

在 `references/reading.md` 加一张「同一 issue 的两种取法」表，含逐字可执行的 `jq` 例子：`issuemd list F --json | jq -r '.issues[].id'`、`issuemd show F ID --json | jq -r '.criteriaItems[]'`、`list --json --with-body` 的条目路径。加一条测试在 canonical 夹具上执行这些例子里的取值路径（用 JSON 解析代替 `jq`），保证文档不过时。

### B6 #253 判据 2：`adopt` / `unlock` 的 `receipt`

现状：二者 `--json` 无 `receipt` 字段。改为：补 `receipt`（预演用 `preview: …` 前缀，与其他动词一致），并把这两个动词加进 `round41-preview-verbs.test.ts` 的逐动词断言，同时补上 `new` / `rename` / `body --append` / `body --drop-block` / `expunge`。

## C. 精简可用性

### C1 #278 只剩一个章号时 `--keep-latest` 一块不搬

现状：`stampDirection`（compaction.ts:418）在不同章号 < 2 时只看无章块之间的 legacy 证据；判不出方向时 `provablyOlder` 首行 `return false`，所有无章旧轮 `may be newer`。dogfood 19 块、Orca 24 块因此不搬；`check` 的 compaction 读数却按另一口径报可压。

改为：
1. 方向未知时（只发生在不同章号 < 2），无章块凭**自身证据**判断，不看文档位置：它带的每一种证据都指向「更旧」才算可证更旧——有轮次号时须严格小于某个有章块的轮次号，有日期时须严格早于最早的章日期，且至少有一种；任一证据指向「不旧」（轮次号 ≥ 所有有章块的、日期 ≥ 最早章日期）或两种证据矛盾 → `may be newer`；都没有 → `may be newer`。宁可少搬。方向已知时的规则不变。
2. `check --json.compaction` 已经调用 `planAllOpenEvidence(ledger, file, 1, [])`（cli.ts ~6120），口径差异不在规划器本身。测试者看到的「check 说 45.3 KiB、预演 move 0」要在测试者台账 `e1d5a96` 版本（`git -C issuemd_dogfooding show e1d5a96:issue-20261124.md`，那时 19 块还在）上复现定位：可能是字节口径（`check` 用 `payload.join("\n")` 不计末尾换行），也可能是 `unordered`/`skipped` 的归类。改为两者给出同一字节数（验收以该版本为准）。
3. `docs/spec.md` 对应段（原「方向未知则不搬」）改写；`compaction.md` 同步。

验收：一块无章旧轮（第六十七轮）+ 一块有章新轮（第八十一轮），`--keep-latest 1 --dry-run` → `move 1 blocks`，搬的是旧轮；把旧轮号改成大于有章块 → 仍 `may be newer`；有日期无轮次号的同理；三份真实台账副本上 `check --json.compaction.bytes` 等于 `--all-open` 预演的 move 字节；两章号以上台账的结果与 base 构建逐字相同。

### C2 #270 `--all-open --to-archive` 的批次汇总与 JSON 文档

改为：文本预演（与应用）在逐 id 明细后加一行 `batch: move <B> bytes in <R> runs from #a, #b…; kept <K> ids unchanged; skipped <S>`，与 `--json` 的 `items[]` 同源；`--json` 顶层加 `batch: {ids, runs, bytes, skipped}`。`compaction.md` 的 `--all-open` 段列出 `items[]` 字段（`id` / `order` / `orderReason` / `runs[]` / `kept[]` / `skipped[]`），写明「`runs` 为空 = 本次不动」，并给一个取「哪些 id 会动、多少字节」的 `jq` 例子（同 B5，用测试保证可执行）。单 id 的输出不变。

### C3 #267 append 前的预算与 W201 的出口

改为：
1. `limits FILE --id ID [--json]`：纯读模式（`limits` 本身是写动词，在 `cmdLimits` 里分叉；与 `--body-bytes`/`--body-lines`/`--clear`/`--dry-run`/`--if-unchanged` 合用 exit 2）。给该条正文的 `bytes` / `lines`（§A5 口径）、限额、剩余（可为负）。`--json` 为读视图形状 `{file, snapshot, id, bytes, lines, limits:{bytes,lines}, remaining:{bytes,lines}}`，不带 `nextCommand`；id 不存在 exit 1，信封 `{ok:false, code:1, command:"limits", id, error}`。
2. `body --append`（含 `--before`）、`new --body-file`、`body --body-file` 的预演与应用：若写后越过限额，W201 文案后接 `after <x> bytes / limit <y>, over by <z>; move older rounds out with: issuemd body FILE ID --to-archive --keep-latest 1 --dry-run`。`check` 里 W201 的提示语同样把 `move older evidence to a linked file` 改为指向 `--to-archive --keep-latest 1`。W201 仍是 advisory，不拦写入（与测试者判据 2 的第二种选项一致）。

验收：`limits --id` 的数字与 W201 一致；超限 append 预演含 `over by` 与可照抄的下一步，照做后 W201 消失；未超限 append 输出逐字不变。

## 横向要求

- 新码 W286、W287 都是 advisory：进 `STRICT_EXEMPT_WARNINGS`、`check-codes.md`、SKILL.md advisory 清单、`--help`。
- 新选项：`body --drop-block` 的闸门、`sync --blank-lines`、`limits --id`。usage 与 `docs/spec.md` §9 同步（守护测试）。
- 三份真实台账只读复测：SHA 前后不变；除 W286（新增、预期）与 C1 改变的 compaction 读数外，按码计数与 base 构建相同。差异逐条写进 rehearsal。

## 留给实现方

- `retry()` 的具体签名与 `CliResult.meta` 的字段布局；各 exit 4 出口归到哪个 `reason` 的边界情形（以上面的列表为准，拿不准的归 `ledger-changed` 并在 plan 里列出）。
- A4 共用 helper 的落点与覆盖到的写入路径清单（以测试证明每条路径在编辑点不留 2 连空）。
- A6 记录行在 frontmatter 里的精确位置（紧跟 `expunged` marker；没有 marker 时随 marker 一起写入）。
- C1 中 `check` compaction 读数与预演不一致的根因定位。

## D 组（本轮不实现，单独设计）

#277（外部整份写回覆盖 issuemd 写入，high-water 倒退导致编号复用）、#279（compact 绑整本快照，并发下成功率低）、#281（compact 崩溃后有写入，重试再发一帧）。在本轮会话中另行讨论，结论写入下一轮 spec。
