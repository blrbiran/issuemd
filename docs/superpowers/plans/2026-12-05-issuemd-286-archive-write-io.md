# #286 归档写入 I/O 实施计划

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** 在原有发布协议内降低大归档写入的分配与重复处理。

**Architecture:** 归档保留事实由现有扫描入口投影。发布对同一批预期字节分段写出，并以新开的实际文件逐字复验，随后从等价分段检查帧。

**Tech Stack:** TypeScript，Node 同步 fd I/O，Bun。

**Spec:** [归档写入设计](../specs/2026-12-05-issuemd-286-archive-write-io-design.md)，已独立审阅。

## Global Constraints

维持归档格式、CLI 输出、声明、锁内复核、发布、目录 fsync 和回读顺序。合成夹具写入，真实台账只读。

## Review Focus

历史损坏重同步、原始 EOF、暂存权限、短读或同大小脏字节、复用时等字节 inode 变化、保留事实异常回退。

### 1. 关闭提示

- [x] 扩展归档保留事实测试，覆盖按需进入流式归档扫描。逐字比较流式与强制回退的预演；应用输出与落盘由跨构建差分比较。
- [x] 在 `drop.ts` 用同一份 `ArchiveReservationFacts` 计算关闭提示。`freedIdsNote(before, after, readArchive)` 先证明两边分配上限、行 span 集合及本地保留键足以推出空差集。证明不成立时调用 `advisoryReservations(file).facts`，保留读取优先级。测有引用和无引用的关闭分别进入／跳过提示扫描。
- [x] 跑保留、关闭、历史 parity。

### 2. 暂存与实际回读

- [x] 在现有文件 I/O 测试中断言共享写入器 `writeBufferSegmentsAtomically` 可按顺序写前缀和尾段。覆盖实际读回的跨块、EOF 及内容变化。运行原崩溃和锁矩阵。
- [x] `sidecar-write.ts` 添加短读循环，返回 `stat` 和流式 SHA 或准确字节比较结果。`io.ts` 的 `writeBufferAtomically` 保留单 Buffer 接口并委托共享写入器。原先两个复验继续独立执行；`archive-file.ts` 的首次验证也使用同一个流式 SHA。
- [x] 修改归档回读，在新 fd 上分段比较，保留异常优先级；对证实字节复用帧扫描，避免解析一份全尺寸 payload 副本。保留 `archiveBytesAfter` 的 Buffer 接口。
- [x] 比较 100 MB 预演和应用的峰值 RSS、CPU、墙钟、锁时间和文件调用字节。输出、落盘、声明及平台故障矩阵等价后再集成。
