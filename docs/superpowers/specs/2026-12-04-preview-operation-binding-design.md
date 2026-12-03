# 通用写预演绑定操作与目标（#251 追补）

2026-12-04。第四十二轮已让预演令牌 `S-<identity16><inputs16>` 绑定文件身份和外部文件/stdin 字节，并返回 E132 摘要。当前同一个 `body FILE 2 --append --body-file F` 预演令牌可在 `FILE 3` 成功写入，预演 `close FILE 2 --status 已修 --criteria A` 改成 `--criteria B` 也成功。两者在当前主基线的隔离夹具均可复现。CLI 声称可以应用「exactly this preview」，这不是可接受的参数兼容。

## 取舍

- 只改文案可以让限制可见，但不会阻止脚本复用错令牌或改参数后误写。
- 按动词逐个绑定候选或在每次提交点重算 diff 更复杂、容易漏早退或独立写入路径。所有通用写预演共享 `run` 的已解析参数和既有输入/快照校验，直接绑定操作描述是更小的修正。保持 compact v3 的限定重规划与其他 `--if-plan` 独立不变。

## 契约

- 完整 `--if-unchanged` 预演令牌新增独立的操作摘要域（16 hex，与既有文件身份和输入摘要分开；建议 `S-<identity16><inputs16><operation16>`）。旧的 16+16 令牌须拒绝、exit 4 `plan-changed` 并让调用者重新预演，不能继续允许不安全重放。保留裸 `S` 的内容校验兼容语义，不能拿它当精确预演。锁与归档等已有写入约束不变。
- 用解析后的动词、除台账路径外的有序 positional（含 id 和 title 等）及按键排序的操作选项绑定。保留重复值顺序。不绑定 UI 或预演专用参数（`json`、`dry-run`、`report`）、apply token 和兼容预演→应用的 `confirm`。台账路径别名由既有 `ledgerIdentity` 处理；现有普通文件输入按 flag 与实际字节绑定，文件名等价时仍能按原契约重放。不能把会影响候选或读到的内容的其他路径从摘要中删掉。可以保守拒绝两种语义等价却写成不同值的显式选项，而不用按动词推断默认值。
- 校验：文件身份 → 操作描述 → 外部输入 → 内容快照。相同操作只改文件输入时仍为 `inputs-changed`，保留现有 `inputs:{expected,actual,read}`；换操作返回 exit 4 `plan-changed`，带当前 `snapshot`，不写台账、归档、目标或输出文件。任何没有走通用提交的路径也必须以现有条件检查为准；验证范围包括 adopt 与 expunge。只校验预演一致性，不声称摘要是认证、签名或硬权限。
- `ifUnchanged`、文本快照提示与 `nextCommand` 都必须用同一新令牌（原来使用 `--if-plan` 的命令不改；close `--note-file` 的次选 JSON `ifUnchanged` 继续可单独用）。无变化的预演不增加应用命令，不移除 `sync --archive-lost` 现有独立的 reopen 提示。审计任何已锁定旧形状的测试；不要把可复制命令退化成只带裸 S。说明旧格式过渡和脚本重试方式。
- 复审裁定：`expunge --to` 绑定与发布同解析规则的规范目标（尚不存在也可解析），不只绑定参数字面值；换 CWD 或重定向父目录 symlink 导致实际目的地改变也拒绝。`adopt --report` 的预演可以写报告，`nextCommand` 仍不带报告；带完整预演令牌的 apply 不可同时加 `--report`，避免生成未预演输出。`unlock` 只用独立确认与锁身份检查，不在本节范围。
- 复审裁定：拒绝同次传入完整 `--if-unchanged` 预演令牌与 `--if-plan`（可从两个预演入口选其一，裸 S 兼容不动）；不得使另一令牌选的帧日期绕过操作摘要。通用令牌不另承诺「完全相同的候选字节」：原本允许应用日期、归档或 expunge 目标状态不同，继续服从它们各自的守卫。文本改为「apply this reviewed operation」而不是扩大保证。

## 验收

- RED：预演 `body #2` 后用同输入施于 `#3`；预演 `close` 后改内联判据；把 `--drop-block LABEL` 换成同条另一标签；不同动词重放。全部 exit 4 `plan-changed`、两文件 SHA 不动。
- 正向：重排 flag、`--json` 与 `--confirm` 应用、台账 symlink、同字节不同输入路径；使用真实的预演 `nextCommand`，而非改拿裸 S。明确核对 `sync`、`prune`、`adopt`、`expunge` 的原有预演/应用路径及 no-op。
- 原回归：错误文件先于参数，参数先于输入；输入内容变更时 E132 结构不变；裸 S 仍按旧规则、旧预演格式拒绝，JSON 与文本一致。compact 的 v1/v2/v3 及其他 plan-token 行为不改变。
