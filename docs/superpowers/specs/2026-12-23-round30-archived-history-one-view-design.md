# 第三十轮：外移的旧轮次始终是这条 issue 的一部分

来源：测试者台账 #498（已在 `main` 复现），以及分析它时发现的同源问题。用户已批准改写第三十七轮的裁定「已关闭项的 `--archived` 不展开，要读先 reopen」，并批准改写所有必要的判据。

## 1. 问题

旧轮次搬进伴档（`kind=evidence`）后，有四处没有把它当成这条 issue 的内容：

| 处 | 现状 |
|---|---|
| `find` | 已关闭正文引用的 evidence 帧丢了，仍报 `complete: true`、零告警（#498） |
| 走 `<archive>.idx` 的读取诊断 | 同一丢失也不报：索引数据源同样没有提供 `nestsEvidence` |
| 已关闭项 `show ID --archived` | 不展开，正文里的指针行却写着「`show FILE ID --archived` 可读」 |
| `show ID --label X --archived` | X 在旧轮次里时报「没有这个标签」，并建议同日期族的**另一轮**；开放、已关闭都如此 |

前两处同一根因：`CheckFrameSource.nestsEvidence?` 是可选的，三个数据源里只有两个提供，缺了就被当成「没有嵌套」。

## 2. A：依赖遍历只有一套

- **帧头事实。** 扫描器 `readFrame` 对 `body` 帧记下 `nestsEvidence: boolean`（有没有以 evidence 标记开头的行；按字节前缀判断，不解码、不另读）。`FrameHeader.nestsEvidence` 是**必填**字段：流式清单、按载荷建立的数据源、索引三者都要给，漏给就编译不过。它只决定要不要载入，不是依赖本身。
- **数据源方法。** `CheckFrameSource` 去掉 `nestsEvidence?`，加必填 `dependencies(frame): FrameDependencies`。共用实现：`record` 或 `nestsEvidence` 的 `body` 才载入并调用 `frameDependencies`；其他返回空；载荷读不到返回 `problem`。
- **构造只写一处。** `withArchiveFacts` 与 `find` 都从 `archivePhysicalSource(facts)` 得到 `frames/identities/load/dependencies/…`，`find` 不再手拼。
- **遍历。** `check`／`find` 的 `checkRecordFrames` 与正文指针都用 `resolveDependencies` 展开，删除 `lostBodyEvidence`。W278 的文案与顺序（根、成员、evidence）逐字不变。
- **索引。** `.idx` 每个 body 行多一个 `nestsEvidence`，解析指纹 `PARSER` 改为 `archive-frame-v2`：旧索引按既有规则被忽略，读取退回完整扫描，下次发布时重建。不需要用户操作。
- **不并入。** `resolveBodyEvidence`（`expunge` 与取号）保留：它要求正文里每个可见指针都能证明，包括格式坏的和别的种类，回答的是「能否安全删除或发号」。`resolveRecordFrames` 仍供成员迁移与取号使用。

**结果。** #498 的 `find`：`diagnostics.warnings` 带与 `check` 相同的 W278，`complete: false`、`archiveFilePartial: true`，文本 stderr 注明 search incomplete，已有命中保留，exit 0。

## 3. B：`--archived` 只有一个意思

**按没有搬走过来读。** 对开放与已关闭、整篇与 `--label` 都成立。

- **整篇。** 已关闭项（伴档里的正文帧，或附录 kept-body）里的 evidence 指针块原位展开，逐处 `note:`。判据尾行规则不变。任一块缺失、重复 → exit 3、stdout 为空、指向 W278，与开放项相同。
- **不变量。** 同一条 issue 的 `show ID --archived` 正文在关闭前、关闭后、重开后逐字节相同（判据已单独外移的旧形态另有尾行，除外）。
- **`--label X --archived`。** 在展开后的正文里找，`--occurrence` 也按展开后的正文计数。报告的行号是该行真正所在处：台账行，或 `<伴档>:L<n>`；JSON 的 `labelOccurrences` 用现有两种形态。有块读不到时：X 在读得到的部分里且没给 `--occurrence` → 照常输出，stderr 加警告；否则 exit 3，点名读不到的帧。
- **`--label X`（不带 `--archived`）未命中。** 正文有 evidence 指针时，在展开后的正文里再找一次：找到 → exit 1，说明它已搬到伴档并给出加 `--archived` 的完整命令，不再推荐别的轮次；有块读不到 → 照旧未命中，另加一句「部分旧轮次读不到（W278）」。这次读取只发生在未命中且有指针时。
- **`show --json`。** `archivedEvidence` 对已关闭项同样给出；正文在伴档里时用 `payloadLine`（伴档行）代替 `line`。
- **不变。** `--body-only`、默认 `show`、`list --with-body` 照旧显示指针块；`--archived --json` 整篇仍 exit 2（同一份正文的行号会来自两个文件），文案里的 JSON 读法更新。

**定位指针块的规则**与 `frameDependencies` 共用一个函数：本号、可见、带标签（含同一标签下连续的标记）。没有标签的标记在归档正文里是文字，`check` 不把它当依赖，展开也不动它。

## 4. 性能

3 MB／600 条、49 MB／600 条（均带旧轮次）的原型：`find` 168→约 220 ms、499→约 1,230 ms；没有嵌套的正文只多一次前缀比较。扫描时直接算出依赖可再省约 5%–12%，但索引与发布扫描不解码载荷，还得另有一套，不取。增长门禁照跑。

## 5. 验收

1. #498 的五条判据，外加 `.idx` 路径与旧式附录 body 指针。
2. 不变量：开放→关闭→重开三次 `show --archived` 相同；多块、同标签连续块、kept-body 各一例。
3. `--label`：外移标签带／不带 `--archived`，开放／已关闭，文本／JSON，`--occurrence` 跨外移块，缺帧三种情形。
4. 黄金逐例审计：除上述有意变化外，退出码、stdout 与落盘字节零差异。

## 6. 考虑过但不做

- 关闭时把旧轮次并回正文帧，或让 `record` 直接列出 evidence：依赖会浅一层，但已有伴档仍要按现格式读，等于长期两套格式。
- `body --before` 等写命令对外移标签的提示：写命令对外移块另有拒绝与出口，不在本轮。
