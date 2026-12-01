# 第三十五轮 B：整节删除、单块删除、priority/status 批量

日期：2026-12-01
状态：设计（初稿经独立 subagent 审阅后收窄；本版为实现版）
依据：`issuemd_dogfooding/issue-20261124.md` #159（整节）、#196（单块）、#198（批量调档）、#161/#177/#184（文档）。
上位设计：`2026-11-30-ledger-compaction-design.md`（已审阅的门槛清单）。

## 0. 审阅结论与收窄

初稿把「跨文件外移」（`section --move-to`、`body --move-evidence --archive-to`）放进本轮。独立审阅给出 4 个 blocker，全部落在两文件协议上：

- B1 指针里的日期进入 plan token，跨天重试必然 exit 4，而目标已发布、预演又拒绝已存在目标——半完成状态无法恢复；
- B2 只有哈希的 token 无法在源已是后态时验证「已完成」；
- B3 恢复路径跳过目标 fsync 与 lstat/nlink 检查，掉电可丢搬出的内容；
- B4 `lockedWrite` 只包住最终替换，`commit()` 门禁在锁外，普通竞争会在目标发布后让源提交失败、目标成孤儿。

此外还有 S2（PATH 字符与保留名）、S3（暂存 + `link(2)` 无覆盖发布）、S4（目标权限继承）、S9（显式 `--resume-plan`）、S10（平台 fsync 语义）、S13（逐阶段故障注入测试）。这些都是上位设计门槛要求、而初稿没有说明就收窄掉的。

**本轮决定**：跨文件外移**推迟**到下一轮，带上述清单重写。本轮只做**同文件**删除。导出走现有的 `issuemd read FILE <H2>`（逐字打印该节），用户先导出、核对，再删——两步都是单文件原子写或只读，不需要两文件协议：

```bash
issuemd read FILE "复核记录" > review.md     # 只读导出
issuemd section FILE "复核记录" --drop --dry-run   # 预演，给 snapshot
issuemd section FILE "复核记录" --drop --if-unchanged S
```

## 1. 共同原语：可证明的原始区间

删除作用于一个半开原始行区间 `[from, to)`，预演与应用由同一函数算出：

- **节**：可见 H2 行（`archiveMasks` 下不在围栏/注释/raw HTML 内）起，到下一条可见 H1/H2 之前。删除包含 H2 行本身。
- **块**：`labelBlocksIn` 给出的唯一可见标签块，从标签行到块内最后一个非空行（块内隐藏注释行随块删除）。

**拼接不变量**（实现后校验，失败 exit 3 不写）：

1. 候选 = `prefix + suffix`（块删除时，若删除点前后都是非空行则补一个空行；多余空行合并为一个）；`prefix` 与 `suffix` 按字节等于源中对应部分；
2. `suffix` 中每一行的可见性（`archiveMasks` 的 fenced/comments/rawHtml）与源中对应行相同；
3. 正文删除块后，正文与下一个 `### Issue` 之间仍恰好一个空行（复用 `insertBlock`/`removeLines` 口径）；
4. 文件 EOL/BOM/末尾换行沿用源。

**拒绝条件**（exit 码见 §5）：

- 区间内或边界上有：任何级别的 `Issue N:` 形标题、kept-body 归档标题或 marker、关闭备注帧、criteria 记录帧、`issuemd:` 受控注释（high-water、limits、guide、statuses、appendix:auto）；
- 区间起止落在围栏、注释或 raw HTML 内，或区间内有未闭合的上述容器；
- 节：核心节（`索引`/`已关闭`/`正文`/`附录`/`怎么用`/`状态口径`；附录的精简仍走 `prune`）、标题不唯一或不可见；
- 块：判据类标签（`isCriteriaLabel`、`关闭时判据`）、标签不唯一（列出行号，先改名）、标签不可见、块为空；块删除后判据指纹（`criteriaFingerprint`）或 W268 边界集合发生变化；
- **链接安全**（S7）：区间内有引用式链接定义 `[x]: …`、脚注 `[^n]` 或其定义、`{#id}` 属性、HTML 锚点 `<a id=`/`<a name=`，或区间外有指向区间内标题 slug 的 `](#…)`；
- **占号不变**（S5）：抽出 `allocationReservations(ledger)`（`new` 的保留集合：行/不可读行最大号、高水位、W225 引用表 span、关闭备注保留号、`reservedProseReferences`），删除前后集合必须相同，否则点名编号拒绝。

## 2. `section FILE "TITLE" --drop (--dry-run | --if-unchanged S)`（#159）

- 新增台账命令 `section`，目前只有 `--drop` 一种动作（下一轮会加 `--move-to`）。ADR-0006 增补一段说明：它只删台账里可证明安全的自定义 H2，走写门禁、占号、受控块与链接保护，不是通用 `rm`。
- **预演**：stdout 为源 diff；stderr 给 `section "TITLE": L<a>–L<b>, N lines, B bytes` 与 `snapshot: S`。若 guide 受控块或其他可见文字引用该标题，再加一行 `note: … refers to "TITLE" (L…); W203 will report it after the drop`。
- **应用必须带 `--if-unchanged S`**（缺省 exit 2：`section --drop deletes a section; preview with --dry-run, then pass --if-unchanged SNAPSHOT`）。快照不符 exit 4。
- 回执 `dropped section "TITLE" (N lines, B bytes)`；`--json` 信封带 `section: {title, lines, bytes}`。
- `section` 加入 `WRITE_COMMANDS`；非台账文件经 `unusableLedger` 拒绝。

## 3. `body FILE ID --drop-block LABEL [--dry-run] [--if-unchanged S]`（#196）

- 删除开放项正文里一个唯一可见的非判据标签块（§1），普通单文件写。`LABEL` 的拼写规则与 `--before`/`show --label` 相同（星号、尾冒号）；未命中时给 `did you mean` 与候选列表。
- 与 `--body-file`、`--append`、`--move-evidence`、`--drop-criteria` 互斥（exit 2）。
- 回执 `dropped **LABEL** (N lines, B bytes) from #ID`；不再附带 `--body-file` 路径的「removed non-empty block(s)… if this was accidental」警告（这是有意删除）。`--json` 信封带 `blocks: {removed: [{label, lines, bytes}]}`。
- `body --body-file --json` 同样在块集合变化时带 `blocks: {added: [label…], removed: [{label, lines, bytes}…]}`（文本回执不变）。

## 4. `priority` / `status` 多 id 一次写（#198）——已实现

- `issuemd priority FILE ID [ID…] VALUE`、`issuemd status FILE ID [ID…] STATUS`：一次候选、一次提交、一个 snapshot。每个 id 走单号检查；任一失败整批不写，逐条点名并以 `nothing written (k of n id(s) refused)` 收尾（有用法类失败时 exit 2，否则 exit 1）。已是目标值的 id 跳过并说明；全部已是目标值为 `(no changes)`。重复 id exit 2。
- 多 id 信封**恒用 `ids`、不用 `id`**，成功与失败都如此（S12）。
- 逗号写法提示分开传参；`rename` 多 id exit 2「one issue per write」；单号 `priority F 2 3`（忘写值）提示 `the last argument is the value`。

## 5. 退出码

| 情形 | 码 |
|---|---|
| 用法：缺 `--if-unchanged`、互斥选项、核心节、判据块、标签/标题不唯一或不存在、区间含 Issue 标题 | 2 |
| 结构：区间含归档/备注帧/受控注释、容器边界、链接安全、占号变化、拼接不变量失败、判据指纹变化 | 3 |
| 快照或并发冲突 | 4 |
| 节/块不存在 | 1（与 `show` 的未命中一致）|

## 6. 文档（#161、#177、#184）

- SKILL：写路径成本随文件大小线性增长（824 KiB 上单条 `body` 约 0.4–0.5 s）；多条正文用 `--from-manifest`（同一台账 10 条 0.74 s，串行 5.5 s）。
- SKILL：三个记笔记动词的差别写成一张表——`body --append`（复测证据；无标签时注入 `**复测记录**：`）、`narrow --note`（收窄判据时的复核；注入 `**复核记录**：日期`；逐行拒绝标题/注释，从第 2 行起拒绝内层标签）、`close --note`（关闭复核帧；内容进计数围栏原样保存，接受任何文本）。行为不改。
- SKILL：精简流程写成「`read` 导出 → `section --drop`」两步。

## 7. 推迟到下一轮（跨文件外移）

`section --move-to PATH` 与 `body --move-evidence LABEL --archive-to PATH` 按上位设计重写，必须解决：B1（指针不含日期，或 token 明文带日期）、B2（token 带前/后摘要，「已完成」可验证；后态但目标缺失 exit 4）、B3（恢复路径先 lstat/nlink/同目录检查，再 fsync 目标与目录，最后替换源）、B4（锁拆成 acquire/release，锁内完整重跑门禁后才发布目标）、S2（只接受同目录基名）、S3（暂存 → fsync → `link(2)` 无覆盖发布 → fsync 目录）、S4（继承台账权限）、S9（显式 `--resume-plan`）、S10（平台限制写明）、S13（逐阶段故障注入、并发发布、近真实多轮夹具）。

## 8. 验收

1. `section F 复核记录 --drop --dry-run` 打印行号范围、行数与字节；`--if-unchanged S` 后该节（含 H2）消失，`check` 0 error，文件字节下降；不带 `--if-unchanged` exit 2。
2. 含 `### Issue 12:` 的节 exit 2；核心节 exit 2；含归档、备注帧或受控注释的节 exit 3；以上都字节不变。
3. 节内 `| 99 | 未决 |` 形表使 99 被保留时，删除被拒绝（占号变化，exit 3）。
4. 被 guide 引用的节：预演点名引用；删除后出现 W203（advisory）。
5. `body F 2 --drop-block 根因` 删除该块，回执给出行数与字节，`--json` 带 `blocks.removed`；判据块、重复标签、`**星号**` 写法、未命中建议都有测试。
6. `priority`/`status` 批量（已实现）：一次写、一个 snapshot；坏 id 整批不写；信封恒为 `ids`。
7. 全量测试绿；三份真实台账只读，SHA 不变。
