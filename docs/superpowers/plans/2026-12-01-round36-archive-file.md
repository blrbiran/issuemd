# 第三十六轮 A 实现计划：外置归档文件

Spec：`docs/superpowers/specs/2026-12-01-round36-archive-file-design.md`（由 scratchpad `spec-A-sidecar.md` 第二版落盘，含 §16 审阅修订）。
分支：`feat/round36-archive-file`，从批次 1 合入后的 `main` 切出。
前置：批次 1 已合入。要用到的是 `withLedgerLock` 拆分、锁内容（pid/host/startedAt/token）、`issuemd unlock`、W276，以及单文件写的目录 fsync。如果批次 1 没有把目录 fsync 带上，就在本计划 T0 补上。

**流程**：

- 每个任务都走 TDD：先写失败测试，确认失败原因，再实现。
- 每个任务结束时跑 `npm run typecheck` 和 `TZ=UTC npm test`，全绿后再提交。
- 下面的顺序能保证每个任务提交后测试仍是绿的：新原语先以独立模块落地，再逐个接入动词；会改变现有行为的那一步（T5）在同一个提交里更新受影响的旧测试。

测试约定：

- 同进程测试用 `run()`（见 `src/round35-drop.test.ts`）。
- SIGKILL 故障测试必须跑子进程：`node .dist-test/src/cli.js`，路径取自 `tests/built.ts`。
- 临时目录用 `mkdtempSync`。macOS 卷不区分大小写，夹具文件名不要只靠大小写区分。

---

## T0 字节写原语与目录 fsync（`src/io.ts`）

- **新增**：
  - `writeBufferAtomically(path, data: Buffer, expectedSha: string | "absent", mode?: number): {ok:true} | {ok:false; stale:true}`
    - tmp 用 `wx 0o600` 创建；
    - 已有文件时 `fchmod` 继承其 mode，新建时用传入的 `mode`；
    - `fsync(tmp)`；
    - rename 前再读一次目标字节并比对 sha；
    - rename，然后 `fsyncDir`。
  - `fsyncDir(dir): {durable: boolean; code?: string}`：EINVAL / ENOTSUP / EISDIR 时返回 `durable:false`，不抛异常。
  - `readBytesNoFollow(path): {raw: Buffer; stat} | undefined`：
    - 用 `O_RDONLY|O_NOFOLLOW|O_NONBLOCK` 打开；
    - `fstat` 要求普通文件，且 dev/ino 与 `lstat` 一致；
    - 文件不存在（ENOENT）返回 `undefined`。
- **测试** `src/io-buffer.test.ts`：
  - 字节逐字保留（含非 UTF-8 也原样写）；
  - mode 继承；
  - sha 不符返回 stale，tmp 不残留；
  - 符号链接和 FIFO 被拒（FIFO 不阻塞）；
  - `fsyncDir` 在普通目录上返回 `durable:true`。

## T1 归档文件模型（新文件 `src/archive-file.ts`，只写纯函数）

- **导出**：
  - `archiveNameFor(dir, ledgerBase, entries: Dirent[], ledgerIno)` → `{name} | {refusal, code}`：按 ino 找到真实名，去掉 `.md` 后加 `.archive.md`；先 NFC 再大小写折叠，发现歧义时返回 refusal；检查保留名。
  - `ARCHIVE_HEADER(ledgerName)`：生成两行归属头。`ledger=` 的值做校验：含 `-->`、换行或控制字符一律拒绝。
  - `serializeArchiveFrame({kind:"body", key, date, payload: string[]})` → `string[]`：波浪线围栏，`sha256` 按 spec §2 计算。
  - `parseArchive(raw: Buffer)` → `{ ledger?, frames: Frame[], problems: Problem[], tornTail?: number, encoding: "ok" | "bom" | "crlf" | "invalid-utf8" }`：
    - 只按 LF 切行；
    - 按 `(kind, key, sha)` 去重，重复帧计入 `duplicates`；
    - 未知 `kind` 保留但不解释。
  - `findFrame(archive, kind, key, shaPrefix)` → `{frame} | {missing} | {ambiguous}`。
  - `payloadSha(payload)`。
- **测试** `src/archive-file.test.ts`：
  - 帧往返：包括载荷含 `~~~~` 的情况；空载荷 throw；
  - 计数不符、end 标记缺失、尾部撕裂（返回撕裂起始行号）、中间畸形帧；
  - BOM / CRLF / 非法 UTF-8 各一例；
  - 去重；
  - 名字推导：真实名是 `Issue-X.md`、传入的是 `issue-x.md` 时，推导出 `Issue-X.archive.md`；
  - 目录里已有只差大小写的 `issue-x.Archive.md` → 歧义；
  - NFD 文件名 → 歧义；
  - 保留名；
  - 归属头缺失或不属于本台账。

## T2 台账指针（`src/ledger-edit.ts` + `src/ledger.ts`）

- **`ledger.ts`**：
  - `ARCHIVED_POINTER = /^<!-- issuemd:archived kind=(body) key=([1-9]\d*[a-z]?) sha256=([0-9a-f]{16}) -->$/`
  - `archivedPointers(ledger)` → `{id, sha16, line}[]`：只认 `## 附录` 内可见的行，fenced / comment / raw HTML 里的不算。
- **`ledger-edit.ts`**：`setArchivedPointer(lines, ledger, id, sha16)` 与 `removeArchivedPointer(lines, ledger, id)`：
  - 指针块放在附录开头（`APPENDIX_AUTO` 之后），按 `compareIds` 排序；
  - 同一 id 已有指针时替换；
  - 没有附录时，按 keep-body 的方式新建 `## 附录` + `APPENDIX_AUTO`；
  - 指针块与其后内容之间恰好一个空行。
- **测试** `src/archive-pointer.test.ts`：插入、替换、删除、排序（`2` < `2a` < `10`）；附录里已有 kept-body 和 close-note 时它们的字节不变；没有附录时新建附录；fenced 里的伪指针不算。
- 这一步还不接入任何动词。现有 `check` 会把指针当成普通注释，没有新的诊断，所以测试保持全绿。

## T3 写入原语（`src/archive-file.ts` 的 `publishFrames`，加上 `src/cli.ts` 的锁内编排）

- **`src/archive-file.ts`**：
  - `prepareArchive(ledgerPath)` 在锁外运行，返回 `{name, path, raw?, parsed?, ledgerNlinkOk, refusal?}`：
    - 检查台账 `nlink === 1`；
    - 用 `readBytesNoFollow` 读归档文件，要求 `nlink === 1` 且与台账同 dev；
    - 识别 spec §4 的 `nlink === 2` 可恢复形态：另一个名字是同目录、同 dev/ino 的 `.issuemd-*.tmp`。判断方法是扫描目录项并 `lstat` 对比 ino。
  - `publishFrames(prepared, frames, ledgerMode, fault)` 在锁内运行：
    - 字节重读比对；
    - 三种分支：新建（tmp → link → unlink → `fsyncDir`）、追加（`writeBufferAtomically`）、复用（`open` → `fstat` 校验身份 → `fsync(fd)` → `fsyncDir`）；
    - `nlink === 2` 恢复；
    - 回读验证；
    - 返回 `{appended, created, durable, refusal?, code?}`。
  - `faultPoint(stage)`：当 `process.env.ISSUEMD_TEST_FAULT === stage` 时执行 `process.kill(process.pid, "SIGKILL")`。
- **`src/cli.ts`**：新增 `commitWithArchive(file, loaded, before, candidate, dryRun, frames, opts)`，组合 `commit` 的门禁与 `publishFrames`：
  - 门禁部分复用 `commit` 的检查。做法是把 `commit` 里「锁外门禁」抽成 `gateCandidate(...)` 返回 `{content, introducedWarnings, report} | CliResult`；`commit` 自己改为调用它，行为不变。这一步先单独提交，全量测试保持绿。
  - 然后 `withLedgerLock(path, () => { 重读台账字节并比 sha; publishFrames; writeAtomically(ledger); fsyncDir })`。
  - `--dry-run` 时额外输出归档文件 diff（只含新增尾部）。
- **测试** `src/archive-publish.test.ts`（同进程，直接调用 `publishFrames`）：
  - 新建、追加、复用三个分支；
  - 复用路径确实执行了 fsync：注入一个可观察的 fs 钩子，或改为断言回读通过、并检查 `durable` 字段；
  - `nlink === 2` 恢复后 tmp 被删除；
  - 其他 `nlink > 1` 情形 → refusal 3；
  - 符号链接 / FIFO / 跨 dev → 3；
  - 锁外读取后归档字节被改 → 4；
  - 尾部撕裂时追加 → 3；中间有畸形帧时追加成功，并给出 note；
  - 只读归档文件 → 2；
  - `linkSync` 返回 EPERM（用钩子模拟）→ 2，且 tmp 已清理；
  - BOM / CRLF 的归档文件 → 3。
- 本任务不改任何动词的行为。

## T4 平台、版本错位与「归档文件当台账」的拒绝（`src/cli.ts` 的 `openLedger`）

- `openLedger` / 只读入口：文件以归档归属头开头时 exit 2，并点名对应的台账。
- 抽出 `archiveWritesSupported()`：`process.platform === "win32"` 时返回 false。
- **测试** `src/archive-guards.test.ts`：
  - `list`、`check`、`close` 对 `x.archive.md` 都 exit 2；
  - `check -` 不触发归档逻辑；
  - win32 分支由单测覆盖：通过参数注入 platform。

## T5 close 默认备份（行为变化；同一提交里更新旧测试）

- **`cmdClose`**：在第三十五轮 D1 的散文判定处，如果正文有散文、且既没带 `--keep-body` 也没带 `--drop-body`：
  1. 检查 `archiveWritesSupported()`，并用 `prepareArchive` 检查归档文件可用。不可用时，退出码同该情形，并给出原因与 `--keep-body` / `--drop-body` 两个出口，不回退为删除。
  2. 载荷 = `bodyText.slice(1)`（与 v3 kept-body 同一口径），用 `serializeArchiveFrame` 生成帧。
  3. 台账候选 = 删除正文块，并用 `setArchivedPointer` 写入或替换该 id 的指针。
  4. 计算 `freedIds(before, after)`，非空时加一行 note。
  5. 调用 `commitWithArchive`。
- **回执与 `--json`**：
  - 回执：`#N body backed up to <name> (L lines, B bytes, sha256 <8>); reopen restores it`；新建归档文件时加 `note: created <name> — commit it together with the ledger`；`durable === false` 时加持久性说明。
  - `--json` 新增 `archive{file, kind, key, sha256, lines, bytes, appended, created, durable}`。
- **已关闭项的 sameState 路径**：如果该 id 有指针，用 `findFrame` 核对帧存在。缺失或有歧义时 exit 3，原因与 W278 相同。
- **陈旧指针**：开放 id 上残留的指针，在 close 写入新指针时被替换（由 `setArchivedPointer` 完成）。
- **测试** `src/round36-close-archive.test.ts`：
  - 有散文时默认 close：rc 0；正文从台账删除；归档文件内容 = 归属头 + 帧，帧 sha 与载荷一致；附录指针正确；回执与 `--json` 字段齐全；首次 `created: true`。
  - 再关另一个 id：追加第二帧，旧字节是新文件的前缀。
  - `--keep-body` / `--drop-body` 不产生归档文件、不写指针。
  - 纯骨架正文 close 不产生归档文件。
  - 归档文件尾部撕裂：默认 close exit 3，字节不变；`--drop-body` 仍可关闭。
  - 有指针但归档文件缺失：exit 3，不新建归档文件。
  - 台账 nlink > 1：exit 3。
  - `--dry-run`：输出两段 diff，台账与归档文件都不写。
  - `--note` 与默认备份同时使用：note 帧和归档帧都写入，note 的 plan 规则不变。
  - 释放编号的 note。
  - sameState 路径在帧缺失时 exit 3。
- **旧测试更新**：第三十五轮断言「有散文、不带 flag → exit 2」的用例（`src/round35-close.test.ts` 等，用 `grep -rn "drop-body (delete it" src` 定位）改为断言备份成功，或改为显式传 flag。逐个确认改的是原意图，不是在掩盖回归。D1 的拒绝分支仍保留给「归档文件不可用」的情形，相关断言随之迁移过去。

## T6 reopen 从帧恢复（先重构，再加新路径；分两次提交）

- **T6a 重构**（行为不变）：把 `cli.ts:2910-2921`（追加 `关闭时判据`）和 `3020-3035`（恢复后的载荷逐行校验）抽成 `restoreArchivedBody(row, payload, criterionEvidence)` 与 `verifyRestoredPayload(...)`。全量测试保持绿。
- **T6b 新路径**：按 spec §7 的四步顺序实现：
  - kept-body 与指针同时存在 → 3；
  - 只有 kept-body → 原路径；
  - 只有指针 → 用 `findFrame` 取帧，恢复正文，删除指针行；
  - 都没有 → 骨架。
  - 新增 `reopen --skeleton`：仅在指针所指的帧不可用时允许，删除指针并用骨架重开，回执说明原因。其他情况带 `--skeleton` 一律 exit 2。
- **测试** `src/round36-reopen-archive.test.ts`：
  - 四步顺序各一例；
  - 关→开→改正文→关→开，恢复的是最新一帧；归档文件里有两帧；
  - `--drop-body` 关闭后 reopen 得到骨架；
  - 帧缺失 → 3，用 `--skeleton` 可以重开；
  - 同一 id 两条指针 → 3；
  - 默认 close → reopen 后正文块逐行相同（覆盖 CRLF 台账、末尾 issue、正文含 fenced 代码）；
  - `关闭时判据` 追加规则与 kept-body 路径一致。

## T7 check 的 W277 / W278（`src/ledger-check.ts`，归档读取放在 `src/archive-file.ts`）

- `checkLedger` 增加可选参数 `archive?: {name, raw?, readError?}`。CLI 的 `check` 路径传入它；`check -`、`commit` 的内存检查不传，这样写门禁不受归档文件影响。
- **W277**：`parseArchive` 报出的 problems、tornTail、encoding 问题，归属头缺失或不符，名字歧义。
- **W278**：指针所指的帧缺失或有歧义；归档文件缺失或不可读；指针挂在开放 id 或不存在的 id 上；同一 id 多条指针；指针与 kept-body 归档并存。
- 两个码都不进入 `STRICT_EXEMPT_WARNINGS`，所以 `--strict` 会失败。同步更新 `check --help` 的 advisory 列表（批次 1 的 #207 测试会校验它）以及 spec 的诊断表。
- `check --json.size.archiveFile{name, bytes, frames}`。
- `list` / `show` / `counts` 的 check note 不变，它们不读归档文件。
- **测试** `src/round36-check-archive.test.ts`：W277、W278 每个分支一例；`--strict` 退出码 3；帧去重后给 note，不报 W277；`size.archiveFile`。

## T8 find 检索归档帧（`src/ledger-search.ts`）

- `findLedgerText` 增加可选参数 `archive?: {name, frames}`；CLI 的 `find` 读取归档文件后传入。
- 命中项为 `{where: "archive-file", id: frame.key, kind, file: name, line, column}`，`line` 是归档文件里的行号。文本输出格式：`<name>:L<n> #<id> archive-file <text>`。
- `scope` 新增 `archiveFrames` 与 `archiveFileSkipped`；归档文件存在但读不了时 `complete: false`。
- **测试** `src/round36-find-archive.test.ts`：默认 close 后 `find` 命中帧内文字；`scope` 计数；读不了时 `complete: false`；kept-body 与正文的已有命中不变。

## T9 `prune FILE ID --to-archive`

- **`cmdPrune`**：接受 `--to-archive`，门禁不变（`--dry-run` / `--confirm --if-unchanged`）。
  - 用 `prunableArchive` 定位归档，载荷按 spec §2 取：v2/v3 取 payload，legacy 取 reopen 恢复的那些行。
  - 候选 = 删除归档块（沿用现有分隔空行规则），再 `setArchivedPointer`。
  - `freedIds` 非空 → 3。
  - 调用 `commitWithArchive`。
- **普通 `prune`**：目标 id 只有指针时 exit 2，文案见 spec §8。
- **测试** `src/round36-prune-archive.test.ts`：
  - v3、v2、legacy 各一例：迁出后 reopen 得到的正文与迁出前直接 reopen 的结果逐字节相同（两份副本对照）；
  - 重复执行时帧被复用：第二次运行在指针已存在时给出 `(no changes)`；
  - 释放编号 → 3；
  - 尾部撕裂 → 3；
  - 只有指针时普通 prune → 2；
  - 错误快照 → 4。

## T10 SIGKILL 故障矩阵与并发（`tests/archive-crash.test.ts`）

- 对 spec §13 列出的 8 个阶段逐一测试：
  1. 子进程以 `ISSUEMD_TEST_FAULT=<stage>` 运行 `close FILE 1 --criteria-from-body`，等它被 SIGKILL；
  2. 断言磁盘状态：台账字节、归档文件字节或不存在、tmp 是否存在、`nlink`、锁文件是否存在；
  3. 锁存在时执行 `unlock FILE --confirm`，断言 rc 0（pid 已死、同主机；年龄阈值由测试用 `ISSUEMD_TEST_LOCK_AGE_MS=0` 覆盖，该变量在批次 1 的 `unlock` 中提供或在此补上）；
  4. 重跑同一命令，断言 rc 0；
  5. 最终台账与归档文件的字节，与无故障的一次运行（另一份副本，日期固定）完全相同，归档文件里只有 1 帧。
- 对 `prune --to-archive` 抽 3 个阶段（`linked`、`archive-renamed`、`ledger-renamed`）重复上面的流程。
- **并发**：两个子进程同时 close 不同 id，断言结果集合为一个 rc 0、一个 rc 4；rc 4 的那个重跑后 rc 0，最终两帧两指针。同一 id 并发：一个 rc 0，一个 rc 4，重跑得到 `(no changes)`。
- **跨天**：重试前修改已有帧的 `date=`，帧仍被复用。日期的伪造方式是直接改字节，sha 不涉及 date。

## T11 文档、guide、adopt

- **guide 受控块、TEMPLATE、`adopt`、`sync --guide`**：关闭行改回 `issuemd close FILE ID --criteria-from-body`。golden 文件与 adopt 的字节对照测试回到第三十四轮的输出，用 `tests/fixtures.test.ts` 中的对照来断言。
- **ADR-0003**：再修订（默认先备份再删除；`--keep-body` 与 `--drop-body` 是显式选择）。**ADR-0006**：增补「归档文件是台账的附属件，不是通用的多文件能力」。
- **`docs/spec.md`**：
  - 归档文件章节：名字、归属头、帧格式、指针、写入顺序、故障与恢复、平台说明；
  - W277 / W278；
  - close、reopen、prune、find、check 的字段与退出码。
- **SKILL**：
  - close 一节改为新默认；
  - 加一句「把 `<stem>.archive.md` 与台账一起提交；不要手改帧；不要为它配置 `merge=union`」；
  - 加 `prune --to-archive` 的用法；
  - W277 / W278 的处理方式。
- **`--help`**：`close` 的说明加上默认备份；`prune` 加 `--to-archive`；`reopen` 加 `--skeleton`。
- **测试**：help / SKILL / `STRICT_EXEMPT_WARNINGS` 的一致性测试（批次 1 #207 的扩展）保持绿。

## T12 收尾

1. 全量 `npm run typecheck`、`TZ=UTC npm test`、`npm run build`。
2. **真实台账演练**（cafe、orca、dogfood 的 scratch 副本，原件只读，前后核对 SHA）：
   - 每份取 5 条有散文的开放项默认 close，再全部 reopen，正文块逐行相同；
   - 归档文件帧数为 5，`check` 没有新增 W277/W278；
   - 对附录中的 kept-body 逐条做 `prune --to-archive --dry-run`，统计台账净减少的字节。
3. **独立只读复审**：重点看 §4 的写入顺序、故障表与 T10 的覆盖是否一一对应。
4. ff 合入 `main`，`npm run build`，删除分支；更新 handoff（有意行为变化：close 默认备份、多出一个文件、adopt 回到第三十四轮字节；新增 W277/W278、`--skeleton`、`prune --to-archive`）。push 由用户执行。

## 依赖与风险

- T3 抽出的 `gateCandidate` 牵动 `commit` 的全部调用方。要单独提交，提交前跑全量测试。
- T5 改变默认行为，涉及的旧测试数量未知（第三十五轮约有 245 处显式加了 `--drop-body`，它们不受影响；受影响的只是断言「exit 2 + Choose」的用例）。动手前先用 grep 统计。
- T10 依赖批次 1 的 `unlock` 支持测试用的年龄阈值覆盖。如果批次 1 没有提供，就在 T10 加 `ISSUEMD_TEST_LOCK_AGE_MS`（只在测试环境变量存在时生效）。
- **故障钩子随包发布**：由环境变量控制，只能让进程提前终止，不能伪造成功。按 spec Q6 的裁定接受，并在 SKILL / spec 里写明。

## 二审后的计划修订（优先于上文）

- **T0b（新增，放在 T3 之前，行为不变，单独提交）**：
  - 把 `lockedWrite` 拆成 `withLedgerLock(path, fn)`（加锁 / 释放 + `fn` 在锁内执行），`lockedWrite` 改为调用它；
  - 单文件写在 rename 后补 `fsyncDir`，失败不改退出码；
  - 全量测试保持绿。
- **T3 复用路径的测试**：必须用可观察的 fs 钩子（例如 `archive-file.ts` 导出的 `__fsyncCalls` 计数，或依赖注入的 fs 适配器）断言复用分支确实调用了 `fsync(file)` 与 `fsync(dir)`。只看回读或 `durable` 不够：删掉 fsync 这类测试照样通过。
- **T5 与 T6 的顺序**：先做 T6a（重构）与 T6b（从帧恢复；测试用 `publishFrames` + `setArchivedPointer` 直接造帧和指针），再做 T5。这样任何一个中间提交都不会出现「默认 close 了，reopen 却只得到骨架」。
- **N1**：T5 的 close 在所有路径上先删除该 id 已有的指针。测试覆盖「陈旧指针 + `--drop-body`」「陈旧指针 + `--keep-body`」两种情形。
- **T10**：
  - 准备三种夹具：归档文件不存在（新建路径）、已存在（追加路径）、帧已存在（复用路径），每种都跑相应阶段的 SIGKILL。复用路径要在「帧已在、台账 rename 之前」被杀。
  - 两次运行都设 `ISSUEMD_TEST_DATE=2026-12-01`，日期固定。
  - 并发测试接受 `{0,4}` 或 `{0,0}`，最终状态都必须是两帧两指针。要强制重叠，可以用钩子 `ISSUEMD_TEST_HOLD_LOCK_MS`。
- **钩子统一**：所有 `ISSUEMD_TEST_*` 只在 `ISSUEMD_TEST_HOOKS=1` 时生效，并写进 spec 与 SKILL 的「测试钩子」说明。
- **T1 名字歧义测试**：用合成的 `Dirent` 列表测；真实文件系统只保留一例大小写冲突的测试（macOS 上 NFC 与 NFD 的文件名不能在同一目录里并存）。
- **T0 追加测试**：`writeBufferAtomically` 在 sha 比对之后、rename 之前目标被改时，返回 stale，且不残留 tmp。
