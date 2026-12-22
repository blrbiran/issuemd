# 第二十四轮黄金观察审计

`.dist-round24-base` 与 `.dist-round24-delivery` 双跑，只有 6 个案例 × 2 种平台策略不同：`41ddbcd3fcebdaab`、`76f28f5555ad7c69`、`8d6b6c74370ee6aa`、`cb3b08e16c69835a`、`e9a52842e907f251`、`fca75da53372fbc5`。逐例核对：均为单条 `new` 预演把实际读到的伴档内容纳入输入摘要，影响 `snapshot:`/`next:` 的 token 以及结构化视图的 `inputs`/`ifUnchanged`/`nextCommand`；退出码、ID、候选 diff、其余诊断及落盘文件无变化。暂存候选曾把伴档 inode 放进输入摘要，导致黄金重放不稳定；最终仅绑定伴档内容，应用期间仍验证该次读取的目录项。审阅中曾发现无伴档时双变化的错误优先级变动，已恢复原契约，未重录该例。

只重录这 6 个 ID。`cases.jsonl` 和 `inputs.jsonl` 逐字相同，`expectations.jsonl` 恰好 6 行不同，完整候选回放 9,346/9,346。只安装 `expectations.jsonl`、`meta.json`，原件留本机审计目录。

三份真实副本的 48 项读比较与三次 `adopt --dry-run --json` 逐字一致。`compact --closed-records --dry-run --json` 的三份 plan 均变更；前两份还分别点名 32 和 17 项缺伴档的已关闭记录，第三份只变 plan。仍无真正迁移项，未改真实台账，不能作为实际迁移或 npm 发布验收。
