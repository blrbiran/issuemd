// Round 74 final review: the round-73 base build's sessions for the
// executor branch pins in src/write/executor.test.ts (executor-merge-
// assessment.md R1-R4), keyed by test name, so those tests run without the
// frozen build (CI, a fresh clone). HEAD printed the same.
//
// Generated, never edited by hand. With .superpowers/sdd/round73-base/build
// present:
//   ISSUEMD_RECORD_BASE_PINS=/tmp/pins.jsonl TZ=UTC bun test tests/write/write-executor.test.ts
// appends one {"<test name>": <session>} line per pinned test (and checks
// HEAD's session equals the base build's); this file is
//   `export const BASE_PINS: Record<string, unknown[]> = ` + the merged lines
//   as JSON.stringify(pins, null, 2) + ";"
// Paths are normalized to $DIR, ledger identities to <ID>, tokens' path-bound
// parts to <PLAN>/<PLAN3>/<OP> (normalize/normalizeOp in that test file).
export const BASE_PINS: Record<string, unknown[]> = {
  "ledger-only (status): a hard-linked ledger whose directory fsync fails; the notes come in the base build's order": [
    {
      "code": 0,
      "stdout": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -36,7 +36,7 @@\n \n | # | 状态 | P | 摘要 |\n |---|---|---|---|\n-| 2 | 未决 | P1 | 侧栏宽度不可调 |\n+| 2 | 观察 | P1 | 侧栏宽度不可调 |\n | 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n | 4 | 观察 | P3 | 长列表滚动掉帧 |\n \n",
      "stderr": "snapshot: 9982ff0f21b60ba4 (apply this reviewed operation: add --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd status $DIR/x.md 2 '观察' --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -36,7 +36,7 @@\n \n | # | 状态 | P | 摘要 |\n |---|---|---|---|\n-| 2 | 未决 | P1 | 侧栏宽度不可调 |\n+| 2 | 观察 | P1 | 侧栏宽度不可调 |\n | 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n | 4 | 观察 | P3 | 长列表滚动掉帧 |\n \n",
        "receipt": "preview: #2 status 未决 → 观察",
        "warnings": [],
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd status $DIR/x.md 2 '观察' --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 0,
      "stdout": "",
      "stderr": "wrote $DIR/x.md #2 status 未决 → 观察 (snapshot d6fd316dddbb7437)\nwarning: '$DIR/x.md' had 1 other hard link(s); they still show the old content (an atomic write replaces the file). Use one path, or a symlink, for a shared ledger.\nnote: written; durability not confirmed (directory fsync: EINVAL)\n",
      "meta": {
        "dryRun": false,
        "snapshot": "d6fd316dddbb7437",
        "snapshotBefore": "9982ff0f21b60ba4",
        "receipt": "#2 status 未决 → 观察",
        "warnings": []
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 观察 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "before-ledger target (expunge --to): a hard-linked ledger whose directory fsync fails; the notes come in the base build's order": [
    {
      "code": 0,
      "stdout": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -2,6 +2,9 @@\n \n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+<!-- issuemd:high-water: 20 -->\n+<!-- issuemd:expunged: 1 -->\n+<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n \n ## 怎么用\n \n@@ -44,7 +47,6 @@\n \n | # | 状态 | P | 摘要 | 判据 |\n |---|---|---|---|---|\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n--- /dev/null\n+++ b/$DIR/gone.md\n@@ -0,0 +1,5 @@\n+# Expunged rows from x.md\n+\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
      "stderr": "preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  records the destination relative to the ledger's directory\nsnapshot: 9982ff0f21b60ba4 (apply this reviewed operation: add --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd expunge $DIR/x.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -2,6 +2,9 @@\n \n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+<!-- issuemd:high-water: 20 -->\n+<!-- issuemd:expunged: 1 -->\n+<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n \n ## 怎么用\n \n@@ -44,7 +47,6 @@\n \n | # | 状态 | P | 摘要 | 判据 |\n |---|---|---|---|---|\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n--- /dev/null\n+++ b/$DIR/gone.md\n@@ -0,0 +1,5 @@\n+# Expunged rows from x.md\n+\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
        "receipt": "preview: expunged #1 → $DIR/gone.md (destination recorded in issuemd:expunged-to)",
        "report": "preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  records the destination relative to the ledger's directory\n",
        "warnings": [],
        "ids": [
          "1"
        ],
        "extra": {
          "expunged": [
            "1"
          ],
          "attachments": [],
          "target": {
            "file": "$DIR/gone.md",
            "appendedRows": 1,
            "appendedAttachments": 0,
            "created": true
          }
        },
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd expunge $DIR/x.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 0,
      "stdout": "",
      "stderr": "expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  recorded the destination relative to the ledger's directory\nwrote $DIR/x.md expunged #1 → $DIR/gone.md (destination recorded in issuemd:expunged-to) (snapshot f3b8dfe9e2f3f309)\nnote: created $DIR/gone.md — commit it together with the ledger\nnote: $DIR/gone.md written; durability not confirmed (directory fsync: EINVAL)\nnote: written; durability not confirmed (directory fsync: EINVAL)\nwarning: '$DIR/x.md' had 1 other hard link(s); they still show the old content (an atomic write replaces the file). Use one path, or a symlink, for a shared ledger.\n",
      "meta": {
        "dryRun": false,
        "snapshot": "f3b8dfe9e2f3f309",
        "snapshotBefore": "9982ff0f21b60ba4",
        "receipt": "expunged #1 → $DIR/gone.md (destination recorded in issuemd:expunged-to)",
        "report": "expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  recorded the destination relative to the ledger's directory\n",
        "warnings": [],
        "ids": [
          "1"
        ],
        "extra": {
          "expunged": [
            "1"
          ],
          "attachments": [],
          "target": {
            "file": "$DIR/gone.md",
            "appendedRows": 1,
            "appendedAttachments": 0,
            "created": true
          }
        }
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n<!-- issuemd:high-water: 20 -->\n<!-- issuemd:expunged: 1 -->\n<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      "# Expunged rows from x.md\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
      null,
      null
    ]
  ],
  "ungated (adopt): a hard-linked ledger whose directory fsync fails; the notes come in the base build's order": [
    {
      "code": 0,
      "stdout": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -1,64 +1,74 @@\n # Demo Orca 型台账\n \n+> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n+> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+\n ## 怎么用\n \n+<!-- issuemd:guide:begin -->\n+| 你想做什么 | 命令 |\n+|---|---|\n+| 查看开放项 | `issuemd list FILE` |\n+| 读一条 | `issuemd show FILE ID` |\n+| 新增 | `issuemd new FILE --title \"…\"` |\n+| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n+| 改状态 | `issuemd status FILE ID 状态` |\n+| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n+| 校验 | `issuemd check FILE` |\n+<!-- issuemd:guide:end -->\n+\n 修改后复核编号与正文。\n \n-## 待处理（2）\n+## 状态口径\n \n-### 未决（2）\n+<!-- issuemd:statuses:begin -->\n+| 状态 | 分类 |\n+|---|---|\n+| 未决 | open |\n+| 部分解决 | open |\n+| 观察 | open |\n+| 已修 | closed |\n+| 延后 | closed |\n+| 决定不改 | closed |\n+| 不是缺陷 | closed |\n+| 范围外 | closed |\n+| 撤回 | closed |\n+| 并入 | closed |\n+| 未分类 | closed |\n+<!-- issuemd:statuses:end -->\n \n-| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n-| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n+## 索引\n \n+| # | 状态 | P | 摘要 |\n+|---|---|---|---|\n+| 21 | 未决 |  | 草稿不会自动保存 |\n+| 22 | 未决 |  | 输入框焦点丢失 |\n+\n ## 已关闭\n \n-### 已修（1）\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n+| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n+| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n+| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n+| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n+| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n+| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n+| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n+| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n+| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n \n-| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n-\n-### 延后（1）\n-\n-| 2 | 历史工作项 2 | 示例复核通过 |\n-\n-### 决定不改（1）\n-\n-| 3 | 历史工作项 3 | 示例复核通过 |\n-\n-### 不是缺陷（1）\n-\n-| 4 | 历史工作项 4 | 示例复核通过 |\n-\n-### 范围外（1）\n-\n-| 5 | 历史工作项 5 | 示例复核通过 |\n-\n-### 撤回（1）\n-\n-| 6 | 历史工作项 6 | 示例复核通过 |\n-\n-### 并入（1）\n-\n-| 7 | 历史工作项 7 | 并入 #21 |\n-\n-### 未分类（1）\n-\n-| 8 | 历史工作项 8 | 示例复核通过 |\n-\n-### 已修续第八轮（1）\n-\n-| 9 | 历史工作项 9 | 示例复核通过 |\n-\n-### 已修续第九轮（1）\n-\n-| 10 | 历史工作项 10 | 示例复核通过 |\n-\n ## 正文\n \n ### Issue 21: 草稿不会自动保存\n \n **验收判据**：刷新后仍可读取草稿。\n \n+**原表格判据**：保存后刷新复查\n+\n ### Issue 22: 输入框焦点丢失\n \n **验收判据**：关闭提示后焦点回到输入框。\n+\n+**原表格判据**：确认焦点能恢复\n\nadopt: $DIR/x.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written when applied) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
      "stderr": "snapshot: 440d19b215f985a2 (apply this reviewed operation: add --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd adopt $DIR/x.md --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "440d19b215f985a2",
        "diff": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -1,64 +1,74 @@\n # Demo Orca 型台账\n \n+> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n+> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+\n ## 怎么用\n \n+<!-- issuemd:guide:begin -->\n+| 你想做什么 | 命令 |\n+|---|---|\n+| 查看开放项 | `issuemd list FILE` |\n+| 读一条 | `issuemd show FILE ID` |\n+| 新增 | `issuemd new FILE --title \"…\"` |\n+| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n+| 改状态 | `issuemd status FILE ID 状态` |\n+| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n+| 校验 | `issuemd check FILE` |\n+<!-- issuemd:guide:end -->\n+\n 修改后复核编号与正文。\n \n-## 待处理（2）\n+## 状态口径\n \n-### 未决（2）\n+<!-- issuemd:statuses:begin -->\n+| 状态 | 分类 |\n+|---|---|\n+| 未决 | open |\n+| 部分解决 | open |\n+| 观察 | open |\n+| 已修 | closed |\n+| 延后 | closed |\n+| 决定不改 | closed |\n+| 不是缺陷 | closed |\n+| 范围外 | closed |\n+| 撤回 | closed |\n+| 并入 | closed |\n+| 未分类 | closed |\n+<!-- issuemd:statuses:end -->\n \n-| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n-| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n+## 索引\n \n+| # | 状态 | P | 摘要 |\n+|---|---|---|---|\n+| 21 | 未决 |  | 草稿不会自动保存 |\n+| 22 | 未决 |  | 输入框焦点丢失 |\n+\n ## 已关闭\n \n-### 已修（1）\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n+| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n+| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n+| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n+| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n+| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n+| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n+| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n+| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n+| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n \n-| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n-\n-### 延后（1）\n-\n-| 2 | 历史工作项 2 | 示例复核通过 |\n-\n-### 决定不改（1）\n-\n-| 3 | 历史工作项 3 | 示例复核通过 |\n-\n-### 不是缺陷（1）\n-\n-| 4 | 历史工作项 4 | 示例复核通过 |\n-\n-### 范围外（1）\n-\n-| 5 | 历史工作项 5 | 示例复核通过 |\n-\n-### 撤回（1）\n-\n-| 6 | 历史工作项 6 | 示例复核通过 |\n-\n-### 并入（1）\n-\n-| 7 | 历史工作项 7 | 并入 #21 |\n-\n-### 未分类（1）\n-\n-| 8 | 历史工作项 8 | 示例复核通过 |\n-\n-### 已修续第八轮（1）\n-\n-| 9 | 历史工作项 9 | 示例复核通过 |\n-\n-### 已修续第九轮（1）\n-\n-| 10 | 历史工作项 10 | 示例复核通过 |\n-\n ## 正文\n \n ### Issue 21: 草稿不会自动保存\n \n **验收判据**：刷新后仍可读取草稿。\n \n+**原表格判据**：保存后刷新复查\n+\n ### Issue 22: 输入框焦点丢失\n \n **验收判据**：关闭提示后焦点回到输入框。\n+\n+**原表格判据**：确认焦点能恢复\n",
        "receipt": "preview: adopted ledger",
        "report": "adopt: $DIR/x.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written when applied) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
        "warnings": [],
        "ifUnchanged": "440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd adopt $DIR/x.md --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 0,
      "stdout": "adopt: $DIR/x.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
      "stderr": "wrote $DIR/x.md adopted ledger (snapshot a548507437ee51b3)\nwarning: '$DIR/x.md' had 1 other hard link(s); they still show the old content (an atomic write replaces the file). Use one path, or a symlink, for a shared ledger.\nnote: written; durability not confirmed (directory fsync: EINVAL)\n",
      "meta": {
        "dryRun": false,
        "snapshot": "a548507437ee51b3",
        "snapshotBefore": "440d19b215f985a2",
        "receipt": "adopted ledger",
        "report": "adopt: $DIR/x.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
        "warnings": []
      }
    },
    [
      "# Demo Orca 型台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 查看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n| 改状态 | `issuemd status FILE ID 状态` |\n| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n| 校验 | `issuemd check FILE` |\n<!-- issuemd:guide:end -->\n\n修改后复核编号与正文。\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 21 | 未决 |  | 草稿不会自动保存 |\n| 22 | 未决 |  | 输入框焦点丢失 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n\n## 正文\n\n### Issue 21: 草稿不会自动保存\n\n**验收判据**：刷新后仍可读取草稿。\n\n**原表格判据**：保存后刷新复查\n\n### Issue 22: 输入框焦点丢失\n\n**验收判据**：关闭提示后焦点回到输入框。\n\n**原表格判据**：确认焦点能恢复\n",
      null,
      null,
      null,
      null
    ]
  ],
  "frames (close publishing #2's body): a directory fsync fails; the notes come in the base build's order": [
    {
      "code": 0,
      "stdout": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -36,7 +36,6 @@\n \n | # | 状态 | P | 摘要 |\n |---|---|---|---|\n-| 2 | 未决 | P1 | 侧栏宽度不可调 |\n | 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n | 4 | 观察 | P3 | 长列表滚动掉帧 |\n \n@@ -48,16 +47,10 @@\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n+| 2 | 已修 | P1 | 侧栏宽度不可调 | 重启后保持上次宽度。 |\n \n ## 正文\n \n-### Issue 2: 侧栏宽度不可调\n-\n-**现象**：侧栏固定 240px，无法拖拽。\n-**根因**：宽度写死在 CSS 变量。\n-**期望**：可拖拽并记忆。\n-**验收判据**：重启后保持上次宽度。\n-\n ### Issue 3: 导出 CSV 丢空行\n \n **现象**：导出时连续空行被折叠成一行。\n@@ -73,6 +66,15 @@\n **验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n \n ## 附录\n+\n+<!-- issuemd:archived kind=body key=2 sha256=0deaef39177b649a -->\n+\n+### 关闭判据记录 #2（2026-12-08）\n+<!-- issuemd:criteria-items:v1 id=2 cell=bcd574f6a91f74a8 lines=1 -->\n+~~~\n+重启后保持上次宽度。\n+~~~\n+<!-- issuemd:criteria-items:end -->\n \n ### 2026-11-20 复核记录\n \narchive x.archive.md (new file): append 1 frame(s); review the source text and frame hashes\n  ### #2 关闭正文（issuemd 外置，勿手改） — 6 lines, 179 bytes, sha256 0deaef39177b649a\n",
      "stderr": "#2 body would be backed up to x.archive.md (6 lines, 179 bytes, sha256 0deaef39); reopen would restore it\narchive: x.archive.md absent\nsnapshot: 9982ff0f21b60ba4 (apply this reviewed operation: add --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd close $DIR/x.md 2 --criteria-from-body --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -36,7 +36,6 @@\n \n | # | 状态 | P | 摘要 |\n |---|---|---|---|\n-| 2 | 未决 | P1 | 侧栏宽度不可调 |\n | 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n | 4 | 观察 | P3 | 长列表滚动掉帧 |\n \n@@ -48,16 +47,10 @@\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n+| 2 | 已修 | P1 | 侧栏宽度不可调 | 重启后保持上次宽度。 |\n \n ## 正文\n \n-### Issue 2: 侧栏宽度不可调\n-\n-**现象**：侧栏固定 240px，无法拖拽。\n-**根因**：宽度写死在 CSS 变量。\n-**期望**：可拖拽并记忆。\n-**验收判据**：重启后保持上次宽度。\n-\n ### Issue 3: 导出 CSV 丢空行\n \n **现象**：导出时连续空行被折叠成一行。\n@@ -73,6 +66,15 @@\n **验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n \n ## 附录\n+\n+<!-- issuemd:archived kind=body key=2 sha256=0deaef39177b649a -->\n+\n+### 关闭判据记录 #2（2026-12-08）\n+<!-- issuemd:criteria-items:v1 id=2 cell=bcd574f6a91f74a8 lines=1 -->\n+~~~\n+重启后保持上次宽度。\n+~~~\n+<!-- issuemd:criteria-items:end -->\n \n ### 2026-11-20 复核记录\n \narchive x.archive.md (new file): append 1 frame(s); review the source text and frame hashes\n  ### #2 关闭正文（issuemd 外置，勿手改） — 6 lines, 179 bytes, sha256 0deaef39177b649a\n",
        "receipt": "preview: #2 closed as 已修",
        "report": "#2 body would be backed up to x.archive.md (6 lines, 179 bytes, sha256 0deaef39); reopen would restore it\n",
        "warnings": [],
        "extra": {
          "archive": {
            "file": "x.archive.md",
            "kind": "body",
            "key": "2",
            "sha256": "0deaef39177b649ad9164ccc9ffdc1a113a664ab8e1c49034ed1e25cb0e624c1",
            "lines": 6,
            "bytes": 179,
            "appended": true,
            "created": true
          }
        },
        "id": "2",
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd close $DIR/x.md 2 --criteria-from-body --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 0,
      "stdout": "",
      "stderr": "#2 body backed up to x.archive.md (6 lines, 179 bytes, sha256 0deaef39); reopen restores it\nwrote $DIR/x.md #2 closed as 已修 (snapshot cd77d6c5274d68f8)\nnote: written; durability not confirmed (directory fsync: EINVAL)\nnote: written; durability not confirmed (directory fsync: EINVAL)\nnote: created x.archive.md — commit it together with the ledger\n",
      "meta": {
        "dryRun": false,
        "snapshot": "cd77d6c5274d68f8",
        "snapshotBefore": "9982ff0f21b60ba4",
        "receipt": "#2 closed as 已修",
        "report": "#2 body backed up to x.archive.md (6 lines, 179 bytes, sha256 0deaef39); reopen restores it\n",
        "warnings": [],
        "extra": {
          "archive": {
            "file": "x.archive.md",
            "kind": "body",
            "key": "2",
            "sha256": "0deaef39177b649ad9164ccc9ffdc1a113a664ab8e1c49034ed1e25cb0e624c1",
            "lines": 6,
            "bytes": 179,
            "appended": true,
            "created": true,
            "durable": false
          }
        },
        "id": "2"
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n| 2 | 已修 | P1 | 侧栏宽度不可调 | 重启后保持上次宽度。 |\n\n## 正文\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n<!-- issuemd:archived kind=body key=2 sha256=0deaef39177b649a -->\n\n### 关闭判据记录 #2（2026-12-08）\n<!-- issuemd:criteria-items:v1 id=2 cell=bcd574f6a91f74a8 lines=1 -->\n~~~\n重启后保持上次宽度。\n~~~\n<!-- issuemd:criteria-items:end -->\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      "# x.md 归档\n<!-- issuemd:archive-file:v1 ledger=x.md -->\n\n### #2 关闭正文（issuemd 外置，勿手改）\n<!-- issuemd:archive:v1 kind=body key=2 sha256=0deaef39177b649ad9164ccc9ffdc1a113a664ab8e1c49034ed1e25cb0e624c1 lines=6 date=2026-12-08 -->\n~~~\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n~~~\n<!-- issuemd:archive:end -->\n",
      null,
      null,
      null
    ]
  ],
  "a frame-writing close refuses a hard-linked ledger like the base build": [
    {
      "code": 3,
      "stdout": "",
      "stderr": "issuemd close: #2 body has 3 line(s), 127 bytes besides the criteria it promotes (labels: 现象, 根因, 期望); it cannot be backed up: 'x.md' has 1 other hard link(s); one ledger lock would not cover every writer of its archive file.\nChoose: --keep-body (archive the body in 附录; reopen restores it) or --drop-body (delete it; git history keeps it)\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "warnings": [],
        "prose": {
          "lines": 3,
          "bytes": 127,
          "labels": [
            "现象",
            "根因",
            "期望"
          ]
        },
        "id": "2"
      }
    },
    {
      "code": 3,
      "stdout": "",
      "stderr": "issuemd close: #2 body has 3 line(s), 127 bytes besides the criteria it promotes (labels: 现象, 根因, 期望); it cannot be backed up: 'x.md' has 1 other hard link(s); one ledger lock would not cover every writer of its archive file.\nChoose: --keep-body (archive the body in 附录; reopen restores it) or --drop-body (delete it; git history keeps it)\n",
      "meta": {
        "dryRun": false,
        "snapshot": "9982ff0f21b60ba4",
        "warnings": [],
        "prose": {
          "lines": 3,
          "bytes": 127,
          "labels": [
            "现象",
            "根因",
            "期望"
          ]
        },
        "id": "2"
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "expunge --to on a read-only ledger previews, then refuses the apply, like the base build": [
    {
      "code": 0,
      "stdout": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -2,6 +2,9 @@\n \n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+<!-- issuemd:high-water: 20 -->\n+<!-- issuemd:expunged: 1 -->\n+<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n \n ## 怎么用\n \n@@ -44,7 +47,6 @@\n \n | # | 状态 | P | 摘要 | 判据 |\n |---|---|---|---|---|\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n--- /dev/null\n+++ b/$DIR/gone.md\n@@ -0,0 +1,5 @@\n+# Expunged rows from x.md\n+\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
      "stderr": "preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  records the destination relative to the ledger's directory\nsnapshot: 9982ff0f21b60ba4 (apply this reviewed operation: add --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd expunge $DIR/x.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -2,6 +2,9 @@\n \n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+<!-- issuemd:high-water: 20 -->\n+<!-- issuemd:expunged: 1 -->\n+<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n \n ## 怎么用\n \n@@ -44,7 +47,6 @@\n \n | # | 状态 | P | 摘要 | 判据 |\n |---|---|---|---|---|\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n--- /dev/null\n+++ b/$DIR/gone.md\n@@ -0,0 +1,5 @@\n+# Expunged rows from x.md\n+\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
        "receipt": "preview: expunged #1 → $DIR/gone.md (destination recorded in issuemd:expunged-to)",
        "report": "preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  records the destination relative to the ledger's directory\n",
        "warnings": [],
        "ids": [
          "1"
        ],
        "extra": {
          "expunged": [
            "1"
          ],
          "attachments": [],
          "target": {
            "file": "$DIR/gone.md",
            "appendedRows": 1,
            "appendedAttachments": 0,
            "created": true
          }
        },
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd expunge $DIR/x.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 0,
      "stdout": "{\"ok\":true,\"code\":0,\"command\":\"expunge\",\"ids\":[\"1\"],\"dryRun\":true,\"snapshot\":\"9982ff0f21b60ba4\",\"ifUnchanged\":\"9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\",\"receipt\":\"preview: expunged #1 → $DIR/gone.md (destination recorded in issuemd:expunged-to)\",\"report\":\"preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\\n  records the destination relative to the ledger's directory\\n\",\"nextCommand\":\"issuemd expunge $DIR/x.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\",\"diff\":\"--- a$DIR/x.md\\n+++ b$DIR/x.md\\n@@ -2,6 +2,9 @@\\n \\n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\\n+<!-- issuemd:high-water: 20 -->\\n+<!-- issuemd:expunged: 1 -->\\n+<!-- issuemd:expunged-to: 1 path=\\\"gone.md\\\" -->\\n \\n ## 怎么用\\n \\n@@ -44,7 +47,6 @@\\n \\n | # | 状态 | P | 摘要 | 判据 |\\n |---|---|---|---|---|\\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\\n--- /dev/null\\n+++ b/$DIR/gone.md\\n@@ -0,0 +1,5 @@\\n+# Expunged rows from x.md\\n+\\n+| # | 状态 | P | 摘要 | 判据 |\\n+|---|---|---|---|---|\\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\\n\",\"expunged\":[\"1\"],\"attachments\":[],\"target\":{\"file\":\"$DIR/gone.md\",\"appendedRows\":1,\"appendedAttachments\":0,\"created\":true},\"warnings\":[]}\n",
      "stderr": ""
    },
    {
      "code": 2,
      "stdout": "",
      "stderr": "issuemd: cannot write '$DIR/x.md': EACCES: the file is read-only or write permission was denied (if you own it, check whether chmod u+w is appropriate) (EACCES: permission denied, access '$DIR/x.md'); nothing written\n"
    },
    {
      "code": 2,
      "stdout": "",
      "stderr": "issuemd expunge needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n"
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "expunge --to applied with another operation's token is refused like the base build": [
    {
      "code": 4,
      "stdout": "",
      "stderr": "issuemd: E132 operation or target changed since the preview; re-run --dry-run\nsnapshot: 9982ff0f21b60ba4 (current; re-run the preview)\n",
      "meta": {
        "retry": {
          "reason": "plan-changed",
          "snapshot": "9982ff0f21b60ba4"
        }
      }
    },
    {
      "code": 4,
      "stdout": "{\"ok\":false,\"code\":4,\"command\":\"expunge\",\"error\":\"issuemd: E132 operation or target changed since the preview; re-run --dry-run\",\"reason\":\"plan-changed\",\"snapshot\":\"9982ff0f21b60ba4\"}\n",
      "stderr": "issuemd: E132 operation or target changed since the preview; re-run --dry-run\n"
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "an unchanged adopt skips the read-only check, like the base build": [
    {
      "code": 0,
      "stdout": "(no changes)\n\nadopt: $DIR/x.md\n\nMechanical changes:\n  - already a canonical ledger (check: 0 errors); nothing to convert\n\nKept as is (0):\n  (none)\n\nDefaults to review (written when applied) (0):\n  (none)\n",
      "stderr": "snapshot: 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP> (no changes to apply)\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "(no changes)",
        "receipt": "preview: adopted ledger",
        "report": "adopt: $DIR/x.md\n\nMechanical changes:\n  - already a canonical ledger (check: 0 errors); nothing to convert\n\nKept as is (0):\n  (none)\n\nDefaults to review (written when applied) (0):\n  (none)\n",
        "warnings": [],
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 0,
      "stdout": "(no changes)\n\nadopt: $DIR/x.md\n\nMechanical changes:\n  - already a canonical ledger (check: 0 errors); nothing to convert\n\nKept as is (0):\n  (none)\n\nDefaults to review (written) (0):\n  (none)\n",
      "stderr": "",
      "meta": {
        "dryRun": false,
        "snapshot": "9982ff0f21b60ba4",
        "snapshotBefore": "9982ff0f21b60ba4",
        "receipt": "adopted ledger",
        "report": "adopt: $DIR/x.md\n\nMechanical changes:\n  - already a canonical ledger (check: 0 errors); nothing to convert\n\nKept as is (0):\n  (none)\n\nDefaults to review (written) (0):\n  (none)\n",
        "warnings": []
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "a converting adopt refuses the read-only ledger on the apply only, like the base build": [
    {
      "code": 0,
      "stdout": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -1,64 +1,74 @@\n # Demo Orca 型台账\n \n+> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n+> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+\n ## 怎么用\n \n+<!-- issuemd:guide:begin -->\n+| 你想做什么 | 命令 |\n+|---|---|\n+| 查看开放项 | `issuemd list FILE` |\n+| 读一条 | `issuemd show FILE ID` |\n+| 新增 | `issuemd new FILE --title \"…\"` |\n+| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n+| 改状态 | `issuemd status FILE ID 状态` |\n+| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n+| 校验 | `issuemd check FILE` |\n+<!-- issuemd:guide:end -->\n+\n 修改后复核编号与正文。\n \n-## 待处理（2）\n+## 状态口径\n \n-### 未决（2）\n+<!-- issuemd:statuses:begin -->\n+| 状态 | 分类 |\n+|---|---|\n+| 未决 | open |\n+| 部分解决 | open |\n+| 观察 | open |\n+| 已修 | closed |\n+| 延后 | closed |\n+| 决定不改 | closed |\n+| 不是缺陷 | closed |\n+| 范围外 | closed |\n+| 撤回 | closed |\n+| 并入 | closed |\n+| 未分类 | closed |\n+<!-- issuemd:statuses:end -->\n \n-| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n-| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n+## 索引\n \n+| # | 状态 | P | 摘要 |\n+|---|---|---|---|\n+| 21 | 未决 |  | 草稿不会自动保存 |\n+| 22 | 未决 |  | 输入框焦点丢失 |\n+\n ## 已关闭\n \n-### 已修（1）\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n+| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n+| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n+| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n+| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n+| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n+| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n+| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n+| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n+| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n \n-| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n-\n-### 延后（1）\n-\n-| 2 | 历史工作项 2 | 示例复核通过 |\n-\n-### 决定不改（1）\n-\n-| 3 | 历史工作项 3 | 示例复核通过 |\n-\n-### 不是缺陷（1）\n-\n-| 4 | 历史工作项 4 | 示例复核通过 |\n-\n-### 范围外（1）\n-\n-| 5 | 历史工作项 5 | 示例复核通过 |\n-\n-### 撤回（1）\n-\n-| 6 | 历史工作项 6 | 示例复核通过 |\n-\n-### 并入（1）\n-\n-| 7 | 历史工作项 7 | 并入 #21 |\n-\n-### 未分类（1）\n-\n-| 8 | 历史工作项 8 | 示例复核通过 |\n-\n-### 已修续第八轮（1）\n-\n-| 9 | 历史工作项 9 | 示例复核通过 |\n-\n-### 已修续第九轮（1）\n-\n-| 10 | 历史工作项 10 | 示例复核通过 |\n-\n ## 正文\n \n ### Issue 21: 草稿不会自动保存\n \n **验收判据**：刷新后仍可读取草稿。\n \n+**原表格判据**：保存后刷新复查\n+\n ### Issue 22: 输入框焦点丢失\n \n **验收判据**：关闭提示后焦点回到输入框。\n+\n+**原表格判据**：确认焦点能恢复\n\nadopt: $DIR/x.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written when applied) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
      "stderr": "snapshot: 440d19b215f985a2 (apply this reviewed operation: add --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd adopt $DIR/x.md --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "440d19b215f985a2",
        "diff": "--- a$DIR/x.md\n+++ b$DIR/x.md\n@@ -1,64 +1,74 @@\n # Demo Orca 型台账\n \n+> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n+> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+\n ## 怎么用\n \n+<!-- issuemd:guide:begin -->\n+| 你想做什么 | 命令 |\n+|---|---|\n+| 查看开放项 | `issuemd list FILE` |\n+| 读一条 | `issuemd show FILE ID` |\n+| 新增 | `issuemd new FILE --title \"…\"` |\n+| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n+| 改状态 | `issuemd status FILE ID 状态` |\n+| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n+| 校验 | `issuemd check FILE` |\n+<!-- issuemd:guide:end -->\n+\n 修改后复核编号与正文。\n \n-## 待处理（2）\n+## 状态口径\n \n-### 未决（2）\n+<!-- issuemd:statuses:begin -->\n+| 状态 | 分类 |\n+|---|---|\n+| 未决 | open |\n+| 部分解决 | open |\n+| 观察 | open |\n+| 已修 | closed |\n+| 延后 | closed |\n+| 决定不改 | closed |\n+| 不是缺陷 | closed |\n+| 范围外 | closed |\n+| 撤回 | closed |\n+| 并入 | closed |\n+| 未分类 | closed |\n+<!-- issuemd:statuses:end -->\n \n-| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n-| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n+## 索引\n \n+| # | 状态 | P | 摘要 |\n+|---|---|---|---|\n+| 21 | 未决 |  | 草稿不会自动保存 |\n+| 22 | 未决 |  | 输入框焦点丢失 |\n+\n ## 已关闭\n \n-### 已修（1）\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n+| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n+| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n+| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n+| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n+| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n+| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n+| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n+| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n+| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n \n-| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n-\n-### 延后（1）\n-\n-| 2 | 历史工作项 2 | 示例复核通过 |\n-\n-### 决定不改（1）\n-\n-| 3 | 历史工作项 3 | 示例复核通过 |\n-\n-### 不是缺陷（1）\n-\n-| 4 | 历史工作项 4 | 示例复核通过 |\n-\n-### 范围外（1）\n-\n-| 5 | 历史工作项 5 | 示例复核通过 |\n-\n-### 撤回（1）\n-\n-| 6 | 历史工作项 6 | 示例复核通过 |\n-\n-### 并入（1）\n-\n-| 7 | 历史工作项 7 | 并入 #21 |\n-\n-### 未分类（1）\n-\n-| 8 | 历史工作项 8 | 示例复核通过 |\n-\n-### 已修续第八轮（1）\n-\n-| 9 | 历史工作项 9 | 示例复核通过 |\n-\n-### 已修续第九轮（1）\n-\n-| 10 | 历史工作项 10 | 示例复核通过 |\n-\n ## 正文\n \n ### Issue 21: 草稿不会自动保存\n \n **验收判据**：刷新后仍可读取草稿。\n \n+**原表格判据**：保存后刷新复查\n+\n ### Issue 22: 输入框焦点丢失\n \n **验收判据**：关闭提示后焦点回到输入框。\n+\n+**原表格判据**：确认焦点能恢复\n",
        "receipt": "preview: adopted ledger",
        "report": "adopt: $DIR/x.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written when applied) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
        "warnings": [],
        "ifUnchanged": "440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd adopt $DIR/x.md --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 2,
      "stdout": "",
      "stderr": "issuemd: cannot write '$DIR/x.md': EACCES: the file is read-only or write permission was denied (if you own it, check whether chmod u+w is appropriate) (EACCES: permission denied, access '$DIR/x.md'); nothing written\n"
    },
    [
      "# Demo Orca 型台账\n\n## 怎么用\n\n修改后复核编号与正文。\n\n## 待处理（2）\n\n### 未决（2）\n\n| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n\n## 已关闭\n\n### 已修（1）\n\n| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n\n### 延后（1）\n\n| 2 | 历史工作项 2 | 示例复核通过 |\n\n### 决定不改（1）\n\n| 3 | 历史工作项 3 | 示例复核通过 |\n\n### 不是缺陷（1）\n\n| 4 | 历史工作项 4 | 示例复核通过 |\n\n### 范围外（1）\n\n| 5 | 历史工作项 5 | 示例复核通过 |\n\n### 撤回（1）\n\n| 6 | 历史工作项 6 | 示例复核通过 |\n\n### 并入（1）\n\n| 7 | 历史工作项 7 | 并入 #21 |\n\n### 未分类（1）\n\n| 8 | 历史工作项 8 | 示例复核通过 |\n\n### 已修续第八轮（1）\n\n| 9 | 历史工作项 9 | 示例复核通过 |\n\n### 已修续第九轮（1）\n\n| 10 | 历史工作项 10 | 示例复核通过 |\n\n## 正文\n\n### Issue 21: 草稿不会自动保存\n\n**验收判据**：刷新后仍可读取草稿。\n\n### Issue 22: 输入框焦点丢失\n\n**验收判据**：关闭提示后焦点回到输入框。\n",
      null,
      null,
      null,
      null
    ]
  ],
  "an unchanged adopt refuses another operation's token like the base build": [
    {
      "code": 4,
      "stdout": "",
      "stderr": "issuemd: E132 operation or target changed since the preview; re-run --dry-run\nsnapshot: 9982ff0f21b60ba4 (current; re-run the preview)\n",
      "meta": {
        "retry": {
          "reason": "plan-changed",
          "snapshot": "9982ff0f21b60ba4"
        }
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "a converting adopt refuses another operation's token like the base build": [
    {
      "code": 4,
      "stdout": "",
      "stderr": "issuemd: E132 operation or target changed since the preview; re-run --dry-run\nsnapshot: 440d19b215f985a2 (current; re-run the preview)\n",
      "meta": {
        "retry": {
          "reason": "plan-changed",
          "snapshot": "440d19b215f985a2"
        }
      }
    },
    [
      "# Demo Orca 型台账\n\n## 怎么用\n\n修改后复核编号与正文。\n\n## 待处理（2）\n\n### 未决（2）\n\n| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n\n## 已关闭\n\n### 已修（1）\n\n| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n\n### 延后（1）\n\n| 2 | 历史工作项 2 | 示例复核通过 |\n\n### 决定不改（1）\n\n| 3 | 历史工作项 3 | 示例复核通过 |\n\n### 不是缺陷（1）\n\n| 4 | 历史工作项 4 | 示例复核通过 |\n\n### 范围外（1）\n\n| 5 | 历史工作项 5 | 示例复核通过 |\n\n### 撤回（1）\n\n| 6 | 历史工作项 6 | 示例复核通过 |\n\n### 并入（1）\n\n| 7 | 历史工作项 7 | 并入 #21 |\n\n### 未分类（1）\n\n| 8 | 历史工作项 8 | 示例复核通过 |\n\n### 已修续第八轮（1）\n\n| 9 | 历史工作项 9 | 示例复核通过 |\n\n### 已修续第九轮（1）\n\n| 10 | 历史工作项 10 | 示例复核通过 |\n\n## 正文\n\n### Issue 21: 草稿不会自动保存\n\n**验收判据**：刷新后仍可读取草稿。\n\n### Issue 22: 输入框焦点丢失\n\n**验收判据**：关闭提示后焦点回到输入框。\n",
      null,
      null,
      null,
      null
    ]
  ],
  "ledger-only (status): a lock lost through a symlinked ledger is reported like the base build": [
    {
      "code": 0,
      "stdout": "--- a$DIR/link.md\n+++ b$DIR/link.md\n@@ -36,7 +36,7 @@\n \n | # | 状态 | P | 摘要 |\n |---|---|---|---|\n-| 2 | 未决 | P1 | 侧栏宽度不可调 |\n+| 2 | 观察 | P1 | 侧栏宽度不可调 |\n | 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n | 4 | 观察 | P3 | 长列表滚动掉帧 |\n \n",
      "stderr": "snapshot: 9982ff0f21b60ba4 (apply this reviewed operation: add --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd status $DIR/link.md 2 '观察' --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "--- a$DIR/link.md\n+++ b$DIR/link.md\n@@ -36,7 +36,7 @@\n \n | # | 状态 | P | 摘要 |\n |---|---|---|---|\n-| 2 | 未决 | P1 | 侧栏宽度不可调 |\n+| 2 | 观察 | P1 | 侧栏宽度不可调 |\n | 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n | 4 | 观察 | P3 | 长列表滚动掉帧 |\n \n",
        "receipt": "preview: #2 status 未决 → 观察",
        "warnings": [],
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd status $DIR/link.md 2 '观察' --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 4,
      "stdout": "",
      "stderr": "issuemd: the write lost its lock on '$DIR/x.md' (removed or replaced by another process); nothing written. Re-read and retry\nissuemd: could not release lock '$DIR/.x.md.issuemd-lock': ENOENT: no such file or directory, open '$DIR/.x.md.issuemd-lock'; re-read the ledger and stop all writers before resolving the lock\n",
      "meta": {
        "retry": {
          "reason": "lock-lost",
          "snapshot": "9982ff0f21b60ba4"
        }
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ],
  "ungated (adopt): a lock lost through a symlinked ledger is reported like the base build": [
    {
      "code": 0,
      "stdout": "--- a$DIR/link.md\n+++ b$DIR/link.md\n@@ -1,64 +1,74 @@\n # Demo Orca 型台账\n \n+> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n+> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+\n ## 怎么用\n \n+<!-- issuemd:guide:begin -->\n+| 你想做什么 | 命令 |\n+|---|---|\n+| 查看开放项 | `issuemd list FILE` |\n+| 读一条 | `issuemd show FILE ID` |\n+| 新增 | `issuemd new FILE --title \"…\"` |\n+| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n+| 改状态 | `issuemd status FILE ID 状态` |\n+| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n+| 校验 | `issuemd check FILE` |\n+<!-- issuemd:guide:end -->\n+\n 修改后复核编号与正文。\n \n-## 待处理（2）\n+## 状态口径\n \n-### 未决（2）\n+<!-- issuemd:statuses:begin -->\n+| 状态 | 分类 |\n+|---|---|\n+| 未决 | open |\n+| 部分解决 | open |\n+| 观察 | open |\n+| 已修 | closed |\n+| 延后 | closed |\n+| 决定不改 | closed |\n+| 不是缺陷 | closed |\n+| 范围外 | closed |\n+| 撤回 | closed |\n+| 并入 | closed |\n+| 未分类 | closed |\n+<!-- issuemd:statuses:end -->\n \n-| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n-| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n+## 索引\n \n+| # | 状态 | P | 摘要 |\n+|---|---|---|---|\n+| 21 | 未决 |  | 草稿不会自动保存 |\n+| 22 | 未决 |  | 输入框焦点丢失 |\n+\n ## 已关闭\n \n-### 已修（1）\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n+| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n+| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n+| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n+| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n+| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n+| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n+| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n+| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n+| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n \n-| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n-\n-### 延后（1）\n-\n-| 2 | 历史工作项 2 | 示例复核通过 |\n-\n-### 决定不改（1）\n-\n-| 3 | 历史工作项 3 | 示例复核通过 |\n-\n-### 不是缺陷（1）\n-\n-| 4 | 历史工作项 4 | 示例复核通过 |\n-\n-### 范围外（1）\n-\n-| 5 | 历史工作项 5 | 示例复核通过 |\n-\n-### 撤回（1）\n-\n-| 6 | 历史工作项 6 | 示例复核通过 |\n-\n-### 并入（1）\n-\n-| 7 | 历史工作项 7 | 并入 #21 |\n-\n-### 未分类（1）\n-\n-| 8 | 历史工作项 8 | 示例复核通过 |\n-\n-### 已修续第八轮（1）\n-\n-| 9 | 历史工作项 9 | 示例复核通过 |\n-\n-### 已修续第九轮（1）\n-\n-| 10 | 历史工作项 10 | 示例复核通过 |\n-\n ## 正文\n \n ### Issue 21: 草稿不会自动保存\n \n **验收判据**：刷新后仍可读取草稿。\n \n+**原表格判据**：保存后刷新复查\n+\n ### Issue 22: 输入框焦点丢失\n \n **验收判据**：关闭提示后焦点回到输入框。\n+\n+**原表格判据**：确认焦点能恢复\n\nadopt: $DIR/link.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written when applied) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
      "stderr": "snapshot: 440d19b215f985a2 (apply this reviewed operation: add --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd adopt $DIR/link.md --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "440d19b215f985a2",
        "diff": "--- a$DIR/link.md\n+++ b$DIR/link.md\n@@ -1,64 +1,74 @@\n # Demo Orca 型台账\n \n+> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n+> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+\n ## 怎么用\n \n+<!-- issuemd:guide:begin -->\n+| 你想做什么 | 命令 |\n+|---|---|\n+| 查看开放项 | `issuemd list FILE` |\n+| 读一条 | `issuemd show FILE ID` |\n+| 新增 | `issuemd new FILE --title \"…\"` |\n+| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n+| 改状态 | `issuemd status FILE ID 状态` |\n+| 重命名 | `issuemd rename FILE ID \"新标题\"` |\n+| 校验 | `issuemd check FILE` |\n+<!-- issuemd:guide:end -->\n+\n 修改后复核编号与正文。\n \n-## 待处理（2）\n+## 状态口径\n \n-### 未决（2）\n+<!-- issuemd:statuses:begin -->\n+| 状态 | 分类 |\n+|---|---|\n+| 未决 | open |\n+| 部分解决 | open |\n+| 观察 | open |\n+| 已修 | closed |\n+| 延后 | closed |\n+| 决定不改 | closed |\n+| 不是缺陷 | closed |\n+| 范围外 | closed |\n+| 撤回 | closed |\n+| 并入 | closed |\n+| 未分类 | closed |\n+<!-- issuemd:statuses:end -->\n \n-| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n-| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n+## 索引\n \n+| # | 状态 | P | 摘要 |\n+|---|---|---|---|\n+| 21 | 未决 |  | 草稿不会自动保存 |\n+| 22 | 未决 |  | 输入框焦点丢失 |\n+\n ## 已关闭\n \n-### 已修（1）\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 / 20 | 已修 |  | 历史工作项 1 | 示例复核通过 |\n+| 2 | 延后 |  | 历史工作项 2 | 示例复核通过 |\n+| 3 | 决定不改 |  | 历史工作项 3 | 示例复核通过 |\n+| 4 | 不是缺陷 |  | 历史工作项 4 | 示例复核通过 |\n+| 5 | 范围外 |  | 历史工作项 5 | 示例复核通过 |\n+| 6 | 撤回 |  | 历史工作项 6 | 示例复核通过 |\n+| 7 | 并入 |  | 历史工作项 7 | 并入 #21 |\n+| 8 | 未分类 |  | 历史工作项 8 | 示例复核通过 |\n+| 9 | 已修 |  | 历史工作项 9 | 示例复核通过 |\n+| 10 | 已修 |  | 历史工作项 10 | 示例复核通过 |\n \n-| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n-\n-### 延后（1）\n-\n-| 2 | 历史工作项 2 | 示例复核通过 |\n-\n-### 决定不改（1）\n-\n-| 3 | 历史工作项 3 | 示例复核通过 |\n-\n-### 不是缺陷（1）\n-\n-| 4 | 历史工作项 4 | 示例复核通过 |\n-\n-### 范围外（1）\n-\n-| 5 | 历史工作项 5 | 示例复核通过 |\n-\n-### 撤回（1）\n-\n-| 6 | 历史工作项 6 | 示例复核通过 |\n-\n-### 并入（1）\n-\n-| 7 | 历史工作项 7 | 并入 #21 |\n-\n-### 未分类（1）\n-\n-| 8 | 历史工作项 8 | 示例复核通过 |\n-\n-### 已修续第八轮（1）\n-\n-| 9 | 历史工作项 9 | 示例复核通过 |\n-\n-### 已修续第九轮（1）\n-\n-| 10 | 历史工作项 10 | 示例复核通过 |\n-\n ## 正文\n \n ### Issue 21: 草稿不会自动保存\n \n **验收判据**：刷新后仍可读取草稿。\n \n+**原表格判据**：保存后刷新复查\n+\n ### Issue 22: 输入框焦点丢失\n \n **验收判据**：关闭提示后焦点回到输入框。\n+\n+**原表格判据**：确认焦点能恢复\n",
        "receipt": "preview: adopted ledger",
        "report": "adopt: $DIR/link.md\n\nMechanical changes:\n  - added table separator rows: 11\n  - removed (N) counts from headings: 12 (source L7 '待处理（2）' → '待处理', source L9 '未决（2）' → '未决', source L16 '已修（1）' → '已修', source L20 '延后（1）' → '延后', source L24 '决定不改（1）' → '决定不改'…)\n  - rewrote the managed blocks of 怎么用 and 状态口径 (text around them kept)\n  - sorted the body blocks by id\n  - conservation check: issues 13 → 13; all 3 source line(s) besides table rows are in the output\n\nKept as is (1):\n  kept-section-text x1\n    L6 怎么用 keeps its text outside the managed block (1 line(s)); edit or delete it by hand if it is out of date\n\nDefaults to review (written when applied) (3):\n  multi-id-row x1\n    L51 #1 / 20 several ids in one cell (1 / 20); kept as is; to work on them one by one, split the row with issuemd split FILE 1\n  extra-columns x2\n    L44 #21 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n    L45 #22 the open issue's table row has criteria or extra columns; appended to the end of the body as **原表格判据**; merge them by hand\n",
        "warnings": [],
        "ifUnchanged": "440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd adopt $DIR/link.md --if-unchanged 440d19b215f985a2-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 4,
      "stdout": "",
      "stderr": "issuemd: the write lost its lock on '$DIR/x.md' (removed or replaced by another process); nothing written. Re-read and retry\nissuemd: could not release lock '$DIR/.x.md.issuemd-lock': ENOENT: no such file or directory, open '$DIR/.x.md.issuemd-lock'; re-read the ledger and stop all writers before resolving the lock\n",
      "meta": {
        "retry": {
          "reason": "lock-lost",
          "snapshot": "440d19b215f985a2"
        }
      }
    },
    [
      "# Demo Orca 型台账\n\n## 怎么用\n\n修改后复核编号与正文。\n\n## 待处理（2）\n\n### 未决（2）\n\n| 21 | 草稿不会自动保存 | 保存后刷新复查 |\n| 22 | 输入框焦点丢失 | 确认焦点能恢复 |\n\n## 已关闭\n\n### 已修（1）\n\n| 1 / 20 | 历史工作项 1 | 示例复核通过 |\n\n### 延后（1）\n\n| 2 | 历史工作项 2 | 示例复核通过 |\n\n### 决定不改（1）\n\n| 3 | 历史工作项 3 | 示例复核通过 |\n\n### 不是缺陷（1）\n\n| 4 | 历史工作项 4 | 示例复核通过 |\n\n### 范围外（1）\n\n| 5 | 历史工作项 5 | 示例复核通过 |\n\n### 撤回（1）\n\n| 6 | 历史工作项 6 | 示例复核通过 |\n\n### 并入（1）\n\n| 7 | 历史工作项 7 | 并入 #21 |\n\n### 未分类（1）\n\n| 8 | 历史工作项 8 | 示例复核通过 |\n\n### 已修续第八轮（1）\n\n| 9 | 历史工作项 9 | 示例复核通过 |\n\n### 已修续第九轮（1）\n\n| 10 | 历史工作项 10 | 示例复核通过 |\n\n## 正文\n\n### Issue 21: 草稿不会自动保存\n\n**验收判据**：刷新后仍可读取草稿。\n\n### Issue 22: 输入框焦点丢失\n\n**验收判据**：关闭提示后焦点回到输入框。\n",
      null,
      null,
      null,
      null
    ]
  ],
  "before-ledger target (expunge --to): a lock lost through a symlinked ledger is reported like the base build": [
    {
      "code": 0,
      "stdout": "--- a$DIR/link.md\n+++ b$DIR/link.md\n@@ -2,6 +2,9 @@\n \n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+<!-- issuemd:high-water: 20 -->\n+<!-- issuemd:expunged: 1 -->\n+<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n \n ## 怎么用\n \n@@ -44,7 +47,6 @@\n \n | # | 状态 | P | 摘要 | 判据 |\n |---|---|---|---|---|\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n--- /dev/null\n+++ b/$DIR/gone.md\n@@ -0,0 +1,5 @@\n+# Expunged rows from x.md\n+\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
      "stderr": "preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  records the destination relative to the ledger's directory\nsnapshot: 9982ff0f21b60ba4 (apply this reviewed operation: add --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>)\nnext: issuemd expunge $DIR/link.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>\n",
      "meta": {
        "dryRun": true,
        "snapshot": "9982ff0f21b60ba4",
        "diff": "--- a$DIR/link.md\n+++ b$DIR/link.md\n@@ -2,6 +2,9 @@\n \n > 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n > 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n+<!-- issuemd:high-water: 20 -->\n+<!-- issuemd:expunged: 1 -->\n+<!-- issuemd:expunged-to: 1 path=\"gone.md\" -->\n \n ## 怎么用\n \n@@ -44,7 +47,6 @@\n \n | # | 状态 | P | 摘要 | 判据 |\n |---|---|---|---|---|\n-| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n | 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n | 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n | 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n--- /dev/null\n+++ b/$DIR/gone.md\n@@ -0,0 +1,5 @@\n+# Expunged rows from x.md\n+\n+| # | 状态 | P | 摘要 | 判据 |\n+|---|---|---|---|---|\n+| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n",
        "receipt": "preview: expunged #1 → $DIR/gone.md (destination recorded in issuemd:expunged-to)",
        "report": "preview: expunge #1: 1 row(s) → $DIR/gone.md (+157 bytes, creates the file)\n  | 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n  records the destination relative to the ledger's directory\n",
        "warnings": [],
        "ids": [
          "1"
        ],
        "extra": {
          "expunged": [
            "1"
          ],
          "attachments": [],
          "target": {
            "file": "$DIR/gone.md",
            "appendedRows": 1,
            "appendedAttachments": 0,
            "created": true
          }
        },
        "ifUnchanged": "9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>",
        "nextCommand": "issuemd expunge $DIR/link.md 1 --to $DIR/gone.md --if-unchanged 9982ff0f21b60ba4-<ID>e3b0c44298fc1c14<OP>"
      }
    },
    {
      "code": 4,
      "stdout": "",
      "stderr": "issuemd: the write lost its lock on '$DIR/link.md' (removed or replaced by another process); nothing written. Re-read and retry\nissuemd: could not release lock '$DIR/.x.md.issuemd-lock': ENOENT: no such file or directory, open '$DIR/.x.md.issuemd-lock'; re-read the ledger and stop all writers before resolving the lock\n",
      "meta": {
        "retry": {
          "reason": "lock-lost",
          "snapshot": "9982ff0f21b60ba4"
        }
      }
    },
    [
      "# Demo Issue 台账\n\n> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。\n> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`\n\n## 怎么用\n\n<!-- issuemd:guide:begin -->\n| 你想做什么 | 命令 |\n|---|---|\n| 看开放项 | `issuemd list FILE` |\n| 读一条 | `issuemd show FILE ID` |\n| 新增 | `issuemd new FILE --title \"…\"` |\n| 关闭 | `issuemd close FILE ID --criteria-from-body` |\n<!-- issuemd:guide:end -->\n\n## 状态口径\n\n<!-- issuemd:statuses:begin -->\n| 状态 | 分类 |\n|---|---|\n| 未决 | open |\n| 部分解决 | open |\n| 观察 | open |\n| 已修 | closed |\n| 延后 | closed |\n| 决定不改 | closed |\n| 不是缺陷 | closed |\n| 范围外 | closed |\n| 撤回 | closed |\n| 并入 | closed |\n| 未分类 | closed |\n<!-- issuemd:statuses:end -->\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 4 | 观察 | P3 | 长列表滚动掉帧 |\n\n## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |\n| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n\n### Issue 3: 导出 CSV 丢空行\n\n**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n\n### Issue 4: 长列表滚动掉帧\n\n**现象**：2000 行列表滚动时降至 20fps。\n**根因**：未做虚拟滚动。\n**期望**：60fps 稳定。\n**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n## 附录\n\n### 2026-11-20 复核记录\n\n| 命令 | 结果 |\n|---|---|\n| `npm test` | 128/128 |",
      null,
      null,
      null,
      null
    ]
  ]
};
