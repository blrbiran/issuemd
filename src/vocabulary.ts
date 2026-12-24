/**
 * The ledger vocabulary (round 10, spec 2026-12-19-ledger-vocabulary-design
 * §1): every spelling of the ledger *format* — section headings, table
 * headers, body labels and the text issuemd generates and later reads back —
 * lives here, once per language. Writers spell through a `Vocabulary`;
 * readers of generated tokens accept both spellings (`bothSpellings`).
 *
 * A ledger is English iff it declares `<!-- issuemd:statuses:begin english -->`
 * (`ledgerLanguage`); everything else is `zh`, byte for byte as before.
 */
import { archiveMasks, ownsMetadataLine } from "./markdown-blocks.js";
import { scanHeadings } from "./scan.js";

export type Lang = "zh" | "en";
export type SectionRole = "guide" | "statuses" | "index" | "closed" | "body" | "appendix";

export const ENGLISH_STATUS_BEGIN = "<!-- issuemd:statuses:begin english -->";

type Words = {
  readonly lang: Lang;
  /** Label colon: `：` (zh) or `:` (en). */
  readonly colon: string;
  readonly symptom: string;
  readonly rootCause: string;
  readonly expected: string;
  readonly criteria: string;
  /** Section headings, for writing a new `## ` heading (`sectionHeading`); a message names a section with `sectionName` (round 12 §2). */
  readonly sectionTitles: Readonly<Record<SectionRole, string>>;
  /** Issue-table column names (the id column is always `#`). */
  readonly columns: { readonly status: string; readonly priority: string; readonly summary: string; readonly criteria: string };
  /** The status declaration's header cells. */
  readonly statusHeader: readonly [string, string];
  /** The starter status words in declaration order, with their class. */
  readonly starterStatuses: readonly (readonly [string, "open" | "closed"])[];
  /** The starter words a write picks by default. */
  readonly statusDefaults: { readonly open: string; readonly fixed: string; readonly merged: string; readonly unclassified: string };
  /** adopt's appendix headings for kept text: a table section's notes, a body already in the appendix, an orphan body. */
  readonly sectionNotesHeading: (title: string) => string;
  readonly appendixBodySuffix: string;
  readonly orphanBodySuffix: string;
  /** The H1 adopt gives a converted file that has none. */
  readonly defaultTitle: string;
  /** W271's example of a prose prefix that names another ledger. */
  readonly sourcePrefixExamples: string;
  /** A placeholder label in an example (`'**名称**：…'`). */
  readonly labelPlaceholder: string;
  /** `sync --titles --move-progress`: the label of an old summary's progress note. */
  readonly progressFromTable: string;
  /** `**判据（外移原文）**`: show's label for a closed cell's archived original text. */
  readonly movedCriteriaLabel: string;
  /** The label a non-fixed close uses for its conclusion. */
  readonly closingReason: string;
  /** W261 receipt: where the closed table's criteria column comes from. */
  readonly criteriaPromotion: (label: string) => string;
  /** The label reopen gives a restored body's replaced criteria. */
  readonly reopenHistory: string;
  /** Reopen's record of the criteria an issue was closed with. */
  readonly criteriaAtClose: string;
  /** `narrow --note`'s review label stem and `body --append`'s retest stem. */
  readonly review: string;
  readonly retest: string;
  /** A parenthesised qualifier: `（` + text + `）` (zh) or ` (` + text + `)` (en). */
  readonly open: string;
  readonly close: string;
  /** The archive pointer label stem: `外移记录` / `Archive pointer` (`… k` for the k-th block). */
  readonly pointer: string;
  /** Pointer block sentences: old rounds, a section, frames (after the label and colon). */
  readonly roundsMoved: (blocks: number, id: string) => string;
  readonly sectionMoved: (lines: number, bytes: string, section: string) => string;
  readonly framesMoved: (frames: number, tail: string) => string;
  /** A tool-generated evidence/section pointer label line: groups 1 = `**label**`, 2 = the read-back tail. */
  readonly generatedPointerLine: RegExp;
  readonly closeNote: string;
  /** The close-note pointer block's label sentence after the pointer label. */
  readonly closeNotesMoved: (count: number, id: string) => string;
  readonly criteriaRecord: string;
  /** Kept-body H3 suffix after the summary. */
  readonly keptBodySuffix: string;
  /** Closed-cell suffixes. */
  readonly movedSuffix: string;
  /** What a closed cell shows for criteria that are in the archive file; no count when their boundaries are not proven. */
  readonly criteriaMoved: (count: number | undefined) => string;
  readonly lostSuffix: string;
  /** `sync --archive-lost`'s line: its fixed prefix and the text after the hash. */
  readonly lostRecordPrefix: string;
  readonly lostRecordOpen: string;
  readonly lostRecordTail: (archiveName: string, date: string) => string;
  readonly evidenceLink: string;
  readonly unsortedAppendix: string;
  /** The archive file's title line suffix after the ledger name (`归档` / `archive`). */
  readonly archiveTitleWord: string;
  /** Frame heading lines (the marker under them is the frame's identity). */
  readonly frameHeadings: {
    readonly body: (key: string) => string;
    readonly criteria: (key: string) => string;
    readonly closeNote: (key: string) => string;
    readonly record: (key: string) => string;
    /** A row has no column names of its own, so its heading gives them. */
    readonly row: (key: string) => string;
    readonly section: (title: string) => string;
    readonly evidence: (key: string, label: string, blocks: number) => string;
    /** Reads a section frame's title back from its heading. */
    readonly sectionTitle: RegExp;
  };
  /** What list/show print about an issue (round 10; never parsed). */
  readonly display: {
    readonly criteria: string;
    readonly inheritedBody: (id: string) => string;
    readonly closeNote: (key: string, date: string, line: number, marks: { beforeReopen?: boolean; supersedes?: string; supersededBy?: string }) => string;
    readonly closeNotesIncomplete: string;
    readonly bodyFromStdin: string;
    readonly bodyUnreadable: (where: string) => string;
    readonly bodyUnlocated: string;
    readonly closedNoBody: string;
    readonly recordUnreadable: string;
    readonly noBody: string;
  };
  /** adopt's notes in a converted body or cell (never read back). */
  readonly originalStatus: string;
  readonly emptyBody: string;
  readonly tableCriteria: string;
  readonly leftoverColumns: string;
  readonly originalTitle: string;
  readonly h1Placeholder: string;
  readonly templateProject: string;
  readonly preamble: readonly string[];
  readonly guideRows: readonly string[];
};

/**
 * What list/show print about an issue (never parsed). Round 11 §1: the prose
 * is English in every ledger; only the words that name a ledger thing (the
 * criteria column, the close review heading) follow the ledger.
 */
function display(criteria: string, closeNote: string): Words["display"] {
  return {
    criteria,
    inheritedBody: (id) => `body belongs to #${id} (same row; this id has no body of its own)`,
    closeNote: (key, date, line, { beforeReopen, supersedes, supersededBy }) =>
      `${closeNote} ${key} (${date}, L${line}${beforeReopen ? ", before reopen" : ""}${supersedes ? `, supersedes ${supersedes}` : ""}${supersededBy ? `, superseded by ${supersededBy}` : ""})`,
    closeNotesIncomplete: "close reviews incomplete; run check",
    bodyFromStdin: "(closed; the body is backed up to the archive file, which a ledger read from stdin cannot locate; pass the ledger path)",
    bodyUnreadable: (where) => `(closed; the body is backed up in ${where} but cannot be read; see stderr and W277/W278 in issuemd check)`,
    bodyUnlocated: "(closed; the body is backed up to the archive file but cannot be located; see stderr and W278 in issuemd check)",
    closedNoBody: "(closed, no body kept)",
    recordUnreadable: "(closed; its closed record cannot be read; see the warning on stderr)",
    noBody: "(no body block)",
  };
}

const ZH_WORDS: Omit<Words, "display"> = {
  lang: "zh",
  colon: "：",
  symptom: "现象", rootCause: "根因", expected: "期望", criteria: "验收判据",
  sectionTitles: { guide: "怎么用", statuses: "状态口径", index: "索引", closed: "已关闭", body: "正文", appendix: "附录" },
  columns: { status: "状态", priority: "P", summary: "摘要", criteria: "判据" },
  statusHeader: ["状态", "分类"],
  starterStatuses: [
    ["未决", "open"], ["部分解决", "open"], ["观察", "open"],
    ["已修", "closed"], ["延后", "closed"], ["决定不改", "closed"], ["不是缺陷", "closed"], ["范围外", "closed"], ["撤回", "closed"], ["并入", "closed"], ["未分类", "closed"],
  ],
  statusDefaults: { open: "未决", fixed: "已修", merged: "并入", unclassified: "未分类" },
  movedCriteriaLabel: "判据（外移原文）",
  labelPlaceholder: "名称",
  sourcePrefixExamples: "'Orca 台账 #N' or 'Orca 的 #N'",
  defaultTitle: "Issue 台账",
  sectionNotesHeading: (title) => `### 「${title}」小节的说明`,
  appendixBodySuffix: "（附录里原有的正文）",
  orphanBodySuffix: "（adopt 保留的孤立正文）",
  progressFromTable: "进展（来自旧表）",
  closingReason: "关闭理由",
  criteriaPromotion: (label) => `闭表判据列只从正文 **${label}** 标签提升`,
  reopenHistory: "重开前的验收条件",
  criteriaAtClose: "关闭时判据",
  review: "复核记录",
  retest: "复测记录",
  open: "（",
  close: "）",
  pointer: "外移记录",
  roundsMoved: (blocks, id) => `${blocks} 块旧轮次已外移到归档文件（逐字保留；\`issuemd show FILE ${id} --archived\` 可读）`,
  sectionMoved: (count, bytes, section) => `本节 ${count} 行（${bytes} 字节）已外移到归档文件（逐字保留；\`issuemd read FILE "${section}" --archived\` 可读）`,
  framesMoved: (frames, tail) => `${frames} 帧内容已外移到归档文件${tail}`,
  generatedPointerLine: /^(\*\*外移记录(?: [1-9]\d*)?\*\*)：(?:\d+ 块旧轮次|本节 \d+ 行（[\d,]+ 字节）|\d+ 帧内容)已外移到归档文件(（逐字保留；`issuemd .+ --archived` 可读）)$/u,
  closeNote: "关闭复核记录",
  closeNotesMoved: (count, id) => `${count} 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE ${id} 可读）`,
  criteriaRecord: "关闭判据记录",
  keptBodySuffix: "（已关闭，正文保留）",
  movedSuffix: "（全文已外移）",
  criteriaMoved: (count) => `${count === undefined ? "" : `${count} 条`}判据（全文已外移）`,
  lostSuffix: "（全文已丢失）",
  lostRecordPrefix: "外移内容已丢失：",
  lostRecordOpen: "（",
  lostRecordTail: (archive, date) => `（${archive} 缺失，${date} 由 issuemd sync --archive-lost 记录）`,
  evidenceLink: "移动证据",
  unsortedAppendix: "未归类附录",
  archiveTitleWord: "归档",
  frameHeadings: {
    body: (key) => `### #${key} 关闭正文（issuemd 外置，勿手改）`,
    criteria: (key) => `### #${key} 外移的判据（issuemd 外置，勿手改）`,
    closeNote: (key) => `### #${key} 外移的关闭复核记录（issuemd 外置，勿手改）`,
    record: (key) => `### #${key} 关闭记录（issuemd 外置，勿手改）`,
    row: (key) => `### #${key} 移出的关闭行：编号｜状态｜优先级｜摘要｜判据（issuemd 外置，勿手改）`,
    section: (title) => `### 外移的小节「${title}」（issuemd 外置，勿手改）`,
    evidence: (key, label, blocks) => `### #${key} 外移的旧轮次：${label}（${blocks} 块；issuemd 外置，勿手改）`,
    sectionTitle: /^### 外移的小节「(.*)」（issuemd 外置，勿手改）$/,
  },

  originalStatus: "原状态",
  emptyBody: "（空）",
  tableCriteria: "原表格判据",
  leftoverColumns: "原表格列",
  originalTitle: "原正文标题",
  h1Placeholder: "# <项目名> Issue 台账",
  templateProject: "<项目名>",
  preamble: [
    "> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。",
    "> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`",
  ],
  guideRows: [
    "| 你想做什么 | 命令 |",
    "|---|---|",
    "| 查看开放项 | `issuemd list FILE` |",
    "| 读一条 | `issuemd show FILE ID` |",
    "| 新增 | `issuemd new FILE --title \"…\"` |",
    "| 关闭 | `issuemd close FILE ID --criteria-from-body` |",
    "| 改状态 | `issuemd status FILE ID 状态` |",
    "| 重命名 | `issuemd rename FILE ID \"新标题\"` |",
    "| 校验 | `issuemd check FILE` |",
  ],
};

/** The English starter (round 10 phase C): every format word in English. */
const EN_WORDS: Omit<Words, "display"> = {
  lang: "en",
  colon: ":",
  symptom: "Symptom", rootCause: "Root cause", expected: "Expected behavior", criteria: "Acceptance criteria",
  sectionTitles: { guide: "How to use", statuses: "Statuses", index: "Index", closed: "Closed", body: "Details", appendix: "Appendix" },
  columns: { status: "Status", priority: "P", summary: "Summary", criteria: "Criteria" },
  statusHeader: ["Status", "Class"],
  starterStatuses: [
    ["Open", "open"], ["Partially Resolved", "open"], ["Watching", "open"],
    ["Fixed", "closed"], ["Deferred", "closed"], ["Won't Fix", "closed"], ["Not a Bug", "closed"], ["Out of Scope", "closed"], ["Withdrawn", "closed"], ["Merged", "closed"], ["Unclassified", "closed"],
  ],
  statusDefaults: { open: "Open", fixed: "Fixed", merged: "Merged", unclassified: "Unclassified" },
  movedCriteriaLabel: "Criteria (archived original)",
  labelPlaceholder: "Name",
  sourcePrefixExamples: "'Orca ledger #N'",
  defaultTitle: "Issue Ledger",
  sectionNotesHeading: (title) => `### Notes of '${title}'`,
  appendixBodySuffix: " (body already in the appendix)",
  orphanBodySuffix: " (orphan body kept by adopt)",
  progressFromTable: "Progress (from the old table)",
  closingReason: "Closing reason",
  criteriaPromotion: (label) => `the closed table's criteria column is promoted only from the body's **${label}** label`,
  reopenHistory: "Criteria before reopen",
  criteriaAtClose: "Criteria at close",
  review: "Review",
  retest: "Retest",
  open: " (",
  close: ")",
  pointer: "Archive pointer",
  roundsMoved: (blocks, id) => `${blocks} old round block(s) moved to the archive file (verbatim; read with \`issuemd show FILE ${id} --archived\`)`,
  sectionMoved: (count, bytes, section) => `${count} line(s) (${bytes} bytes) of this section moved to the archive file (verbatim; read with \`issuemd read FILE "${section}" --archived\`)`,
  framesMoved: (frames, tail) => `${frames} frame(s) moved to the archive file${tail}`,
  generatedPointerLine: /^(\*\*Archive pointer(?: [1-9]\d*)?\*\*): (?:\d+ old round block\(s\)|\d+ line\(s\) \([\d,]+ bytes\) of this section|\d+ frame\(s\)) moved to the archive file( \(verbatim; read with `issuemd .+ --archived`\))$/u,
  closeNote: "Close review",
  closeNotesMoved: (count, id) => `${count} close review(s) moved to the archive file (verbatim; read with issuemd show FILE ${id})`,
  criteriaRecord: "Closing criteria record",
  keptBodySuffix: " (closed, body kept)",
  movedSuffix: " (full text in archive)",
  criteriaMoved: (count) => `${count === undefined ? "Criteria" : count === 1 ? "1 criterion" : `${count} criteria`} (full text in archive)`,
  lostSuffix: " (full text lost)",
  lostRecordPrefix: "Archived content lost: ",
  lostRecordOpen: " (",
  lostRecordTail: (archive, date) => ` (${archive} missing; recorded on ${date} by issuemd sync --archive-lost)`,
  evidenceLink: "moved evidence",
  unsortedAppendix: "Unsorted appendix",
  archiveTitleWord: "archive",
  frameHeadings: {
    body: (key) => `### #${key} closed body (managed by issuemd; do not edit)`,
    criteria: (key) => `### #${key} archived criteria (managed by issuemd; do not edit)`,
    closeNote: (key) => `### #${key} archived close reviews (managed by issuemd; do not edit)`,
    record: (key) => `### #${key} close record (managed by issuemd; do not edit)`,
    row: (key) => `### #${key} archived closed row: id | status | priority | summary | criteria (managed by issuemd; do not edit)`,
    section: (title) => `### archived section "${title}" (managed by issuemd; do not edit)`,
    evidence: (key, label, blocks) => `### #${key} archived rounds: ${label} (${blocks} block(s); managed by issuemd; do not edit)`,
    sectionTitle: /^### archived section "(.*)" \(managed by issuemd; do not edit\)$/,
  },

  originalStatus: "Original status",
  emptyBody: "(empty)",
  tableCriteria: "Table criteria",
  leftoverColumns: "Table columns",
  originalTitle: "Original body title",
  h1Placeholder: "# <Project> Issue Ledger",
  templateProject: "<Project>",
  preamble: [
    "> One ledger, one body per issue. Status lives only in the tables below; bodies never state it. Ids are never reused.",
    "> Read with `issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`",
  ],
  guideRows: [
    "| Task | Command |",
    "|---|---|",
    "| List open issues | `issuemd list FILE` |",
    "| Read one | `issuemd show FILE ID` |",
    "| Add | `issuemd new FILE --title \"…\" --criteria \"…\"` |",
    "| Close | `issuemd close FILE ID` |",
    "| Change status | `issuemd status FILE ID STATUS` |",
    "| Rename | `issuemd rename FILE ID \"New title\"` |",
    "| Check | `issuemd check FILE` |",
  ],
};

const ZH: Words = { ...ZH_WORDS, display: display(ZH_WORDS.columns.criteria, ZH_WORDS.closeNote) };
const EN: Words = { ...EN_WORDS, display: display(EN_WORDS.columns.criteria, EN_WORDS.closeNote) };

export type Vocabulary = Words;

/**
 * Words issuemd reads in a ledger but never writes (round 11 §2): synonyms
 * and common spellings authors use, in both languages. Parsers of a
 * language's grammar (Chinese round numerals, prose cues) stay with their
 * parser and are named in the literal gate's allow-list.
 */
export const LEXICON = {
  /** Common status words outside both starters, by class (adopt guesses a class from them). */
  commonStatusWords: {
    closed: ["已完成", "完成", "已解决", "已关闭", "关闭", "已取消", "取消", "作废", "不修", "重复",
      "done", "closed", "resolved", "completed", "complete", "cancelled", "canceled", "duplicate", "wontfix", "invalid", "rejected"],
    open: ["进行中", "处理中", "开发中", "待处理", "待办", "新建", "待验证",
      "todo", "doing", "pending", "blocked", "new", "in progress", "wip"],
  },
  /** Columns that explain why an issue is closed; criteria when there is no criteria column. */
  verdictColumns: ["裁决", "说明", "理由", "原因", "结论", "备注", "Resolution", "Reason", "Notes", "Note"],
  /** Extra header names, beyond the vocabularies' own column words. */
  priorityColumns: ["优先级", "Priority"],
  summaryColumns: ["标题", "Title"],
  idColumns: ["编号", "ID", "Id", "id"],
  /** Whole-word synonyms authors use for the criteria label (dogfood #104). */
  criteriaSynonyms: ["判定标准", "完成标准", "验收标准", "必须满足"],
  /** A label word that marks criteria (`追加判据`, `判据（v2）`). */
  criteriaWord: "判据",
  /** Criteria aliases: these prefixes, or a label ending in the suffix (`登录的判据`). */
  criteriaAliasPrefixes: ["验收判据", "追加判据", "修复判据", "判据（"],
  criteriaAliasSuffix: "的判据",
  /** Labels that end the evidence a review block owns (compaction's stop list). */
  stopLabels: ["复核记录", "非目标", "风险点"],
  /** Labels that hold past criteria, not current ones. */
  historicalCriteria: /(?:关闭历史|关闭时判据|仅供追溯|历史判据)/u,
  /** Review-label stems (`复核记录`, `复测`, `复跑记录（…）`); the vocabularies' `review`/`retest` are what issuemd writes. */
  reviewStems: ["复核", "复测", "复跑"],
  recordSuffix: "记录",
  /** Review labels authors reuse every round; a duplicate gets a round-qualified name. */
  roundLabels: ["用户原话", "结论"],
  /** The qualifier such a rename appends. */
  thisRound: "本轮",
  /** `用户原话（本轮）`: a round label is a Chinese word, qualified in its own punctuation. */
  roundQualified: (label: string) => `${label}（本轮）`,
} as const;

/** A new section heading line in one vocabulary (`## 附录` / `## Appendix`). */
export const sectionHeading = (vocabulary: Vocabulary, role: SectionRole) => `## ${vocabulary.sectionTitles[role]}`;

/** A generated label line: `**X**：rest` (zh) / `**X**: rest` (en); no rest gives `**X**：` / `**X**:`. */
export const labelLine = (vocabulary: Vocabulary, label: string, rest = "") => `**${label}**${plainLabel(vocabulary, "", rest)}`;

/** `label：rest` / `label: rest`, unbolded (a cell note such as adopt's original status). */
export const plainLabel = (vocabulary: Vocabulary, label: string, rest: string) =>
  `${label}${vocabulary.colon}${rest !== "" && vocabulary.colon === ":" ? " " : ""}${rest}`;

/** The body line `move-evidence` leaves where the evidence was: `**X**： [移动证据](#anchor)`. */
export const evidenceLinkLine = (vocabulary: Vocabulary, label: string, anchor: string) =>
  `**${label}**${vocabulary.colon} [${vocabulary.evidenceLink}](#${anchor})`;

/** The k-th pointer block's label: `外移记录` / `外移记录 2`. */
export const pointerLabel = (vocabulary: Vocabulary, k: number) => (k === 1 ? vocabulary.pointer : `${vocabulary.pointer} ${k}`);

/** `stem（qualifier）` / `stem (qualifier)`. */
export const qualified = (vocabulary: Vocabulary, stem: string, qualifier: string) => `${stem}${vocabulary.open}${qualifier}${vocabulary.close}`;

/**
 * One reader over every vocabulary's spelling of a generated token: `build`
 * gives the pattern for one vocabulary; identical patterns are tried once.
 */
export function anySpelling(build: (vocabulary: Vocabulary) => RegExp): { exec(text: string): RegExpExecArray | null; test(text: string): boolean } {
  const patterns = [...new Map(Object.values(VOCABULARIES).map((vocabulary) => {
    const pattern = build(vocabulary);
    return [pattern.source + "/" + pattern.flags, pattern] as const;
  })).values()];
  return {
    exec(text) {
      for (const pattern of patterns) {
        const match = pattern.exec(text);
        if (match) return match;
      }
      return null;
    },
    test(text) { return patterns.some((pattern) => pattern.test(text)); },
  };
}
export const VOCABULARIES: Readonly<Record<Lang, Vocabulary>> = { zh: ZH, en: EN };
/** Tests and this module only: src takes words from a ledger (round 12 §1, `vocabulary-literals` gate). */
export const ZH_VOCABULARY: Vocabulary = ZH;
export const EN_VOCABULARY: Vocabulary = EN;

/** Round 12 §1: a ledger without a declaration is Chinese — the one place this rule lives. */
export const LEGACY_LANG: Lang = "zh";
/** The language `ENGLISH_STATUS_BEGIN` declares. */
export const MARKED_LANG: Lang = "en";

/** The vocabulary of a status declaration's profile (undeclared: zh). */
export function vocabularyOf(statuses: { readonly defaults: { readonly marker: string } } | undefined): Vocabulary {
  return VOCABULARIES[statuses?.defaults.marker === ENGLISH_STATUS_BEGIN ? MARKED_LANG : LEGACY_LANG];
}

/** The vocabulary that spells `label` as its criteria label, if any (either language). */
export const criteriaVocabulary = (label: string): Vocabulary | undefined => [ZH, EN].find((words) => words.criteria === label);

/**
 * Parsing devices (round 12 §1): fixed text a reader wraps around a fragment
 * so the ordinary parser reads it — a criteria label to read lines as
 * criteria items, a skeleton of core sections to read a payload as if it sat
 * in a ledger. Never written or shown; every reader takes both spellings, so
 * the language here does not change a result.
 */
export const PARSE_FRAME = {
  lang: LEGACY_LANG,
  /** A criteria label line: what follows it reads as criteria items (`**X**` and `**X**：` read alike). */
  criteriaHead: `**${ZH.criteria}**${ZH.colon}`,
  skeleton: (roles: readonly SectionRole[]) => roles.map((role) => sectionHeading(ZH, role)),
} as const;

const languages = new WeakMap<readonly string[], Lang>();

/**
 * The language advertised by the first status section's own declaration.
 * Discover the section by either spelling, before choosing the vocabulary.
 * Status validation still owns malformed declarations and write refusal.
 */
export function ledgerLanguage(lines: readonly string[]): Lang {
  const cached = languages.get(lines);
  if (cached) return cached;
  let lang: Lang = LEGACY_LANG;
  if (lines.includes(ENGLISH_STATUS_BEGIN)) {
    const { headings } = scanHeadings(lines as string[]);
    const top = headings.filter(({ level }) => level <= 2);
    const status = top.findIndex(({ level, title }) => level === 2 && sectionRoleOf(title) === "statuses");
    if (status >= 0) {
      const end = top[status + 1]?.line ?? lines.length + 1;
      const masks = archiveMasks(lines as string[]);
      for (let at = top[status]!.line; at < end - 1; at++) {
        if (lines[at] === ENGLISH_STATUS_BEGIN && ownsMetadataLine(masks, at)) { lang = MARKED_LANG; break; }
      }
    }
  }
  languages.set(lines, lang);
  return lang;
}

export const ledgerVocabulary = (lines: readonly string[]): Vocabulary => VOCABULARIES[ledgerLanguage(lines)];

/**
 * Declare the language of a synthetic fragment (a payload parsed as if it sat
 * in its ledger): it has no marker of its own (round 10 review I3).
 */
export function declareLanguage(lines: readonly string[], lang: Lang): void {
  languages.set(lines, lang);
}

/** The canonical header of the index (`open`) or closed table. */
export function tableColumns(vocabulary: Vocabulary, kind: "open" | "closed"): readonly string[] {
  const { status, priority, summary, criteria } = vocabulary.columns;
  return kind === "open" ? ["#", status, priority, summary] : ["#", status, priority, summary, criteria];
}

/** Heading text → section role, for one vocabulary. */
const sectionRoles = (vocabulary: Vocabulary): [string, SectionRole][] =>
  Object.entries(vocabulary.sectionTitles).map(([role, title]) => [title, role as SectionRole]);

/**
 * Round 11 §3 (#426, D5): a heading is its role in either spelling, in any
 * ledger — `## Appendix` in a Chinese ledger is its appendix, and a second
 * heading of a role, however spelled, is a duplicate (E112).
 */
const ANY_ROLES: ReadonlyMap<string, SectionRole> = new Map([...sectionRoles(EN), ...sectionRoles(ZH)]);
export const sectionRoleOf = (title: string): SectionRole | undefined => ANY_ROLES.get(title);

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A regex alternation of one token in every language (readers of generated text). */
export function bothSpellings(pick: (vocabulary: Vocabulary) => string): string {
  return [...new Set([pick(ZH), pick(EN)])].map(escapeRegExp).join("|");
}

/** Every spelling of one token, for exact-match readers. */
export function spellingsOf(pick: (vocabulary: Vocabulary) => string): ReadonlySet<string> {
  return new Set(Object.values(VOCABULARIES).map(pick));
}

const criteriaAtClose = spellingsOf((v) => v.criteriaAtClose);
/** Reopen's `**关闭时判据**` / `**Criteria at close**` history label. */
export const isCriteriaAtCloseLabel = (label: string) => criteriaAtClose.has(label);

// ---- body labels (formerly body-vocabulary.ts) -----------------------------

const englishLabels = new Set([EN.symptom, EN.rootCause, EN.expected, EN.criteria, "Reproduction steps"]);

/** Rendering defaults follow a starter profile; parsing accepts both languages. */
export const bodyVocabulary = vocabularyOf;

export const isEnglishBodyLabel = (label: string) => englishLabels.has(label);
export const isCanonicalCriteriaLabel = (label: string | undefined) => label === ZH.criteria || label === EN.criteria;
/** The criteria label or the criteria column's name, in either spelling (`show --label`, #427). */
export const isCriteriaLabelName = (label: string) => isCanonicalCriteriaLabel(label) || label === ZH.columns.criteria || label === EN.columns.criteria;

/** For guidance; write planners still refuse ambiguous/mixed ownership. */
export function criteriaLabelName(labels: readonly { label: string }[], fallback: string = ZH.criteria): string {
  return labels.find(({ label }) => isCanonicalCriteriaLabel(label))?.label ?? fallback;
}

/** Mixed spellings can never be merged implicitly, even if empty or identical. */
export function mixedCriteriaLines(labels: Iterable<{ label: string; line: number }>, offset = 0): number[] | undefined {
  const lines: number[] = [];
  let first: string | undefined;
  let mixed = false;
  for (const { label, line } of labels) {
    if (!isCanonicalCriteriaLabel(label)) continue;
    if (first === undefined) first = label;
    else if (first !== label) mixed = true;
    lines.push(line + offset);
  }
  return mixed ? lines : undefined;
}

/** A parsed status label: Chinese ledgers know their own spelling; English ones accept both. */
export const isStatusLabel = (vocabulary: Vocabulary, name: string): boolean =>
  name === ZH.columns.status || name === vocabulary.columns.status;

const DATE_QUALIFIED = String.raw`（\d{4}-\d{2}-\d{2}）`;
/**
 * A dated review label issuemd generates or authors write: `复核记录（2026-12-20）`
 * / `Review (2026-12-20)`, optionally ` 2` (group 1: the label without the serial).
 */
export const REVIEW_FAMILY_LABEL = new RegExp(String.raw`^((?:${LEXICON.reviewStems.join("|")})${LEXICON.recordSuffix}${DATE_QUALIFIED}|(?:${escapeRegExp(EN.review)}|${escapeRegExp(EN.retest)}) \(\d{4}-\d{2}-\d{2}\))(?: \d+)?$`, "u");
/** A review label with any qualifier (`复核`, `复测记录（v2）`, `Review (CLI pairing) 2`). */
export const EXPLICIT_REVIEW_LABEL = new RegExp(String.raw`^(?:(?:${LEXICON.reviewStems.join("|")})(?:${LEXICON.recordSuffix})?(?:（[^）]+）|\([^()]+\))?|(?:${escapeRegExp(EN.review)}|${escapeRegExp(EN.retest)})(?: \([^()]+\))?)(?: [1-9]\d*)?$`, "u");

/** Han ideographs: the one test for "reads as Chinese" (adopt's output language, new's starter). */
export const hasCjk = (text: string) => /[\u3400-\u9fff\uf900-\ufaff]/u.test(text);
