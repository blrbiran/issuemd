# 第二十九轮：归档依赖只有一个定义；命令行收敛；CI 暂存发布

来源：测试者台账 #489–#497（在 `main` 上全部复现）与用户的发布要求。用户已裁定四点：`reopen` 缺判据帧拒绝、缺复核帧放行并提示；`check` 不探测写权限；发布走 npm 暂存加 2FA；真实台账迁移前先发 rc。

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
| `issueArchiveHistoryProblem` | record 到成员的一段改用闭包；正文内的严格检查（畸形指针、丢失记录）仍由 `resolveBodyEvidence` 负责，它回答的是「能否证明没有历史」，比「帧是否在」更严 |
| `check` 逐帧 W278 | 不变：继续用 `resolveRecordFrames` 逐成员报，文案不同但成员规则同源 |

同目录伴档扫描仍是流式：每帧只留 `{kind, key, sha256}` 与它的直接依赖，载荷用完即弃。只有自己的伴档缺失时才扫描（现状），文件数与大小上限不变。

**部分匹配。** 同目录伴档含部分但不是全部依赖时，不推荐它，也不拦 `--archive-lost`（现状），但两处都要说出来：`'old.archive.md' beside it lacks close-note 2.1 (a member of record 2)`。只对「至少含一个台账直接指向的帧、属主头合法」的伴档说，最多点名一个文件和一个缺项。`--archive-lost` 不可逆，用户应在确认前知道旁边还有残本。

**不改。** 普通归档写入的前置检查只看根帧：根帧缺失说明伴档是旧副本，继续追加会掩盖回退；单个成员缺失不是这种情形，拒绝会让一条旧记录的丢失卡住整本台账。

## 2. `reopen` 的成员缺失（#496）

`reopen` 会拆掉 record，所以要先看成员：

- **正文帧**：现状（exit 3，`--skeleton` 出口）。
- **判据帧**：缺失、重复时 exit 3，点名帧，给出口 `close FILE ID --criteria "TEXT" --replace-archived-criteria`，与已有的「判据已外移但读不到」同一处拒绝、同一出口。现状是静默删掉指针，丢失从此查不到。帧里存的是条目边界，单元格本身完整，所以出口不要求找回文件。
- **复核帧**：放行。指针随重开回到附录，W278 继续报，没有静默丢失；预演和回执加 `note:` 点名缺的帧。拒绝没有出口（`--archive-lost` 只管整个文件缺失），会让一条丢失的旧复核挡住重新开工。

**出口要真能走通。** `close --criteria TEXT --replace-archived-criteria` 在 TEXT 与现单元格相同时返回 `(no changes)`，指针还在。改为：该选项下，单元格相同但本号仍有判据指针，且该帧读不到时，照样去掉指针（record 重写为不含该成员）。帧可读时维持 `(no changes)`。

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

- **#492**：预演给出的令牌都是 `S-I`，所有写命令都接受它。帮助、usage、拒绝文案、`docs/spec.md` 的命令行与 skill 一律写 `S-I`；裸 `S` 仍按现状兼容，只在 `--if-unchanged` 自己的说明里提一次。新增测试：usage 与 skill 里 `--if-unchanged` 的占位只能是 `S-I`，禁止 `SNAPSHOT`。
- **#493**：已知命令上的未知选项统一为 `issuemd <cmd>: Unknown option '--x'.`，近似时加 did-you-mean，否则加 `Try 'issuemd <cmd> --help'.` 与 usage。Node 的 `To specify a positional…` 只在命令名未知时出现。`find` 的模式提示不变。`SKILL.md` 与 `reading.md` 写明 `list --closed`／`--all`。
- **#494**：`show ID --archived --json` 仍 exit 2，文案改为：`--archived` 无 `--label` 时只输出文本；JSON 读法是 `show FILE ID --json` 的 `body.content`。帮助、规格、`reading.md` 同步。

## 6. 发布流水线

- `ci.yml` 增加 `workflow_call`；`release.yml` 以它为门禁，不抄第二份。`ci.yml` 的手动 `release` job 移入 `release.yml`。
- `release.yml`：`push: tags: v*` 正式走；`workflow_dispatch` 是演练，走到打包校验为止。
  1. `gates`：调用 `ci.yml`。
  2. `pack`：`scripts/release-check.mjs TAG` 核对 tag 等于 `v` + `package.json` 版本、`CHANGELOG.md` 有该版本小节、提交在 `main` 上，并输出 dist-tag（含 `-` 的预发布版为 `next`，否则 `latest`）；`npm pack` 一次；`pack-consumer-check.mjs --tarball` 校验这个 tgz；上传为 artifact。
  3. `stage`：只在 tag 触发时运行；只下载 artifact，不检出仓库、不装依赖；`id-token: write` 只给这一个 job；`npm stage publish ./x.tgz --tag <dist-tag>`。
- 人在 npm 上用 2FA 批准后才公开。信任配置只开暂存、不开直接发布，所以工作流被攻破也发不出去。
- 版本改为 `0.2.0-rc.1`，正式版另改。推 tag、配置信任关系、批准都由用户做。

## 7. 验收

- 台账各条的最小复现写成回归测试，先红后绿；另加：伴档缺 evidence 帧（record → body → evidence 三层）、部分匹配的提示、复核族以外的带数字标签不受影响、同文字 `--replace-archived-criteria`。
- 三种成员种类 × 缺失／重复／坏载荷：`--adopt`、`check`、`--archive-lost` 三处结论一致。
- 黄金差异逐例归类，只允许：§3 的字段与措辞、§4–§5 的文案、§2 的新拒绝与提示。其余为缺陷。
- 没有 record 的旧形态，`adopt` 与 W278 行为不变。
- 三份真实副本 `check --json` 前后对比，差异只来自 §3。

## 8. 不做

`--label 基名 --occurrence N` 跨名计数；`show --archived --json` 的新字段；单个丢失帧的登记命令；重写参数解析；收养残缺伴档。
