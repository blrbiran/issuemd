# #286 选帧快照的按需载荷与等字节复核

承接[总方案 B/C](2026-12-06-issuemd-286-production-architecture-design.md)。先减少初次选帧及随后的写准备内存，再评估锁内 I/O；不增加或合并任何归档观察时点。

## B：初次选帧

`reuseSnapshot` 的三个调用方（`body`、`section`、`compact`）继续经既有写准备做 no-follow 整读、原文件身份/权限/所有者检查。读回的是私有原始 `Buffer`：首轮在该见证上逐行完整核验，不延长 fd 生命周期。用与切片 A 相同的 UTF-8 游标，记录首个已接受帧的元数据/完整哈希/顺序与载荷字节范围。在快照寿命内从这个固定缓冲按需解码相应范围，校验 payload SHA，只为被要求的帧保留载荷。同一帧的结果仍是稳定数组；不许把惰性表示送到没有原始见证的对象里。正常路径不再全量解码／切行，外来、坏头、损坏历史和跨追加边界恢复仍走旧规则。

对所有已接受、按完整 SHA 去重后的帧，从同一已验证字节范围取 `<!-- issuemd:archived ` 开头的完整物理行，走现有载荷认领解析。只跳过不可能是标记的行。候选的标记只有扫描成功才提交；回退只由物化结果供给认领。保留「台账普通标记走原本逐行，close-note 标记只在已有 close-note 帧时走附录清点」的区分，不复用语义稍不同的 `ledgerClaims`。保留原 short-SHA 歧义、首个物理帧、section 标题和恢复顺序；`compact` 判据和预留号仍通过当前快照选取所需载荷，可能需要读取很多帧，按实测报告。W201/正文预留号的独立读取不搬进选帧。

## C0：同一选中见证的锁外复核

带已选快照的内部 `prepareArchiveForPublish` 不需要为 `raw.equals` 再分配一份完整缓冲。用原 `withRegularFileNoFollow` 守卫，和原快照逐块比较完整文件并读到 EOF。不同 inode、不同字节、缺失、失败仍在权限和内容判定之前触发 `changed after frame selection`。成功后仍复核新 stat 的权限、硬链接、设备及本次指针，复用原始缓冲和解析。`prepareArchive` 兼容入口仍整读及重解析；`commitWithArchive` 选帧竞争测试钩子不动。此切片不省读字节，不修改锁内摘要、发布、fsync、实际新 fd 回读，无额外临时文件。

## 独立审阅裁定

- 首帧去重键是 `(kind, key, 完整 SHA256)`；不折叠跨键的相同文本。仅在帧被接受后折叠认领，拒绝候选字节范围不参与。
- Getter 捕获产生该帧的原始 `Buffer`，带过虚拟追加和 `compact` 的 `ArchiveRead` 包装，保存最后一个空载荷行。只有整缓冲 UTF-8 已验证才走原始范围哈希。损坏回退的行坐标不能作为字节范围，必须仍给出物化帧及相同认领。
- 选中快照 absent→absent 仍允许创建；路径定位拒绝先于打开；匹配与否都读到 EOF 并保留 fd 末端 stat/close；读错误、身份或字节不等的 exit 4 先于设备/硬链接/权限/内容判断。

## 验证

- 真实命令对照，覆盖 archive claim 在历史帧内、同帧重复头（保留第一个）、不同 SHA 共前缀、只加载需要的帧、section 标题／内容归属、失败和 `compact` criteria 复用。用 `archive-selection-payload` 计数证明不需要载荷时未解码大历史。无需以减少历史扫描字节作为 B 的完成条件。
- 选帧被替换/截断/同长改字节/内容相同但 inode 替换均拒绝。复用已选快照时无额外 whole-file Buffer；锁外仍完整读。跨追加边界恢复、大小写、EOF、Unicode 和存量格式沿用现有差分与崩溃矩阵。
- 同机对切片 A 的 `body`、`compact`、`section` 做差分并分别测 `body`、`compact` 100 MB 应用和预演的 CPU、RSS、逻辑字节。冻结包根可达声明和 `cli.d.ts`，无可见格式/诊断/令牌变化。
