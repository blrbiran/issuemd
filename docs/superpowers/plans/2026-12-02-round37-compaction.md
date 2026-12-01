# 第三十七轮 C：台账精简 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal：** 用 issuemd 自己的命令，把开放项的旧轮次块、整节、已关闭项的长判据搬进 `<stem>.archive.md`，原位留指针。搬走后可读、可搬回、逐字节守恒。另提供 `compact`，把以上几类合成一次提交。

**Architecture：** 外移逻辑分两层：
- 纯函数层（`src/compaction.ts`、`src/criteria-source.ts`）在内存台账上算出「候选行 + 帧列表 + 预演条目」；
- 各入口（`body`、`section`、`close`、`compact`）只做接线，统一经 `commitWithArchive`（第三十六轮写入协议）一次提交。

指针模型扩展为四种 kind，读视图、`check`、守卫都按 `(kind, key)` 处理。

**Tech Stack：** TypeScript（Node ≥ 20）；测试用 `node:test`，`npm test` 先编译到 `.dist-test/` 再运行；无新依赖。

**Spec：** `docs/superpowers/specs/2026-12-02-round37-compaction-design.md`。§15 优先于 §14，§14 优先于前文。上位设计为 `2026-12-01-round36-archive-file-design.md`（§17 优先）。

## Global Constraints

- **基线**：第三十七轮分支 X（`fix/round37-read-hints`）与 Y（`fix/round37-criteria-labels`）都已合入 `main` 之后，从 `main` 开 `feat/round37-compaction`。spec 提交已在该分支上，rebase 即可。
- **帧头不加字段**：`FRAME_MARKER` 不变，人读信息只放帧标题行。
- **标记写法**：`<!-- issuemd:archived kind=<body|evidence|section|criteria> key=<id|s-12hex> sha256=<16hex> -->`。
- **可见指针标签**：`外移记录`；同一位置的第 k 个（k ≥ 2）用 `外移记录 k`。可见行写「归档文件」，不写文件名。
- **判据外移**：
  - 单元格后缀固定为 `（全文已外移）`；
  - `--summary auto` 的文本为 `N 条判据`。
- **门禁**：所有外移写入都必须带 `--dry-run`，或者 `--if-unchanged S`（单 id、section、`--all-open`）/`--if-plan TOKEN`（criteria manifest、`compact`）。
- **退出码**：按 spec §11。
- **测试钩子**：只在 `ISSUEMD_TEST_HOOKS=1` 时生效。
- **测试与验证**：
  - 每个任务都先写失败用例，并确认它失败的原因是对的，再写实现；
  - 提交前 `npm run typecheck` 与 `TZ=UTC npm test` 全绿；
  - round17 的计时基准在高负载下偶发超时，单独重跑即可。
- **提交**：提交信息结尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- **只读对象**：真实台账（`../issuemd_dogfooding`、`../cafe_dogfooding`、`../orca_archived_files`）只读，演练只在 scratchpad 副本上做。

## Review Focus

1. 正文里有 CRLF 行、只含空白的行、紧贴的块，外移后再搬回，台账必须逐字节相同 → Task 3 用例 `evidence round-trip is byte-identical on whitespace-only and CRLF lines`。
2. 同一 id 分两次外移，中间夹着保留块，然后全部搬回 → 顺序与字节都复原 → Task 3 用例 `two compactions then restore all`。
3. 台账里有指针，但归档文件被删了或未提交，此时跑任意外移 → exit 3，不新建文件 → Task 1 用例 `relied counts evidence and section markers`。
4. 用户手工删掉指针块后 `check` → 帧以 W279 汇总报出，不静默 → Task 7 用例 `hand-deleted pointer surfaces as W279`。
5. `--all-open` 中某个 id 的轮次无法排序 → 只跳过该 id，其他 id 照常写入，预演里点名 → Task 4 用例 `all-open skips unordered ids`。

---

### Task 1：指针模型（kind 感知）

**Files：**
- Modify：`src/ledger.ts`（`ARCHIVED_POINTER`、`ArchivedPointer`、`archivedPointers`），新增 `inPlaceMarkers`
- Modify：`src/archive-file.ts`（`FrameInput.kind` 扩成 `"body"|"evidence"|"section"|"criteria"`，按 kind 生成帧标题）
- Modify：`src/ledger-edit.ts`（`rewritePointers`/`setArchivedPointer`/`removeArchivedPointer` 只处理附录里的 body/criteria）
- Modify：`src/ledger-check.ts`（W278，按 spec §15.1）
- Modify：`src/cli.ts`（reopen、close 续做、prune、`commitWithArchive` 的 `relied`，按 spec §4.0 表格与 §15.8）
- Test：`src/round37-pointer-kinds.test.ts`

**Interfaces：**
- 产出：
  - `type ArchivedPointer = { kind: "body"|"evidence"|"section"|"criteria"; id: string; sha16: string; line: number }`。section 的 `id` 字段承载 `s-…` key。
  - `archivedPointers(ledger)`：只返回附录指针块里的 body/criteria。
  - `inPlaceMarkers(ledger): ArchivedPointer[]`：返回开放项正文里的 evidence 标记、节标题之后的 section 标记，以及 kept-body 载荷里的全部标记，每项带 `inKeptBody: boolean`。
  - `archiveFrameHeading(kind, key, extra?: {label?: string; title?: string; blocks?: number})`。

- [ ] **Step 1：写失败用例**
  - `criteria pointer beside body pointer is not a duplicate`：同一 id 有 body 和 criteria 两个指针 → `check` 无 W278，reopen 不因「2 archive pointers」exit 3。
  - `rewritePointers leaves section markers in place`：附录 H3 下的 section 标记，在另一个 id 默认 close 之后，行位置不变。
  - `two evidence runs for one id are not W278`：同 key、不同 sha16 → 无 W278；同一 `(kind, key, sha16)` 出现两次 → W278。
  - `relied counts evidence and section markers`：台账只有 evidence 标记、归档文件不存在时，默认 close 另一个 id → exit 3，目录里没有新建的 `.archive.md`。
  - `marker inside kept body is relied on`：kept-body 载荷里的 evidence 标记计入 relied。
  - `FrameInput accepts new kinds`：序列化与解析往返，帧标题与 spec §3 的表格一致。
- [ ] **Step 2：跑用例，确认失败**：`npm run build:test && node --test .dist-test/src/round37-pointer-kinds.test.js`（以 `package.json` 的脚本为准），预期 FAIL。
- [ ] **Step 3：实现**，按上面的 Interfaces 与 spec §4.0、§15.1、§15.8。
- [ ] **Step 4：跑全量**：`npm run typecheck && TZ=UTC npm test` 全绿。
- [ ] **Step 5：提交** `feat(archive): kind-aware archive pointers (body/evidence/section/criteria)`

### Task 2：轮次分类与排序（纯函数）

**Files：**
- Create：`src/compaction.ts`
- Test：`src/round37-classify.test.ts`、`src/fixtures/round37-labels.json`（从三份真实台账导出的标签与预期分类，只取标签文本）

**Interfaces：**
- 产出：
  - `type LabelClass = "round" | "stop" | "continue" | "other"`
  - `classifyLabel(label: string, sentence: boolean): LabelClass`（spec §5.1 + §15.3）
  - `type RoundOrder = { date?: string; round?: number }`
  - `roundOrder(label: string): RoundOrder`：支持中文数字到一百九十九，覆盖「第一百零三轮」这类写法
  - `comparable(a: RoundOrder, b: RoundOrder): boolean`（§15.4）
  - `type RoundBlock = { label: string; line: number; from: number; to: number; order: RoundOrder; riding: string[]; managed?: string }`。`from`/`to` 是 0-based 半开区间，不含尾随空行；`managed` 是不可搬走的原因。
  - `roundBlocks(ledger, id): { blocks: RoundBlock[]; stops: {label: string; line: number}[] }`：块遇到任何标题行即结束（§15.9）

- [ ] **Step 1：写失败用例**
  - `classifyLabel` 对 fixture 的每一项与预期一致。fixture 必须包含二审列出的全部样例：orca #498/#508/#518/#527/#543/#576，cafe #127/#176/#200/#266，dogfood #104/#115/#123/#124/#127/#134/#159/#213。另加一审样例：`第五十八轮 owner 裁定` → stop；`历史轮次复核（外置）` → stop；`本轮实测（…）` → continue；`判据 3 未达标` → stop；`复核结果总表` → other；`第四十三轮复核（…）：判据 1/2 仍红` → round。
  - `roundOrder`：`第五十五轮复核（2026-11-30，HEAD x）` → `{date:"2026-11-30", round:55}`；`2026-12-01 复核` → `{date:"2026-12-01"}`。
  - `comparable`：只有日期 vs 只有轮次 → false；双方都有日期 → true。
  - `roundBlocks`：随行标签记入 `riding`；含 `#issuemd-evidence-` 链接的块带上 `managed`；遇到 `####` 标题即结束。
- [ ] **Step 2：跑用例，确认失败**（模块不存在）。
- [ ] **Step 3：实现。** 生成 fixture 的方法：用 `issuemd list <real> --json --with-body --fields labels` 导出标签，再逐条人工标注预期分类。导出与标注都写在测试数据里，不在运行时读真实台账。
- [ ] **Step 4：全绿。**
- [ ] **Step 5：提交** `feat(compaction): round-block classifier and ordering`

### Task 3：evidence 外移与搬回（纯函数）

**Files：**
- Modify：`src/compaction.ts`
- Test：`src/round37-evidence-plan.test.ts`

**Interfaces：**
- 消费：Task 1 的 `inPlaceMarkers`、`archiveFrameHeading`；Task 2 的 `roundBlocks`。
- 产出：
  - `type EvidenceSelect = { keepLatest: number; keep: string[] } | { block: string[]; occurrence?: number }`
  - `type PlannedRun = { id: string; from: number; to: number; blocks: RoundBlock[]; payload: string[]; sha256: string; pointer: string[] }`
  - `type EvidencePlan = { id: string; runs: PlannedRun[]; kept: {label: string; reason: string}[]; skipped: {label: string; reason: string}[]; unordered?: boolean }`
  - `planEvidenceMove(ledger, id, select): EvidencePlan | { error: string; code: 2|3 }`
  - `applyEvidencePlans(lines: string[], plans: EvidencePlan[]): string[]`：从后往前替换，行号不漂移。
  - `planEvidenceRestore(ledger, id, frames: Frame[]): { lines: string[] } | { error: string; code: 2|3 }`
  - `conservationProblem(original: string[], candidate: string[], restored: {pointerLine: number; payload: string[]}[]): string | undefined`

- [ ] **Step 1：写失败用例**
  - `keep-latest 1 keeps the newest by order not position`：轮次块按文档顺序为 63、57 → 搬走 57。
  - `kept block splits runs`：块 A、K（`--keep`）、B → 两个 run、两个指针块，标签为 `外移记录`、`外移记录 2`。
  - `evidence round-trip is byte-identical on whitespace-only and CRLF lines`：用含 `"  "` 行、含 `\r` 结尾行的正文，apply 后再 restore，结果与原文逐元素相等。
  - `two compactions then restore all`：第二次外移时第一次的指针块不是候选；全部搬回后与原文相同。
  - `stop and managed blocks never move`：骨架标签、判据族标签、含受控行的块出现在 `kept`/`skipped` 里，并带原因。
  - `--block on a stop label is code 2`；`--block` 指向含受控内容的块 → code 3；`keepLatest 0` → code 2。
  - `merged open row is code 2`。
  - `unordered id`：存在不可比的一对 → `{unordered:true}`，没有 runs。
- [ ] **Step 2：跑用例，确认失败。**
- [ ] **Step 3：实现。** 指针块两行替换 `[from, to)`，区间不含尾随空行（spec §4.1）。payload 取 `lines.slice(from, to)`，不做任何规范化。
- [ ] **Step 4：全绿。**
- [ ] **Step 5：提交** `feat(compaction): plan, apply and restore evidence runs`

### Task 4：`body --to-archive` / `--all-open` / `--from-archive` 接线

**Files：**
- Modify：`src/cli.ts`（`body` 的 usage/options/help；`commitWithArchive` 增加 `beforePublish?: (lockedLines: string[], lockedArchive: ParsedArchive | undefined) => string | undefined`，返回字符串即 exit 3）
- Test：`src/round37-body-archive-cli.test.ts`

**Interfaces：**
- 消费：Task 3 的全部函数。
- 产出：`commitWithArchive(..., options & { beforePublish? })`。Task 8、9、10 复用它。

- [ ] **Step 1：写失败用例**
  - `dry-run prints moves with excerpts`：stderr 的格式按 spec §5.5（`#ID move Lx-Ly (n lines, b bytes) **label** [order]`、首行摘录、`riding labels:`、`total:` 行）；`--json` 的 `items[].runs[].blocks[].lines` 是全文。
  - `归档部分不打印载荷 diff`：dry-run 的 stdout 不含载荷正文行（以 `+` 开头的载荷行），只有帧头摘要。
  - `apply then from-archive is byte-identical`：台账字节与外移前相同；归档文件帧数为 run 数。
  - `all-open skips unordered ids`：一个 id 乱序、一个 id 可排序 → 后者写入，前者在 stderr 被点名，exit 0。
  - `all-open: structural error in one id writes nothing`：exit 3，台账字节不变。
  - `requires --dry-run or --if-unchanged`：exit 2。
  - `closed id --to-archive is 2`；`--from-archive` 帧缺失 → 3。
  - `rerun after success is (no changes)`。
- [ ] **Step 2：跑用例，确认失败。**
- [ ] **Step 3：实现接线。** `beforePublish` 在锁内重算 `conservationProblem`。
- [ ] **Step 4：全绿。**
- [ ] **Step 5：提交** `feat(body): --to-archive / --all-open / --from-archive`

### Task 5：归档帧中的引用计为保留号

**Files：**
- Modify：`src/ledger-search.ts`（`reservedProseReferences` 增加可选参数 `archive?: ParsedArchive`）、`src/drop.ts`（`allocation`）、`src/cli.ts`（`new`、`freedIds` 的调用方传入归档）
- Test：`src/round37-reservation.test.ts`

**Interfaces：**
- 产出：`reservedProseReferences(ledger, archive?)`。evidence/section/criteria 帧载荷里的 `#N` 按同样的散文规则计入保留号；body 帧不计（已有口径）。

- [ ] **Step 1：写失败用例**
  - `new skips an id cited only in moved evidence`：外移后 `new` 分配的编号跳过该号，并给出 note。
  - `freedIds after evidence move is empty`。
  - `unreadable archive file: new warns and still allocates`。
- [ ] **Step 2–4：** 确认失败 → 实现 → 全绿。
- [ ] **Step 5：提交** `feat(allocation): references in archived frames stay reserved`

### Task 6：标记消失守卫

**Files：**
- Modify：`src/cli.ts`（`gateCandidate`；`body` 新增 `--allow-archived-drop`；manifest 的 `allowRemove` 接受 `"(archived)"`）
- Test：`src/round37-marker-guard.test.ts`

**Interfaces：**
- 产出：`markerLossProblem(before: Ledger, after: Ledger, allowed: { intoFrames?: string[][]; allowDrop?: boolean }): string | undefined`，按 `(kind, key, sha16)` 多重集比较，`intoFrames` 是本次写进帧载荷的行。

- [ ] **Step 1：写失败用例**
  - 以下操作在丢了 evidence 指针块时 exit 2、字节不变：`body --body-file`、`--from-manifest`、`sync --merge-nearby`、`criteria`、`narrow`、`split`、`--move-evidence`（目标是指针块）、`--drop-block`（目标是指针块）。
  - 以下操作放行：默认 close（标记进入 body 帧）、`--keep-body`、`close --drop-body`（有 warning）、`--allow-archived-drop`、`allowRemove:["(archived)"]`。
  - `section --drop` 遇到含 section 标记的节 → exit 3，提示 `--from-archive`。
- [ ] **Step 2–4：** 确认失败 → 实现 → 全绿。
- [ ] **Step 5：提交** `feat(guard): refuse writes that silently drop archive markers`

### Task 7：读回、find、check

**Files：**
- Modify：`src/cli.ts`（`show --archived` 不带 `--label`）、`src/archive-body.ts`（分支 X 的读取器，扩到 evidence）、`src/ledger-read.ts`（`archivedEvidence`）、`src/ledger-search.ts`（find 命中的 kind/id/section）、`src/ledger-check.ts`（W278 扩展、W279 汇总、`size.archivedOut`）
- Test：`src/round37-archive-views.test.ts`

**Interfaces：**
- 消费：Task 1 的 `inPlaceMarkers`。
- 产出：
  - `expandEvidence(ledger, archive, id): { lines: string[]; sources: {pointerLine: number; frameLine: number}[] } | { problem: string }`；
  - `orphanFrames(ledger, archive): {kind: string; key: string; sha16: string}[]`。

- [ ] **Step 1：写失败用例**
  - `show --archived expands evidence in place`：输出与外移前的 `show --body-only` 逐字节相同，stderr 标注各段的来源帧。
  - `show --json archivedEvidence`：给出 `{file, sha256, lines, bytes, line}`。
  - `find hits section frames with id null and section title`。
  - `hand-deleted pointer surfaces as W279`：W279 为每台账一条；`check --json` 的 `archive.orphanFrames` 有内容；`--strict` 不因此失败。
  - `restored frame is not an orphan`：`--from-archive` 之后没有 W279。
  - `W278 for evidence marker outside open bodies`：例外是 kept-body 载荷。
  - `size.archivedOut counts markers`。
- [ ] **Step 2–4：** 确认失败 → 实现 → 全绿。
- [ ] **Step 5：提交** `feat(read): archived evidence in show/find/check (W279)`

### Task 8：`section --to-archive` / `--from-archive` / `read --archived`

**Files：**
- Modify：`src/drop.ts`（`planSectionDrop` 抽出区间计算，按 §15.7 定区间；`managedProblem` 放行本节自己的 section 标记）、`src/compaction.ts`（`planSectionMove`、`planSectionRestore`）、`src/cli.ts`
- Test：`src/round37-section-archive.test.ts`

**Interfaces：**
- 消费：Task 4 的 `commitWithArchive({beforePublish})`。
- 产出：
  - `planSectionMove(ledger, title, occurrence?): { run: PlannedRun; refs: {guide: number[]; issues: string[]} } | { error; code }`。key = `s-` + `sha256(标题行 + "\n" + payload)` 的前 12 位。
  - `planSectionRestore(ledger, title, occurrence?, frames)`。

- [ ] **Step 1：写失败用例**
  - `H2 moves with its H3s, heading stays, no W203`。
  - `appendix H3 moves`。
  - `second move takes only content after the last pointer block`：指针块标签为 `外移记录 2`；`read --archived` 按顺序拼接两帧；`--from-archive` 之后与原文逐字节相同。
  - `pointer-only section is (no changes)`。
  - `duplicate titles: --occurrence 2 moves the second`；两个同名节的 key 不同。
  - 沿用 `--drop` 的拒绝：核心节、含 `### Issue`、未闭合围栏、含受控帧。
- [ ] **Step 2–4：** 确认失败 → 实现 → 全绿。
- [ ] **Step 5：提交** `feat(section): --to-archive / --from-archive, read --archived`

### Task 9：判据外移

**Files：**
- Create：`src/criteria-source.ts`
- Modify：`src/cli.ts`（`close --criteria-to-archive`、`close --criteria-manifest`、reopen、`close --criteria` 改写、`sync --criteria-items`）、`src/ledger-read.ts`（`:452`、`:827` 改用单一来源）、`src/criteria-items-record.ts`（`unrecordedSplitableCells` 跳过已外移的单元格）、`src/body-manifest.ts`（manifest 条目形状 `{id, summary}`）
- Test：`src/round37-criteria-archive.test.ts`

**Interfaces：**
- 产出：
  - `closedCriteriaSource(ledger, archive, id): { cell: string; record?: string[]; archived?: { file: string; sha256: string }; unavailable?: string }`
  - `planCriteriaMove(ledger, id, summary: string | null): { candidate: string[]; frame: FrameInput } | { error; code }`。载荷第 1 行是原单元格的原始字节；有记录帧时空一行，再接记录帧的原始行。

- [ ] **Step 1：写失败用例**
  - `criteriaItems unchanged after move`：多条判据（有记录与无记录两种）外移前后 `show --json .criteriaItems` 相等。`list --with-body` 的结果与 `show` 一致。
  - `cell reads "3 条判据（全文已外移）" with --summary auto`；自定义 summary 中的 `|` 被转义；summary 含换行 → exit 2；比原单元格长 → warning。
  - `reopen uses original criteria`：`**关闭时判据**` 来自帧，reopen 之后 criteria 标记被删除。
  - `sync --criteria-items skips archived cells`；W274 汇总不计入它们。
  - `missing archive: criteriaItems [] with criteriaUnavailable`，不切分短文本。
  - `close --criteria rewrites archived cell`：标记被删除，给出 note。
  - `manifest: --dry-run gives plan, --if-plan applies once, stale token is 4`；合并行或开放 id → exit 2，整批不写。
  - `rerun is (no changes)`。
- [ ] **Step 2–4：** 确认失败 → 实现 → 全绿。
- [ ] **Step 5：提交** `feat(close): archive long closed criteria (single and manifest)`

### Task 10：`issuemd compact`

**Files：**
- Modify：`src/cli.ts`（新命令；加入 usage、help、`--json` 命令表）
- Test：`src/round37-compact.test.ts`

**Interfaces：**
- 消费：Task 3、8、9 的 plan 函数；Task 4 的 `beforePublish`。
- 产出：`compactPlanToken(snapshot: string, options: object, manifestDigest?: string): string`，复用 `manifestPlanToken` 的实现方式。

- [ ] **Step 1：写失败用例**
  - `compact combines criteria, sections and bodies in one write`：只产生一个新 snapshot，帧数为三部分之和；逐项搬回后台账与原文逐字节相同。
  - `any part refused → nothing written`：逐项点名，exit 2 或 3。
  - `--if-plan stale → 4`；manifest 内容在预演之后被改动 → 4。
  - `dry-run shows merged list and frame headers only`。
- [ ] **Step 2–4：** 确认失败 → 实现 → 全绿。
- [ ] **Step 5：提交** `feat(compact): one preview, one commit for a compaction`

### Task 11：故障矩阵、真实台账演练、文档

**Files：**
- Modify：`tests/archive-crash.test.ts`（新增两个场景）
- Modify：`docs/spec.md`、`skills/issuemd/SKILL.md`（新命令、W279、指针形态；SKILL 只加精简流程的一段，每行不超过 1000 字符，拆分 SKILL 属于后续任务）、`docs/adr/ADR-0006*`（增补：外移的范围）
- Create：`docs/superpowers/plans/2026-12-02-round37-rehearsal.md`（演练记录）

- [ ] **Step 1：写故障用例**：`multi-frame append killed between archive-renamed and ledger-renamed`；`compact killed at the same stage`。两者重跑后，字节与一次成功运行相同，且没有重复帧。
- [ ] **Step 2：跑用例，确认失败**：在钩子覆盖新路径之前它们会失败；然后修复。
- [ ] **Step 3：真实台账演练**（scratchpad 副本，只读源文件）：
  - cafe、dogfood、orca 各跑 `compact --bodies keep-latest=1 --dry-run`，抽查 10 个块的分类，误判写进演练记录；
  - 真跑之后 `check` 0 error、W278 = 0；全部 id 的 `criteriaItems` 前后相同；
  - 全部 `--from-archive` 之后与原台账逐字节相同；
  - 记录净减少字节数。
  - 若有误判，回到 Task 2 补 fixture 和规则，并在演练记录里说明。
- [ ] **Step 4：文档、全绿、build**：`npm run typecheck && TZ=UTC npm test && npm run build`。
- [ ] **Step 5：提交** `test+docs(compaction): fault matrix, real-ledger rehearsal, docs`
