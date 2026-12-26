# 第三十六轮（0.2）：伴档不在这里，不是坏了

日期：2026-12-26。用户已批准方向与两处口径变化：伴档缺失且 git 没有跟踪它时 `--strict` 不失败；空 `list` 的退出码从 1 改成 0。

## 1. 问题

用户只拿到台账、没有伴档，是常态。现在工具把它当成事故：

- 默认 `close` 被拒（exit 3），提示「改用 `--keep-body` 或 `--drop-body`」；判据多于一条时照做仍 exit 3。伴档尾部损坏时也是同一条死路。
- `check --strict` 永远失败（W278）；`check`、`close` 把不可逆的 `sync --archive-lost` 推荐给手里没有伴档的人。
- `show` 叫人「从 git 恢复」，而伴档可能从未进过 git。
- 没有开放项时 `list` exit 1，脚本把「全部关完」当成失败。

从头设计的话：台账单独就是一份能读能写的文档；伴档只装搬出去的旧内容；只有要读旧内容的操作才需要它。

## 2. 新内容写到哪：一处判断

`src/archive-destination.ts`：`newTextDestination(ledgerPath, ledger)` 回答「这份台账现在能不能把新内容写进伴档」：

| 情况 | 去处 |
|---|---|
| 平台不能写伴档（Windows） | 留在附录 |
| 台账有指针，而伴档的名字处什么都没有（`lstat` 为 ENOENT） | 留在附录 |
| 其余：没有指针（可新建）；伴档在（好的、坏的、别人的、悬空链接） | 伴档；不能写就照旧拒绝 |

1. `WriteSnapshot.archive()` 给出它，每次写入只算一次。**关闭流程里自动外移的三处**（正文备份、关闭记录收拢、批量关闭）都改问它，不再各自问平台。
2. 不另建新伴档：原伴档拷回来会覆盖它，刚写的内容就没了（已实测）。
3. 留在附录的内容用现有的旧形态（Windows 一直在用），伴档回来后 `compact --closed-records` 照常收拢。
4. 预演与应用绑定去处：预演后伴档出现或消失，应用 exit 4。
5. **明确要求搬走的命令不变**：`body --to-archive`、`compact`、`expunge`、`prune --to-archive`、`section --to-archive` 仍拒绝，它们的目的就是写伴档。
6. **要读旧内容的不变**：对已有 `record` 指针的行 `reopen`、`close --note` 等仍 exit 3。
7. 损坏的伴档仍拒绝。「Choose: --keep-body … --drop-body」只在照做真能成功时才出现，即这次关闭没有别的帧（判据条目记录、关闭备注）要写；否则只说先修复再重试。单条与批量同一规则。

**接受的限制**：缺伴档时批量关闭逐条进行，随条数平方增长（实测 CPU：20 条 0.5 s，100 条 3.6 s，300 条 24 s、595 MB；有伴档时 300 条 1.2 s）。Windows 与 `--keep-body` 早就如此。合并附录要再证明一套插入顺序，不值得为这种少见的组合做。

## 3. 「不在」与「坏了」分开报

新增 **W294**（advisory）：伴档不在，台账有内容在里面。

| 情况 | `check` |
|---|---|
| 不在，旁边没有匹配的伴档，git 索引里也没有它 | 一条 W294，`--strict` 通过 |
| 不在，但旁边另一个 `*.archive.md` 装着全部帧（台账改过名） | W278，原有的复制提示 |
| 不在，但 git 索引跟踪着它（工作区里被删） | W278，给出 `git --literal-pathspecs checkout -- '<伴档>'` |
| 在，但读不了、损坏、缺帧 | W278／W277，照旧 |

- W294 与原来缺失时的 W278 字段相同：一条，带 `file`、`ids`、`line`。
- git 只在「伴档不在且台账有指针」时问一次，失败当作不知道。稀疏检出（`S` 标记）是有意不检出，算不在。删除已经提交的，索引里没有，也算不在。
- 只有 `check` 看旁边和 git；`find`、`show`、`list` 只知道它不在，诊断一律 W294。
- **历史完整性不放松**：判断缺号能否处置（`sync --expunged`、`--skipped`）看「伴档不在且有指针」这个事实，不再靠诊断码推断，所以 W294 时照样拒绝。W282、W271 的说明改成「伴档不在这里，可能能解释其中一些」，不叫人修复。

## 4. 文案只写一份

`archive-destination.ts` 旁的一个函数给出缺伴档的说明，`check`、`show`、`list`、`find`、`reopen`、`section`、`read` 共用：

> 'x.archive.md' is not beside the ledger. If only the ledger was copied here, nothing is wrong: put that file beside it to read the text it holds

- 任何输出都不再推荐 `sync --archive-lost`；命令本身、`--help` 与参考文档保留。
- 损坏的伴档仍说从 git 恢复。
- `check --json` 的 `compaction.blocked` 用同一句。

## 5. 空 `list` exit 0

`list` 的四个出口（文本、`--json`、`--ids-only`、`--relations`）都是 0；stdout 不变（`(no issues)`、`issues: []`）。`query("list")` 的 `code` 同样。状态词未知仍 exit 2，`show` 找不到编号仍 exit 1。脚本要判断有没有条目，读 `rowCount` 或 `counts`。

## 6. 验收

1. 自建台账与伴档（不用测试者的文件）。缺伴档时默认 `close`、`--keep-body`、`--drop-body`、`--note`、批量 `close` 都 exit 0，判据一条与多条都测；不生成伴档文件。
2. 往返：缺伴档关闭 → 放回原伴档 → `compact --closed-records` → `check --strict` 通过 → `reopen` 后正文逐字节相同。重开过、旧备注在伴档里的条目再关闭加备注，编号不重复。
3. 预演后伴档出现、消失，两个方向都 exit 4，不写字节。
4. 上表每一行；git 的四种状态（未跟踪、工作区删除、已提交删除、稀疏检出）；非 git 目录。
5. 缺伴档时 `sync --expunged --ids`、`--skipped --ids` 仍拒绝。
6. 全部输出（各命令的文本与 JSON）不含 `--archive-lost`，除非用户自己运行它或看帮助。
7. 损坏的伴档：提示里的每个选项照做都成功。
8. 伴档在或台账没有指针时，输出与字节不变；`check` 不多跑 git。
9. 差分测试 `ISSUEMD_CLOSE_SEEDS=1-2000`、全量、win32 模拟、黄金逐例审计、增长与打包门禁。

## 7. 不做

不加长文件名；不删 `--archive-lost`；不给批量关闭加附录合并；不自动把附录里的内容搬回伴档（`check` 已有 `compact` 提示）。
