# Demo Issue 台账

> 唯一台账 + 唯一正文。状态只在下表；正文不写状态。编号不回收。
> 读法：`issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`
<!-- issuemd:high-water: 113 -->
<!-- issuemd:skipped: 21-100 -->

## 怎么用

<!-- issuemd:guide:begin -->
| 你想做什么 | 命令 |
|---|---|
| 看开放项 | `issuemd list FILE` |
| 读一条 | `issuemd show FILE ID` |
| 新增 | `issuemd new FILE --title "…"` |
| 关闭 | `issuemd close FILE ID --criteria-from-body` |
<!-- issuemd:guide:end -->

## 状态口径

<!-- issuemd:statuses:begin -->
| 状态 | 分类 |
|---|---|
| 未决 | open |
| 部分解决 | open |
| 观察 | open |
| 已修 | closed |
| 延后 | closed |
| 决定不改 | closed |
| 不是缺陷 | closed |
| 范围外 | closed |
| 撤回 | closed |
| 并入 | closed |
| 未分类 | closed |
<!-- issuemd:statuses:end -->

## 索引

| # | 状态 | P | 摘要 |
|---|---|---|---|
| 2 | 未决 | P1 | 侧栏宽度不可调 |
| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |
| 4 | 观察 | P3 | 长列表滚动掉帧 |
| 113 | 未决 | P2 | Case 13 |

## 已关闭

| # | 状态 | P | 摘要 | 判据 |
|---|---|---|---|---|
| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |
| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |
| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |
| 6 | 并入 | | 重复的导出问题 | 并入 #3 |
| 101 | 已修 | P2 | Case 1 | 3 条判据（全文已外移） |
| 102 | 已修 | P2 | Case 2 | （全文已外移） |
| 103 | 已修 | P2 | Case 3 | short text（全文已外移） |
| 104 | 已修 | P2 | Case 4 | explicit alpha；explicit beta |
| 105 | 已修 | P2 | Case 5 | alpha 5；beta 5；still beta；gamma 5 |
| 106 | 已修 | P2 | Case 6 | rewritten six |
| 107 | 已修 | P2 | Case 7 | 1. see `x；2. y`；2. zed |
| 108 | 已修 | P2 | Case 8 | alpha 8；beta 8；still beta；gamma 8 <!-- issuemd:archived kind=record key=108 sha256=238a0bae29686151 --> |
| 109 | 已修 | P2 | Case 9 | replaced nine |
| 110 | 已修 | P2 | Case 10 | 3 条判据（全文已外移） |
| 111 | 已修 | P2 | Case 11 |  |
| 112 | 并入 | P2 | Case 12 | 并入 #101 |

## 正文

### Issue 2: 侧栏宽度不可调

**现象**：侧栏固定 240px，无法拖拽。
**根因**：宽度写死在 CSS 变量。
**期望**：可拖拽并记忆。
**验收判据**：重启后保持上次宽度。

### Issue 3: 导出 CSV 丢空行

**现象**：导出时连续空行被折叠成一行。
**根因**：写入前对行数组做了去空。
**期望**：保留原样。
**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。

### Issue 4: 长列表滚动掉帧

**现象**：2000 行列表滚动时降至 20fps。
**根因**：未做虚拟滚动。
**期望**：60fps 稳定。
**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。

### Issue 113: Case 13

**现象**: case 13

**验收判据**

- alpha 13
- beta 13；still beta
- gamma 13

## 附录

<!-- issuemd:archived kind=body key=101 sha256=c90f6f69e96dc426 -->
<!-- issuemd:archived kind=body key=102 sha256=962e066c2e21d3e1 -->
<!-- issuemd:archived kind=body key=103 sha256=f492d6a1178a7f36 -->
<!-- issuemd:archived kind=body key=104 sha256=4f2a0de7903cf362 -->
<!-- issuemd:archived kind=body key=105 sha256=d07c99d22277a494 -->
<!-- issuemd:archived kind=body key=106 sha256=c0c8a30df276194c -->
<!-- issuemd:archived kind=body key=107 sha256=a44fd90c7126fc1f -->
<!-- issuemd:archived kind=body key=109 sha256=1a9a61469c117c95 -->
<!-- issuemd:archived kind=body key=110 sha256=f983ea165dde4f80 -->
<!-- issuemd:archived kind=body key=111 sha256=197cd490346eb929 -->
<!-- issuemd:archived kind=body key=112 sha256=4e25a7ba3766a0bb -->
<!-- issuemd:archived kind=criteria key=101 sha256=6488ece5e96014f8 -->
<!-- issuemd:archived kind=criteria key=102 sha256=3f900143ca3f0d6b -->
<!-- issuemd:archived kind=criteria key=103 sha256=3b4e8ebdef9f2180 -->
<!-- issuemd:archived kind=criteria key=110 sha256=80fc3113d0bbd6d8 -->

### 关闭复核记录 #112（2026-12-23）
<!-- issuemd:close-note:v1 key=112.1 lines=1 -->
~~~
closing note 12
~~~
<!-- issuemd:close-note:end -->

### 关闭判据记录 #111（2026-12-23）
<!-- issuemd:criteria-items:v1 id=111 cell=011e769ebf8925c0 lines=3 -->
~~~
alpha 11
beta 11；still beta
gamma 11
~~~
<!-- issuemd:criteria-items:end -->
### 关闭复核记录 #111（2026-12-23）
<!-- issuemd:close-note:v1 key=111.1 lines=1 -->
~~~
closing note 11
~~~
<!-- issuemd:close-note:end -->

### 关闭复核记录 #110（2026-12-23）
<!-- issuemd:close-note:v1 key=110.1 lines=1 -->
~~~
closing note 10
~~~
<!-- issuemd:close-note:end -->

### 关闭复核记录 #109（2026-12-23）
<!-- issuemd:close-note:v1 key=109.1 lines=1 -->
~~~
closing note 9
~~~
<!-- issuemd:close-note:end -->


### 关闭复核记录 #107（2026-12-23）
<!-- issuemd:close-note:v1 key=107.1 lines=1 -->
~~~
closing note 7
~~~
<!-- issuemd:close-note:end -->

### 关闭判据记录 #106（2026-12-23）
<!-- issuemd:criteria-items:v1 id=106 cell=b6943d3b11179831 lines=3 -->
~~~
alpha 6
beta 6；still beta
gamma 6
~~~
<!-- issuemd:criteria-items:end -->
### 关闭复核记录 #106（2026-12-23）
<!-- issuemd:close-note:v1 key=106.1 lines=1 -->
~~~
closing note 6
~~~
<!-- issuemd:close-note:end -->

### 关闭判据记录 #105（2026-12-23）
<!-- issuemd:criteria-items:v1 id=105 cell=fa8052b21bfe9b58 lines=3 -->
~~~
alpha 5
beta 5；still beta
gamma 5
~~~
<!-- issuemd:criteria-items:end -->
**外移记录**：1 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE 105 可读）
<!-- issuemd:archived kind=close-note key=105.1 sha256=7e7221234c86f855 -->

### 关闭复核记录 #105（2026-12-23）
<!-- issuemd:close-note:v1 key=105.2 lines=1 -->
~~~
second note
~~~
<!-- issuemd:close-note:end -->

### 关闭复核记录 #104（2026-12-23）
<!-- issuemd:close-note:v1 key=104.1 lines=1 -->
~~~
closing note 4
~~~
<!-- issuemd:close-note:end -->

### 关闭判据记录 #104（2026-12-23）
<!-- issuemd:criteria-items:v2 id=104 cell=5de354cf4473226b lines=1 -->
~~~
explicit alpha；explicit beta
~~~
<!-- issuemd:criteria-items:end -->

### 关闭复核记录 #103（2026-12-23）
<!-- issuemd:close-note:v1 key=103.1 lines=1 -->
~~~
closing note 3
~~~
<!-- issuemd:close-note:end -->

### 关闭复核记录 #102（2026-12-23）
<!-- issuemd:close-note:v1 key=102.1 lines=1 -->
~~~
closing note 2
~~~
<!-- issuemd:close-note:end -->

### 关闭复核记录 #101（2026-12-23）
<!-- issuemd:close-note:v1 key=101.1 lines=1 -->
~~~
closing note 1
~~~
<!-- issuemd:close-note:end -->

### 2026-11-20 复核记录

| 命令 | 结果 |
|---|---|
| `npm test` | 128/128 |

### 关闭判据记录 #107（2026-12-01）
<!-- issuemd:criteria-items:v1 id=107 cell=d3c60b886bf7d527 lines=3 -->
~~~
see `x
y`
zed
~~~
<!-- issuemd:criteria-items:end -->

### 关闭判据记录 #108（2026-12-01）
<!-- issuemd:criteria-items:v1 id=108 cell=cf65fee7dae1460a lines=2 -->
~~~
old eight a
old eight b
~~~
<!-- issuemd:criteria-items:end -->

### 关闭判据记录 #109（2026-12-01）
<!-- issuemd:criteria-items:v1 id=109 cell=0c33850f3c14acf1 lines=3 -->
~~~
alpha 9
beta 9；still beta
gamma 9
~~~
<!-- issuemd:criteria-items:end -->

### 关闭判据记录 #110（2026-12-01）
<!-- issuemd:criteria-items:v1 id=110 cell=4c3cf0bc46b37215 lines=2 -->
~~~
old ten a
old ten b
~~~
<!-- issuemd:criteria-items:end -->

### 关闭判据记录 #112（2026-12-01）
<!-- issuemd:criteria-items:v1 id=112 cell=079756fbd69e90ca lines=2 -->
~~~
old twelve a
old twelve b
~~~
<!-- issuemd:criteria-items:end -->
