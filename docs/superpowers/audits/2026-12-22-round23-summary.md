# 第二十三轮黄金观察审计

冻结 `.dist-round23-base` 与含独立审查修订的 `.dist-round23-final` 双跑。最终 55 个案例、POSIX 和 win32 策略各 55 处预期差异；没有退出码、实际落盘文件、案例清单或输入变化。中间稿在两个历史 L1 夹具中曾错误放行显式回填，已恢复原拒绝，未重录那些案例。

| 分类 | 案例数 | 样例或全部 ID |
|---|---:|---|
| W271 解释已有跳号／无行证据，回填以预演核验为条件，不断言历史已登记 | 40 | `055c8ac03261c8f5`, `05f15825f2f9d4f4`, `078318345e30e631`, `51bf27cc8e272e1d` 等 |
| `sync --expunged` 回执使用中性证据描述，选择和字段不变 | 6 | `170a5ce24c42c4fb`, `31df8be3f7fadd6d`, `46d8f9f5bedb21ae`, `7b22d45f98a70216`, `a1d0c103d28533e2`, `af4bbc6783a8443e` |
| `<pre>` 的字面分隔符不再吞标题，条目按正确边界读判据；仍有 W290 时关闭继续拒绝 | 8 | `08885b5f5c1ffa90`, `419f3a8a1eb58c9e`, `43318be17b1067bc`, `5a38d2e6ee792097`, `6f7a1c15d88d863c`, `7bcae6f5c357056d`, `81e11c372800323f`, `84e120aa746edbc9` |
| 表格已保留 #2，不替它补发一个可能允许回填的散文 `skipped` 标记 | 1 | `fca75da53372fbc5` |

重录命令只选最终 verify report 的唯一案例 ID：`golden.mjs record .dist-round23-final --only IDS --rebless-retired --out .dist-round23-golden-candidate`。对照 `cases.jsonl` 和 `inputs.jsonl` 逐字相同、预期集合恰好包含上述 55 条；备份后只安装 `expectations.jsonl` 与 `meta.json`。
