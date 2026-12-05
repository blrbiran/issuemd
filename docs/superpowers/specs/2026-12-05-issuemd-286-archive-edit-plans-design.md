# #286 共享归档候选与压缩守恒证明

`close --criteria-manifest` 与 `compact` 使用同一个按顺序产生候选的判据批次。`section --to-archive` 与 `compact` 使用同一个归档节候选及帧复用证明。将这两段候选规划和共享帧复用快照移到无需导入 CLI 的 `archive-edit-plans`；把 compact 的反向守恒证明与承载步骤的类型移到同一模块。保留一个实现和现有消费者。

`planCriteriaBatch` 继续每项基于上一项候选解析，并以原稿位置报告判据记录。接收已经引用的文件名和惰性的归档读取函数；CLI 在每次调用构造新 `onceArchive(loaded.path)` 或沿用这次尝试已经选定的归档快照。`planSectionCandidate` 保留匹配歧义、旧候选的唯名校验、复用失败回退、逐字守恒与生成报告。`reuseSnapshot` 继续在选帧时尝试读取，最终闸门独立复验全量保护指针。普通证据帧规划仍调用同一套共享辅助。`compactConservation` 保留逆序、每步输入和最终原稿字节比较，继续在锁外运行。

独立审阅确认候选通过 `joinDocument(candidate, doc)` 复原 BOM、行尾及 EOF。已选定但不存在的归档仍是已知状态。未选定时，正向批次与反向重放各自新建惰性读函数；每次 `compact` 重试都重新选帧。复用归属与唯一保护指针清点是两种证明。候选和逆序守恒通过后，归档准备仍复验所选身份和字节及源指针，发布还会在锁内复核。守恒只消费步骤的 `before`，删除未读的 `after` 字段。

CLI 仍负责 capture manifest、选择令牌、生成或解释重试、真正提交以及回执。此切片完成跨 `close`/`compact` 的判据规划与跨 `section`/`compact` 的归档规划边界。单条／批量关闭的开放项规划及 `compact` 尝试编排后续迁移。生产依赖图检查 bin 到规划模块的可达性和全部静态环。验收沿用 manifest、帧复用、compact 发布前／后故障、锁与令牌用例及双版本字节对照。
