# 台账按节体积统计

## 目的

针对 #158 先提供只读体积定位，让用户知道哪些 H2 占空间；不移动、编辑或删除任何内容。沿用现有 `size.bytes` 兼容语义，新增原始字节统计。

## 契约

- `check --json` 的 `size` 增加 `rawBytes`、`preambleBytes`、`unsectionedBytes`、`unattributedBytes`、`sectionsComplete` 与 `sections`。每节 `{title,lineStart,lineEnd,bytes}` 按源顺序，line 为 1 起闭区间；前言、未分节、未确定及各节字节之和等于 `rawBytes`。成功读取并生成 JSON 时字段恒有，包括空文件、缺节或 strict 退出 3。
- 文件与 stdin 只读取一次原始 Buffer，原有 `src` 为该 buffer 的 UTF-8 解码；旧 `bytes` 字段保持按解码字符串计算，`rawBytes` 精确反映原始 buffer（含非法 UTF-8）。snapshot 旧语义不改。
- 用物理 LF 字节建立行首偏移，CRLF 与 BOM 均按原字节计；BOM 在 preamble；首个 H2 位于第 1 行时标题字节从 BOM 后开始，行号仍为 1。各区间左闭右开；末行无换行按实际长度，末尾 LF 不生成虚构行。首个 H2 之前全部归 preamble；H2 到下一个可见 H1/H2 行首，后续 H1 到下一个 H2 归 unsectioned；没有 H2 且扫描完整时整文件为 preamble。重复 H2 各自列出。
- 新增仅用于体积报表的单遍可见标题扫描，复用项目 ATX 和围栏识别，先识别所有可见 H1/H2 再计算边界，不复用旧 `sections` 末行或改变原有 `scan`、诊断及其他读视图。围栏、块注释和 raw HTML 的结束条件只有各自当前块可触发：普通块标签持续至空行，`pre/script/style/textarea` 至闭合标签，CDATA、处理指令和声明至其结束符；文档明确该简化语法。测试围栏与注释/HTML 双向交错以及缩进和行内注释。
- 未闭合的显式结束符令 `sectionsComplete:false`，只发布两端已确认的 H2：若当前属于 H2，整个活动 H2 自标题起归 `unattributedBytes`；若当前在前言或后续 H1 区域，自未闭合块开启行起归 `unattributedBytes`，此前保留原归属且 BOM 始终在 preamble。完整时尾部分区延伸至 EOF。`## A\n# B\n<!--\n## C\n` 固定 A=5、unsectioned=4、unattributed=10。正常遇空行或 EOF 结束的普通 HTML 块不算未完成。扫描不完整不改变 strict 退出码。旧 `bodyLines`/`archivedLines` 使用旧解析范围，与新统计口径可能不同。
- 围栏使用列表相对缩进及 outdent 规则（与 `scanFences(..., true)` 相同），outdent 行重新按普通行识别；块注释仅由行首最多三个空格的 `<!--` 开启，行内注释不启动块。普通 HTML 识别项目已有的块标签及独立自定义标签（如 `<x-demo>`），至空行结束；测试此范围和围栏内 HTML/注释不能改变块状态。
- 回归固定 BOM 加 `## 中文\r\n` 为 raw 14、preamble 3、该节 11 字节，`FF 0A` 为 raw 2、旧 bytes 4；另覆盖 stdin/文件等价、无尾换行、空文件、重复 H2、后续 H1、双向遮蔽交错及真实台账只读核对。
