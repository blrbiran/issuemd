# 第二十一轮黄金观察审计

以第二十轮干净构建与第二十一轮候选逐项双跑。14 个案例在 POSIX 和 win32 策略下均只改变对应的输出文本。退出码、写入字节、语料输入和案例清单不变。

| 分类 | 案例 ID |
|---|---|
| `list --open` 用法、帮助和用法错误的 JSON | `1f1051316e0d2c9a` `23caa4d0ff747444` `338a59dd245fbd9b` `3fa386968e119865` `467c75bf4af992d1` `9a8ba8bfb95ae207` |
| `narrow` / `close` 的共享帮助文字 | `07dde621d021c5d4` `5a73328f3028bca4` `f357b178da004e44` |
| 同时包含前两项的全局帮助 | `54f73fcaed25ce01` |
| 已关闭项默认文本省掉重复判据行 | `0f8ade02eefbbe36` `55c813d206ed1c28` `89a408165d0be0db` `8f30cbd9a0f9ee52` |

`golden.mjs record --rebless-retired` 仅选上述案例。`meta.json` 仅更新对应结果流散列。被保留的历史编号、Markdown 原文和新增回执均有定向回归，真实台账另作只读对照。
