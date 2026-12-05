# #286 W201 独立归档预留号证明

承接[架构路线图 §1](2026-12-05-issuemd-286-architecture-roadmap-design.md#1-check-的归档探测)。活动 W201 的建议在台账候选守恒后，独立读取归档，再用同一归档证明候选没有释放预留号。后续还会运行 `gateArchiveCandidate`、复核内容守恒和 `probeArchive`。

## 目标与边界

保持 W201 建议、诊断顺序、退出码、所有写命令及公开声明逐字节等价。保留独立的归档读取及验证和原来的读取范围。主扫描与可写性探测各有自己的角色。台账、归档、令牌和写入发布顺序沿用现有契约。无持久索引。

当前路径组合了 `archiveForReservations` 的完整 `ParsedArchive` 和 `freedIds` 的投影。100 MB 活动夹具主要由 body 备份帧组成，而预留号证明只需要 evidence 的引用与表行、section/criteria 的引用、close-note 的帧键。保留 body 载荷占大部分内存。

## 选型

复用主 `check` 扫描可以省一次文件读取，但独立证明会改变快照语义。只读取当前 move 指针匹配的帧会遗漏台账外的全局预留号。采用独立的完整流式验证，按需取预留号相关帧，单帧投影后释放载荷；现有故障读取路径作为边界回退。

## 事实投影与比较

1. 共享归档预留号投影，来源是同一已验证的归档快照。按帧顺序得到 evidence 表行 ID 区间、evidence/section/criteria 的本地或未限定引用、close-note 帧键。用现有 `framePseudo` 和 prose 扫描器解释与原命令相同的行，沿用围栏、HTML、定义、跨行归属、外部台账等规则。body 帧不取载荷，close-note 只读帧键。
2. 保留未限定文本引用及其归档出处。在比较前、后两份 ledger 时各按该台账的 `referenceCeiling` 判定。候选追加的帧用同一投影追加到末尾。维持 cited → note → prose 的预留类别、同 ID 首个出处、行顺序和最高号比较。只保留投影时不可把不同类别折叠为同一 ID。
3. `freedIds` 与 W201 消费同一 `allocation` 比较规则。实际写动词仍从既有 `archiveForReservations` 获取归档与警告。W201 在原有守恒校验后以独立调用读取 `withArchiveManifest`。在稳定 fd 作用域内完成投影，绑定该调用读到的全归档。正常缺失投影为空；所有权、读取或解析边界不能确认与旧读取等价时，回到原材料化证明。`readArchiveFor` 可能对 foreign/坏头返回完整或部分帧，不能把所有 manifest 拒绝当作没有预留号。读取或回退不得使用主扫描数据。实时的可写性探测继续在其原位置执行。

## 验收

- 先用活动 W201 夹具观察独立读取的工作计数。用两个真实归档快照在测试钩子处区分读取职责，并对普通、缺失、foreign、破损尾或中间损坏的结果对照冻结实现。至少用一条实际参与证明的 evidence 表行引用、一条跨行 prose 引用、一条 close note 引用核对投影。让候选使 `referenceCeiling` 变化，验证前后各应用原规则。
- 两边相同路径逐字比较活动 W201、compaction、size、拒绝及诊断。基准装入至少一帧有用引用。采集真实读取次数、未取的 body 载荷、e2e 总时间及首字节。另跑 CPU 和 RSS，按五轮交替中位数报告。验证无从主扫描复用、无意外整读。
- `npm run typecheck`，独占构建运行 `TZ=UTC npm test`，两份基线 parity，确定性损坏归档差分，公开声明字节对照。三份真实台账仅做只读检查，SHA 不变。

## 独立审阅裁定

- `validateEvidenceMove` 显式接受预留号事实读取器。写入用既有材料化读取并保留其 warning；W201 传独立流式读取器，**替换**正常路径中的材料化整读。缺失表示原归档事实空；候选一侧无论如何追加计划的帧。外来归档/坏头 `withArchiveManifest` 不提供 loader；这些拒绝和读取故障显式走原证明，不能当空值。主扫描和可写性探测位置不动；独立扫描次数不承诺减少，每次建议上限仍随原预算。
- 共用对照以投影作为输入，保留 cited/note/prose 分类键、首个出处、ledger prose 先于 archive prose、已登记表行对 prose 的屏蔽、按两侧独立的上限。旧 `freedIds`/`freedIdsNote` 等从材料化帧适配到同一投影；原有 `reservedProseReferences` 行为保留。证据帧只加载一次，表行和 prose 共用同一帧的伪台账，`body` 与 `close-note` 不读载荷。投影作用域不保留 fd loader 或载荷。
- 增加材料化/投影对照以及 active、absent、foreign/坏头、部分损坏用例。用真实路径打开计数证明正常建议不再全读，并用两份交换的归档独立验证快照作用域。条件回退重读属于故障路径，另报，不算作正常路径提速。
