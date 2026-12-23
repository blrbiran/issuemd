# 第 31 轮计划：只有一个伴档

规格：`docs/superpowers/specs/2026-12-24-round31-one-companion-design.md`。每步先写失败的测试，跑相关测试，提交一次。

1. **删除小节退役**（§2.4）。代码、选项、测试、技能文档。`retired-options.test.ts` 加四个选项。
2. **行帧与标记**（§3、§4.1、§4.5a）。`src/archived-row.ts`；帧种登记；依赖；`check`、`find`、取号、`adopt` 的读取方。
3. **新的 `expunge`**（§4.2、§4.3）。写入走 `frames` 分支；共用 kept body 外移函数。
4. **`show`、`reopen`、`sync --archive-lost`**（§4.4–4.6）。
5. **删除导出**（§2.2、§5）。旧标记读取移到 `legacy-exports.ts`；W291、E134、`--to`、`--relocate`、`--repair-export`、`--include-expunged` 删除；执行器的目标文件分支删除。
6. **`compact --closed-records`**（§2.2、§2.3）。内联 kept body、旧标记改写。
7. **文档**。spec、architecture、README（兼容承诺）、技能、CHANGELOG。
8. **独立代码评审**，修复；再跑全部门禁：类型检查、全量测试、win32 模拟、黄金语料、增长门禁、真实台账副本、0.1.0 与 rc.1 升级、打包安装。
9. **新用户试用**，不升版本号、不打 tag（用户 2026-12-24：稳定后再考虑发版），交接，合并，推送，核对 CI 每个作业。
