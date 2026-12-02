# 第四十轮 A+B：关闭工作流的安全与批量（设计）

日期：2026-12-03。来源：dogfood #259–#265（测试者在 `ae96b6f` 上测；本文按当前 HEAD 复现后的剩余部分设计）。owner 裁定（2026-12-03 会话）：#265 选 (a)、#264 选「只追加 + `--supersedes`」、#261 选位置参数多 id + 共用选项。第三档（expunge 等）另见 `2026-12-02-round39-history-hygiene-design.md`，本文不重复。

## 1. 意图

测试者每轮都碰的四件事：给未决条目「附个备注」却把它关了（#265）；在副本上预演的 plan 写到了另一个文件（#259）；owner 一次裁 24 条只能脚本循环（#261）；写错的关闭结论无法更正（#264）。另有三条读/文案小项（#263 #262 #260）。

## 2. 目标 / 非目标 / 反目标

- 目标：上述 7 条在当前 HEAD 上仍成立的部分全部关掉；所有新增行为有预演、有门禁、全有或全无。
- 非目标：`--json` 里的结构化 `alternatives` 字段（#260 判据 5，拒绝：多一个长期要维护的契约面，文案已给出可复制命令）；#259 判据 2「stderr 点名两个路径」（拒绝：token 只含哈希，不含路径原文，无法点名预演时的路径；改为说明「token 来自另一个文件或内容已变」）；批量形态下的逐条 note（以后用 manifest 补）。
- 反目标：原地改写或删除已写入的 close-note 帧；在台账外存状态。

## 3. #265 未决条目上的 `close --note` 必须显式 `--status`

- 条件：行在开放表（索引），给了 `--note` 或 `--note-file`，没有给 `--status` → exit 2，**零写入**，`--dry-run` 同样拒绝。
- 文案（逐字，`FILE`/`ID` 为实参；命令按现有 `shellQuote` 规则引用）：

  ```
  issuemd close: #ID is open; --note on an open issue closes it, so name the closed status explicitly.
    to close it:            issuemd close FILE ID --status 已修 <your other flags>
    to only record a review: put '**复核记录（YYYY-MM-DD）**：…' in a file, then issuemd body FILE ID --append --body-file PATH
  ```
  `YYYY-MM-DD` 用今天的日期；`<your other flags>` 原样写这几个字（不重放用户参数，避免引用出错）。
- 已关闭行上的 `close --note`（追加关闭复核记录）不变。
- `close --help` 的 `--note` 行改为：`close: a review note; on an open issue it closes it (requires --status), on a closed issue it appends a note`。
- **reopen 后的旧关闭记录**：不报警。`show` 判定「行在开放表且有 closeNotes」时，这些帧都早于最近一次 reopen（note 只能在关闭时或已关闭时写），因此：
  - `show --json` / `list --json --with-body` 的 `closeNotes[]` 每项加 `beforeReopen: true`（仅开放条目；已关闭条目不出现该键）。
  - 文本 `show` 的标题行写 `关闭复核记录 KEY（DATE，Ln，重开前）`。

## 4. #259 所有 `--if-plan` token 绑定台账路径

- `close --note`（开放行、已关闭行两条路径）、`compact`、`close --criteria-manifest` 的 token 值里加入与 `body --from-manifest` 相同的台账身份（同一个 helper，不复制逻辑；实现者先找出 `body --from-manifest` 用的 `ledger.path`/`parentIdentity` 计算并抽成共用函数）。
- v1 token 同样按新值计算（旧 v1 token 因此不再匹配，exit 4，重新预演即可；0.1.0 未发版，可接受）。
- 不匹配时的文案在现有「no longer matches」后补一句：`(a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on FILE)`。
- `--if-unchanged S` / `S-I` 仍**不**绑路径（#213 裁定不变）。
- 文档：`docs/spec.md` 与 `skills/issuemd/references/concurrency.md` 的表述保持「snapshot 不绑路径、`--if-plan` 绑路径」，并补一句「四个 `--if-plan` 动词一致」。测试锁住：同内容不同路径 exit 4、目标文件字节不变、不生成目标的 `*.archive.md`；同路径同内容 rc=0；不同内容 exit 4。

## 5. #261 `close` 接受多个 id

- 形态：`issuemd close FILE ID ID… [--status S] [--criteria-from-body | --no-criteria] [--keep-body | --drop-body] [--note TEXT | --note-file PATH|-] (--dry-run | --if-unchanged S[-I])`。
- 只要位置参数 ≥ 2 个 id 即为批量：
  - 每个 id 必须是开放表里的单号行；重复 id、已关闭行、合并/区间行 → exit 2，点名 id，零写入。
  - 不接受 `--criteria`/`--criteria-file`（一条判据不该给多条）、`--criteria-to-archive`、`--criteria-manifest`、`--if-plan`、`--supersedes` → exit 2。
  - 给了 `--note*` 时同样要求 `--status`（§3）。同一段 note 写给每个 id（每个 id 一帧，各自 key）。
  - **门禁必填**：不带 `--dry-run` 时必须带 `--if-unchanged`；缺则 exit 2，提示先 `--dry-run`。读了 `--note-file` 时，预演给 `S-I`（第三十九轮 #251 规则）。
- 语义：按命令行给出的 id 顺序，在内存里对同一份候选依次执行单 id 关闭的**同一套**规划逻辑（判据推断、正文备份、W264/W268/W281 拒绝、note 帧、判据条目记录）；任何一个 id 被拒，整批以该 id 的退出码退出，stderr 首行 `issuemd close: #ID: <原拒绝文案>`，**零写入**（台账与归档文件都不动）。
- 写入：全部 id 规划成功后，一次 `commitWithArchive`：所有 body 备份帧按 id 顺序一次追加到 `<stem>.archive.md`，台账一次原子替换；门禁（快照、close-note 守恒、appended note 证明、归档 payload/framing 不变）作用在最终候选上，且对每个 id 的 note 帧与条目记录都要证明。
- 回执：文本 `wrote FILE #1, #2, #3 closed as 已修 (snapshot …)`；每个 id 的正文备份行与单 id 一致；`--json` 的 `meta.extra` 带 `closed: [ids]`、`archive: {file, frames: [{key, sha256, lines, bytes, appended}], created}`、`notes: [{id, key}]`（有 note 时）。预演给 `next:` 与 `nextCommand`。
- 单 id 行为完全不变（含不需要门禁）。
- 实现方向（约束，不是代码）：把 `cmdClose` 里开放行关闭的规划部分抽成一个纯函数（输入：内存台账行、`loaded.doc`、选项、日期；输出：候选行 + 待写归档帧 + 报告片段 + commit 选项片段，或一个 CliResult 拒绝）；单 id 与批量都调用它；`commit`/`commitWithArchive` 的 `appendedNote`/`appendedItems` 选项扩展为可接受数组。不得用临时目录重放 CLI。

## 6. #264 `--supersedes KEY` 更正关闭结论

- 形态：`issuemd close FILE ID --note… --supersedes KEY`（仅单 id；已关闭行追加 note 与开放行关闭两条路径都可用）。
- `KEY` 必须是该 id 现有的 note key（`ID.N`），且该帧尚未被别的帧取代；否则 exit 2，点名可用的 key。
- 帧标记扩展：`<!-- issuemd:close-note:v1 key=ID.M supersedes=ID.N lines=L -->`（`supersedes=` 可选，位于 key 与 lines 之间）。`inventoryCloseNotes` 接受该形态；`supersedes` 指向不存在的 key、指向别的 id、或同一 key 被两帧取代 → 现有 W273（ambiguous close note history）带具体文案。旧版 issuemd 读到新标记会报 W273（安全方向，写进 spec/compaction 文档）。
- 旧帧原样保留（只追加）。`show --json` 的 `closeNotes[]`：新帧带 `supersedes: "ID.N"`，被取代的帧带 `supersededBy: "ID.M"`；文本 `show` 在被取代帧标题后加 `，已被 ID.M 取代`。
- 去重（#234 规则的扩展）：带 `--supersedes` 的调用总是写新帧（它的意义在于标记），唯一例外是最新帧已经 `supersedes` 同一个 KEY 且文本相同 → `(no changes)`、`duplicate:true`（重放幂等）。
- plan token 值包含 `supersedes`。

## 7. #263 `list --all` 与关闭状态过滤

- `list FILE --all [--status S] [--priority P] [--expand] [--json]`：一次解析，先开放表后已关闭表；`--json` 为 `table: "all"`，`issues[]` 每项多一个 `table: "open" | "closed"`，`rowCount`/`issueCount` 为两表之和，唯一 `snapshot`。文本输出两段之间空一行，已关闭段格式与 `--closed` 相同。
- `--all` 与 `--closed` 同给 → exit 2。
- `list --status <关闭类状态>`（未给 `--closed`/`--all`）：自动读已关闭表，不再报错（stderr 不打 note）。开放类状态 + `--closed` 仍按现规则拒绝。
- 修 bug：任何 `list` 以非 0 退出时，`--json` 的 stdout 必须是错误信封（`ok:false` + `error`），不得是看起来成功的空列表信封。
- help 与 `reading.md` 同步。

## 8. #262 剩余：append 拒绝文案可执行 + 预演提示 W281

- `body --append`（无 `--before`）因「判据边界提示增加」被拒时，若追加文本的首个非空行是整句粗体（句子形，`sentenceLabels` 判定为句子），文案改为：
  `issuemd body: append would change or obscure criteria for #ID at Ln: the first line '**…**' reads as a sentence, not a label, so the list after it could continue the criteria; start the text with a label line ('**复核记录（YYYY-MM-DD）**：…' or any '**名称**：…'), or insert it before the criteria with --before 验收判据`
  其他原因被拒时，文案末尾补同样的两条出路（不含「reads as a sentence」一句）。
- `body --append`/`--body-file` 的预演：若候选新增 W281（与真写时的 note 同一判定），预演的 stderr 也打出同一行 `note: #ID criteria list continues at Ln under another label (W281); …`，`--json` 的 `warnings` 含 W281。

## 9. #260 剩余：两处拒绝文案

- `--before LABEL` 未命中：候选列表每行 `**名称** (Ln[, Ln…])`，重复者行尾加 `— ×K, add --occurrence N`；判据类标签行尾加 `(criteria)`；列表顺序为正文顺序；保留现有近似建议。
- `close --criteria-file` 多行：
  - 正文有非空 `**验收判据**` 时：`issuemd close: --criteria-file has N lines and a table cell holds one. Use --criteria-from-body (the body's **验收判据** has the items), or join them with '；' into one --criteria line. A multi-line criteria file works with 'issuemd criteria' and 'issuemd narrow', which edit the body.`
  - 没有时：去掉 `--criteria-from-body` 那句，其余相同，并保留 `--keep-body` 出路。
  - 判断需要行信息，因此此检查移到 `openLedger` 之后（退出码仍 2）。

## 10. 文档与契约

- 新增/改变的对外行为写进 `docs/spec.md`、`skills/issuemd/references/{writing,reading,concurrency,new-and-close}.md`、`close --help`/`list --help`、`skills/issuemd/SKILL.md`（若其命令表涉及）。
- 有意行为变化清单（handoff 用）：开放行 `close --note` 无 `--status` exit 2；所有 `--if-plan` 绑路径（旧 v1/v2 token 跨文件不再可用）；`close` 多 id；`--supersedes` 与新标记；`list --all`、`--status <关闭类>` 自动读已关闭表；`closeNotes[].beforeReopen/supersedes/supersededBy`。

## 11. 测试矩阵（每节至少）

- §3：开放行 `--note` 无 `--status` exit 2 + 文案两条命令 + 台账字节不变；`--status 已修 --note` 照旧；已关闭行 `--note` 照旧；reopen 后 `show --json` `beforeReopen:true`、文本含「重开前」。
- §4：四个动词 × {同内容不同路径 exit 4 且目标不变、不生成 archive；同路径 rc=0；不同内容 exit 4}。
- §5：3 个 id 成功（一次写、归档 3 帧、回执）；第 3 个有 W264 → 整批 exit 2 零写入（台账与归档 SHA 不变）；重复 id、已关闭 id、缺门禁、`--criteria` 均 exit 2；note-file 给 `S-I`；单 id 无门禁仍可写。
- §6：`--supersedes` 写新帧带属性；show JSON 双向标记；错误 KEY exit 2；dangling / 重复取代 → W273；重放去重。
- §7：`--all` 计数之和、单一 snapshot、`table` 字段；`--status 已修` 自动读已关闭表；`--all --closed` exit 2；非 0 退出的 JSON 信封。
- §8：句子形首行文案；W281 预演提示。§9：重复标签行号与 `--occurrence`；`--criteria-file` 两种文案。
