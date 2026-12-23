# 第二十八轮：退役旧归档写入口与 `check --json` 别名

用户已裁定（2026-12-23）：退役写入、保留读取；删除别名。0.2.0 未发布，公开面没有使用者。

## 1. 依据

- `2026-12-18-closed-record-design.md` 把旧动词的退役放在「迁移完成后的第二阶段」。2026-12-23 实测三份真实台账（只有台账文件）：`kind=criteria`、`kind=close-note`、`kind=body` 指针均为 0，内联条目记录为 0，W274 为 0；只剩 `kind=record` 与 `kind=evidence`。前提已满足。
- 同一件事现在有两套入口：逐部分外移（判据、复核、清单）与一次收拢（默认 `close`、`compact --closed-records`）。后者覆盖前者对附件（正文备份、条目记录、复核）的用途；不覆盖的部分见 §2「放弃的能力」。

## 2. 退役（删除，不留别名）

| 入口 | 替代 |
|---|---|
| `close ID --criteria-to-archive`、`--summary` | `compact --closed-records [--ids]` |
| `close --criteria-manifest PATH` | 同上 |
| `close ID --notes-to-archive --keep-latest N` | 同上 |
| `compact --criteria-manifest`、`compact --close-notes keep-latest=N` | 同上 |
| `sync --criteria-items`（含 `--confirm`、`--drop-record`、`--accept-flat`） | 不需要（见 §4） |
| 诊断 W274 | 无；该码不再使用，也不重新分配 |

- `body --to-archive --keep-latest` 的 `--keep-latest`、`prune --confirm`、`unlock --confirm`、`compact --bodies/--keep/--section/--closed-records` 不变。
- 退役选项按未知选项拒绝：exit 2，不写任何东西。不做专门的「已退役」提示，替代命令写在 CHANGELOG 升级说明。
- 放弃的能力，两项：
  - 把很长的判据**单元格文字**移出台账、换成短摘要（`--criteria-to-archive --summary`）。`compact --closed-records` 保留单元格。对带 `kind=record` 的行，该动词本来就回答「已在归档」、不做任何事；三份真实台账中凡有判据的已关闭行都带 record，所以对现有数据没有影响。要整条移走用 `expunge --to`。
  - 重新打开的项单独外移旧复核。它在下次关闭时随 record 一起外移。

## 3. 保留（读取与迁移）

- 读取 `kind=criteria`／`kind=close-note`／`kind=body` 指针、内联条目记录（v1/v2）、`（全文已外移）`／`（全文已丢失）` 单元格；`check` 的 W278、W279、E131；`sync --archive-lost`；`expunge`；`reopen`；`prune`；`close --criteria … --replace-archived-criteria`。
- `compact --closed-records` 迁移上述全部旧形式。
- 不支持归档写入的平台上，`close` 仍写内联条目记录。

## 4. 迁移不再要求人先修旧记录

`planCriteriaMove` 现在拒绝两种内联条目记录，并指向 `sync --criteria-items --drop-record`。出口随命令一起消失，改为：

- **过期记录**（指纹不等于当前单元格）：迁移时删除，并在报告里点名。与 `close --criteria` 更正单元格时的既有处理相同：过期记录从不被读取，留着只会在文字改回时复活。不搬进帧，因此不会顶掉有效的归档记录，也不会认领别的帧。覆盖并入行、空单元格、已外移单元格旁的残留。
- **未经证明的切分**（指纹有效）：读取现在就采用它，原样搬入帧，读取不变。
- 损坏或重复的记录（E131）仍跳过。

不变量：`compact --closed-records` 前后，同一已关闭项的 `criteriaItems`／`criteriaJoined`／判据文字相同；`collapseRecord` 直接比较，不同就跳过该号并说明。迁移后不留本号的旧附件，重跑是无变化。要更正条目边界：文字改了用 `close ID --criteria`；文字不变用 `reopen` 改判据后再关闭。

## 5. `check --json`

删除顶层 `errors`、`warnings`；只留 `diagnostics: {errors, warnings}`，与 `list`/`show`/`counts`/`find` 同形。`counts`、`strict`、`ok` 等不变。`CheckResult` 类型与 `api/issuemd.d.ts.snap` 同步。写命令回执的顶层 `warnings` 是另一份契约，不动。

## 6. 内部收敛

- `planCriteriaMove` 去掉 `summary`／`keepCell` 参数，只剩「保留单元格」一种；`planCloseNoteArchive` 去掉 `keepLatest`，只剩全部外移。
- `compact` 的意图与令牌只剩 section／evidence 两类；含已删意图的旧 v3 令牌不再是合法令牌，按用法错误拒绝（exit 2，不落盘），重新预演即可（实现审阅后改口径：令牌用完即弃，不为它保留旧种类）。
- 删除随之失去调用方的函数、快照打开方式、词表字段与帮助；不留空壳。

## 7. 测试与语料

- 只测旧写入口的测试删除；用旧入口搭台、实际测读取或迁移的测试改用退役前构建生成并冻结的台账／伴档成对字面夹具（`tests/fixtures/legacy-archive/`；中英文、各种摘要、v1/v2 记录、转义管道）。读取旧形式的覆盖不得减少。
- 新增契约：§2 每个选项被拒且零写入；§4 两种记录迁移前后读取相同，含「已有归档条目 + 过期内联记录」「孤帧与过期记录同项」「已外移单元格 + 残留记录」；任何帮助与诊断文字不含退役选项；§5 字段形状。
- 依赖本机冻结构建（`.superpowers/sdd/round73-base`、`round72-base`、`round75-base`）的比较测试删除：CI 从不运行，且旧入口退役后基线本身不再是目标。独有的行为改写为字面断言。
- 黄金：argv（或其令牌来源预演）含退役选项的用例删除；其余差异逐例归类，只允许「去掉别名」「去掉 W274」「帮助与建议文字」三类。`inputs` 只清理无人引用的部分。

## 8. 不做

- 不改 evidence／section 外移；不删旧格式解析；不升级依赖；不新增导出丢失登记命令。

## 9. 规格审阅处置（独立审阅，2 Blocker／4 Important／5 Minor，全部接受）

- B1、B2：过期记录改为删除，不再搬入或认领帧（§4），并加读取相等的比较。
- I1：已外移单元格旁的残留记录同样删除；不再重复报 `migrated`。
- I2：§1、§2 写明长单元格外移是放弃的能力，提交拆开，便于单独回退；向用户更正裁定时的说法。
- I3：`drop.ts` 等处的建议改为 `compact --closed-records`，开放项改说「关闭时随之外移」；加「不出现退役选项」的测试。
- I4：夹具用旧构建生成的字面字节。
- Minor：`refactor-probe.mjs` 兼容新旧两种形状；补 round72 基线；`retirements.json` 改指；`find` 命中范围随内容位置变化，不在不变量内；随之失去调用方的函数一并删除。

## 10. 实现审阅处置（独立审阅，0 Blocker／3 Important／7 Minor）

1. 合并行（并入）的有效条目记录拒绝迁移：接受。去掉 `planCriteriaMove` 的合并行拒绝，照常归档；新版默认 `close` 也因此不再把这种行留成旧形态。
2. 迁移后 W278 消失：接受。关闭记录不含判据帧而单元格仍写着“已外移”时，`checkRecordFrames` 继续报 W278；附录里还留着条目记录的，跳过不丢弃（可能是唯一副本）。
3. `claimableFrame` 无有效测试：接受。补三条测试，停用认领、去掉单元格比较、去掉条目比较各有一条会失败。显式记录（v2）比较这一项仍没有单独的测试。
4. 旧令牌退出码：改规格（§6），不加代码。
5. 共享行、区间行静默略过：接受。`skipped` 点名并给 `split` 命令，`--ids` 的拒绝同样给出。
6. 帮助文本、`docs/spec.md`、CHANGELOG 旧说法与多余导出：全部改正。
7. 其余无失败测试的守卫：合并行拒绝已删；`planCloseNoteArchive` 内的未标注指针拒绝被上游挡住，留作不变量；`planOnLegacyForm` 的说明行未补测试。
