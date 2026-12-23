# 第二十八轮：退役旧归档写入口与 `check --json` 别名

用户已裁定（2026-12-23）：退役写入、保留读取；删除别名。0.2.0 未发布，公开面没有使用者。

## 1. 依据

- `2026-12-18-closed-record-design.md` 把旧动词的退役放在「迁移完成后的第二阶段」。2026-12-23 实测三份真实台账（只有台账文件）：`kind=criteria`、`kind=close-note`、`kind=body` 指针均为 0，内联条目记录为 0，W274 为 0；只剩 `kind=record` 与 `kind=evidence`。前提已满足。
- 同一件事现在有两套入口：逐部分外移（判据、复核、清单）与一次收拢（默认 `close`、`compact --closed-records`）。后者覆盖前者对已关闭项的全部用途。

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
- 放弃的能力：开放项（重新打开后）单独外移旧复核。它在下次关闭时随 record 一起外移。

## 3. 保留（读取与迁移）

- 读取 `kind=criteria`／`kind=close-note`／`kind=body` 指针、内联条目记录（v1/v2）、`（全文已外移）`／`（全文已丢失）` 单元格；`check` 的 W278、W279、E131；`sync --archive-lost`；`expunge`；`reopen`；`prune`；`close --criteria … --replace-archived-criteria`。
- `compact --closed-records` 迁移上述全部旧形式。
- 不支持归档写入的平台上，`close` 仍写内联条目记录。

## 4. 迁移不再要求人先修旧记录

`planCriteriaMove` 现在拒绝两种记录，并指向 `sync --criteria-items --drop-record`：指纹过期的，以及与未经证明的切分一致的。出口随命令一起消失，所以改为原样迁移：

- 过期记录：读取本来就按指纹忽略它。帧载荷为「单元格 + 空行 + 记录原文」，`criteriaFramePayload` 同样按指纹忽略，所以 `criteriaItems` 前后相同。
- 未经证明的切分：读取现在就采用这条记录；原样搬入后仍采用，前后相同。
- 损坏或重复的记录（E131）仍拒绝。

不变量：任何一行在 `compact --closed-records` 前后的 `show --json` 判据字段相同，记录原文逐字保留在帧里。要更正条目边界：改了文字用 `close ID --criteria`；文字不变用 `reopen` 后改判据再关闭。

## 5. `check --json`

删除顶层 `errors`、`warnings`；只留 `diagnostics: {errors, warnings}`，与 `list`/`show`/`counts`/`find` 同形。`counts`、`strict`、`ok` 等不变。`CheckResult` 类型与 `api/issuemd.d.ts.snap` 同步。写命令回执的顶层 `warnings` 是另一份契约，不动。

## 6. 内部收敛

- `planCriteriaMove` 去掉 `summary`／`keepCell` 参数，只剩「保留单元格」一种；`planCloseNoteArchive` 去掉 `keepLatest`，只剩全部外移。
- `compact` 的意图与令牌只剩 section／evidence 两类；旧令牌按 `plan-changed` 拒绝（exit 4），重新预演即可。
- 删除随之失去调用方的函数、快照打开方式、词表字段与帮助；不留空壳。

## 7. 测试与语料

- 只测旧写入口的测试删除；用旧入口搭台、实际测读取或迁移的测试改用 `tests/legacy-archive.ts`（用保留的底层原语写出旧形式）。读取旧形式的覆盖不得减少。
- 新增契约：§2 每个选项被拒且零写入；§4 两种记录迁移前后读取相同；§5 字段形状。
- 依赖本机冻结构建（`.superpowers/sdd/round73-base`、`round75-base`）的比较测试删除：CI 从不运行，且旧入口退役后基线本身不再是目标。独有的行为改写为字面断言。
- 黄金：argv（或其令牌来源预演）含退役选项的用例删除；其余差异逐例归类，只允许「去掉别名」「去掉 W274」「帮助与建议文字」三类。`inputs` 只清理无人引用的部分。

## 8. 不做

- 不改 evidence／section 外移；不删旧格式解析；不升级依赖；不新增导出丢失登记命令。
