# 第二十九轮：归档依赖只有一个定义；命令行收敛；CI 发布

来源：测试者台账 #489–#497（在 `main` 上全部复现）与用户的发布要求。用户已裁定四点：`reopen` 缺判据帧拒绝、缺复核帧放行并提示；`check` 不探测写权限；发布要经人批准（先定为 npm 暂存加 2FA，后按用户实际配置改为 GitHub `npm` 环境审批，见 §6）；真实台账迁移前先发 rc。

## 1. 归档依赖闭包（#489、#490）

**问题。** 「台账依赖的帧是否齐全」由各处自己遍历，深度不一：`check` 找同目录伴档时漏传 record 指针；`sync --archive-lost` 只看根帧；`archive --adopt` 看根帧和正文里的 evidence，漏 record 成员。

**设计。** 新叶子模块 `src/frame-dependencies.ts`：

- `frameDependencies(kind, key, payload)`：一个帧直接依赖哪些帧。`record` → 载荷列出的成员（载荷不规范返回 `problem`）；`body` → 本号可见、带指针标签的 evidence 指针；其他种类没有。
- `resolveDependencies(claims, find, dependenciesOf)`：从台账指针出发展开到底，按发现顺序返回每一项 `{claim, frame}` 或 `{claim, owner?, problem}`；`owner` 是引出它的帧。同一帧只展开一次。
- `describeDependencyProblem(item)`：缺失／重复／载荷不规范的唯一说法，成员写明属于哪个 record 或 body。

record 载荷的编解码（`parseRecordPayload`、`serializeRecordPayload`、`RecordMember`）随之移入该模块；close-note 指针行的读写移入叶子模块 `record-pointer.ts`，避免 `archive-file.ts` 反向依赖 `closed-record.ts`。

**使用者。**

| 使用者 | 变化 |
|---|---|
| `archive --adopt` | 删除自己的遍历；任何一项有问题即 exit 3、零写入、不给 `--if-plan`。退役控制帧的检查保留，对解析出的每个帧执行 |
| `missingArchiveRecovery`（`check` 与 `--archive-lost` 共用） | 同目录伴档「holds every frame」= 闭包无缺失且无坏载荷；可执行的 `--adopt` 建议还要求每项唯一 |
| `check` 的 W278 | 改传 `reliedPointers(ledger)`，与 `--archive-lost`、`--adopt` 同一指针集 |
| `issueArchiveHistoryProblem` | 不改：它已复用成员解析与更严的正文检查，换成闭包只会多扫一遍（审阅第 13 条） |
| `check` 逐帧 W278 | 成员仍逐个报；新增第三层：已关闭正文引用的 evidence 帧缺失也报 W278（审阅第 5 条）。扫描时只记下含 evidence 标记的正文，别的正文不载入 |

同目录伴档扫描仍是流式：每帧只留 `{kind, key, sha256}` 与它的直接依赖，载荷用完即弃。只有自己的伴档缺失时才扫描（现状），文件数与大小上限不变。

**同目录伴档不完整。** 分两种：

- 台账直接指向的帧都在、只缺它们依赖的帧（如少一条复核）：`--adopt` 拒绝，`--archive-lost` 也继续拒绝。为一个帧放弃全部归档是最坏的结果（审阅第 2 条）。文案点名缺项，并给出实测可行的保留办法：把它复制成 `<stem>.archive.md`、把第 2 行改成 `ledger=<新名>`，之后 `check` 只报真正缺的帧。
- 只有部分直接指向的帧：不推荐它，`--archive-lost` 照旧可用，但两处都点名一个文件和一个缺项。这句话对没有 record 的旧台账同样出现，是旧形态唯一的文案变化。

**不改。** 普通归档写入的前置检查只看根帧：根帧缺失说明伴档是旧副本，继续追加会掩盖回退；单个成员缺失不是这种情形，拒绝会让一条旧记录的丢失卡住整本台账。

## 2. `reopen` 的成员缺失（#496）

`reopen` 会拆掉 record，所以要先看成员：

- **正文帧**：现状（exit 3，`--skeleton` 出口）。
- **判据帧**：缺失、重复时 exit 3，点名帧，给出口 `close FILE ID --criteria "TEXT" --replace-archived-criteria`，与已有的「判据已外移但读不到」同一处拒绝、同一出口。现状是静默删掉指针，丢失从此查不到。帧里存的是条目边界，单元格本身完整，所以出口不要求找回文件。
- **复核帧**：放行。指针随重开回到附录，W278 继续报，没有静默丢失；预演和回执加 `note:` 点名缺的帧。重开后它从 record 成员变成台账直接指向的帧，会让普通归档写入的前置检查拒绝**整本**台账的写入（审阅第 1 条，已复现）。所以开放项的复核指针标为 `history`，前置检查不看它：重开前后它都只是 W278。整个文件缺失时仍计入，不会另起一份新归档。
- **正文里的 evidence 帧**：exit 3 并点名。没有找回以外的出口：放行会留下一个指不到帧的正文标记，挡住之后的归档写入。单帧登记命令不在本轮。
- **旧理由**：拒绝没有出口（`--archive-lost` 只管整个文件缺失），会让一条丢失的旧复核挡住重新开工。

**出口要真能走通。** `close --criteria TEXT --replace-archived-criteria` 在 TEXT 与现单元格相同时返回 `(no changes)`，指针还在；正文帧也缺时更早就被拒。改为：带该选项、本号有判据指针、该帧读不到时，先于「已是目标状态」的判断处理，去掉指针。同文字时不从单元格猜条目，也不写新的判据帧（猜出的边界不能记成已证明的），回执说明边界未知；不同文字维持现有的更正行为。要重新写明条目用 `issuemd criteria FILE ID --criteria-file … --replace-archived-criteria`。帧可读时维持 `(no changes)`。

## 3. `check` 不探测写权限（#491）

`archiveWriteFileChecks` 拆开：文件形态（设备、硬链接）留在两条路径；`accessSync` 只在 `prepareArchive` 一侧。`probeArchive` 是只读建议用的，不再碰权限。`check --json.compaction` 删 `probeDenied`；`blocked` 只表达台账与伴档的事实（缺失、损坏、属主不符、平台不支持）。写命令在 EPERM 下照旧 exit 2、零写入，`ArchiveRefusal.probeDenied` 保留给它们。

## 4. 带序号的复核标签（#495、#497）

名字保持精确匹配，不把 `基名 2` 算作 `基名` 的第二处：`--occurrence` 只数同名标签；带序号的名字不会随归档或插入漂移，比位置序号更适合引用。

新模块 `src/label-selection.ts`：

- `numberedCopies(wanted, labels)`：`wanted` 属于复核族日期标签时，返回同基名、名字不同的现有标签（含基名本身）。非复核族返回空，避免把「方案 2」当成「方案」的副本。
- `occurrenceOutOfRange(...)`：越界的唯一文案，`show --label`、`body --before`／`--relabel`／`--drop-block`／`--block`／`--move-evidence` 共用；有同基名标签时追加 `; repeated review labels are numbered: use **X 2** (L63)`。
- 未命中时，`suggestLabel` 的建议之外同样列出同基名标签（现在问 `… 9` 只建议基名，看不到 `… 2`）。

文档补一句：重复的日期复核标签会改名为 `… 2`，之后用这个全名引用，`relabeled.to` 就是它。

## 5. 命令行文案（#492、#493、#494）

- **#492**：凡接受 `--if-unchanged` 的命令，预演给出的都是 `S-I`（`archive --adopt`、`compact`、`close --note` 等只用 `--if-plan`，不在此列）。帮助、usage、拒绝文案、`docs/spec.md` 的命令行与 skill 一律写 `S-I`；裸 `S` 仍按现状兼容，只在 `--if-unchanged` 自己的说明里提一次。新增测试：usage 与 skill 里 `--if-unchanged` 的占位只能是 `S-I`，禁止 `SNAPSHOT`。
- **#493**：已知命令上的未知选项统一为 `issuemd <cmd>: Unknown option '--x'.`，近似时加 did-you-mean，否则加 `Try 'issuemd <cmd> --help'.` 与 usage。Node 的 `To specify a positional…` 只在命令名未知，或选项其实是文字时出现（单个短横、含空格，如以 `-` 开头的标题）。`find` 的模式提示不变。`SKILL.md` 与 `reading.md` 写明 `list --closed`／`--all`。
- **#494**：`show ID --archived --json` 仍 exit 2，文案改为：`--archived` 无 `--label` 时只输出文本；JSON 读法是 `show FILE ID --json` 的 `body.content`。帮助、规格、`reading.md` 同步。

## 6. 发布流水线

- `ci.yml` 增加 `workflow_call`；`release.yml` 以它为门禁，不抄第二份。`ci.yml` 的手动 `release` job 移入 `release.yml`。
- `release.yml`：`push: tags: v*` 正式走；`workflow_dispatch` 是演练，走到打包校验为止。
  1. `gates`：调用 `ci.yml`。
  2. `pack`：`scripts/release-check.mjs TAG` 核对 tag 等于 `v` + `package.json` 版本、`CHANGELOG.md` 有该版本小节、提交在 `main` 上，并输出 dist-tag（含 `-` 的预发布版为 `next`，否则 `latest`）；`npm pack` 一次；`pack-consumer-check.mjs --tarball` 校验这个 tgz；上传为 artifact。
  3. `publish`：只在 tag 触发时运行；声明 `environment: npm`；只下载 artifact，不检出仓库、不装依赖；`id-token: write` 只给这一个 job；`npm publish ./x.tgz --tag <dist-tag>`。
- 批准点是 GitHub 的 `npm` 环境：必须由指定的人批准，管理员不能绕过，只接受 `v*` tag。npm 的信任登记绑定工作流文件名与环境名，允许 `npm publish`。
- 被 `ci.yml` 调用时并发组带调用方工作流名，演练与 `main` 的 CI 互不取消；nightly 不是发布门禁。演练用「当前版本应得的 tag」跑同一套核对。
- 版本改为 `0.2.0-rc.1`，正式版另改。推 tag 与批准由用户做；环境与信任登记用户已完成。

## 7. 验收

- 台账各条的最小复现写成回归测试，先红后绿；另加：伴档缺 evidence 帧（record → body → evidence 三层）、部分匹配的提示、复核族以外的带数字标签不受影响、同文字 `--replace-archived-criteria`。
- 三种成员种类 × 缺失：`--adopt`、`check`、`--archive-lost` 三处结论一致。
- 黄金差异逐例归类，只允许：§1 的 adopt 拒绝、W278 与 `--archive-lost` 文案、§3 的字段与措辞、§4–§5 的文案、§2 的新拒绝与提示。其余为缺陷。
- 没有 record 的旧形态，`adopt` 与 W278 行为不变。
- 三份真实副本 `check --json` 前后对比，差异只来自 §3。

## 8. 不做

`--label 基名 --occurrence N` 跨名计数；`show --archived --json` 的新字段；单个丢失帧的登记命令；重写参数解析；收养残缺伴档。

## 9. 独立审阅的处置

13 条全部核实。采纳：2、3、4、5（`check` 与 `reopen` 的拒绝；不加登记出口）、6（两种指针行的编解码都下沉到 `record-pointer.ts`，全仓库无模块环）、7、8、9、10、12、13。第 1 条的事实成立，改法不同：审阅建议把读不到的复核指针改写成丢失记录行，这会在没有确认的情况下把可恢复的状态写死，也违背「指针保留、W278 继续报」的裁定，所以改前置检查的范围。第 11 条不做：`--adopt` 对完全相同的重复帧维持现有拒绝。

## 10. 实现审阅的处置

四条全部采纳，先补失败的测试：保留办法的文案按台账所在目录取伴档名，不再依赖当前目录；开放项丢失的复核在同目录伴档判断里也只算一个缺项，不放行 `--archive-lost`；归档文件整体缺失、改名或不可读时不走「去掉判据指针」，仍要求修文件；标签提示不再把已建议的名字称作 other。审阅另测到第三层的代价：47 MB 归档、600 个正文全带 evidence 的极端情形，`check` 约由 0.9 秒增至 1.9 秒；不带 evidence 的正文不载入，接受。
