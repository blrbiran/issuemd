import { expect, test } from "bun:test";
import { parseLedger } from "./ledger.js";
import { indexWithBody } from "./ledger-read.js";
import { canonical } from "../tests/kit.js";

test("with-body indexes compact ranges without expanding every ID", () => {
  const prefix = canonical.slice(0, canonical.indexOf("## 索引"));
  const source = prefix + [
    "## 索引", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|", "",
    "## 已关闭", "", "| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|",
    "| 1–90000 | 撤回 | | first compact range | retired |",
    "| 100001–190000 | 撤回 | | second compact range | retired |",
    "| 200001–290000 | 撤回 | | third compact range | retired |", "",
    "## 正文", "", "## 附录", "",
  ].join("\n");
  const ledger = parseLedger(source);
  expect(indexWithBody(ledger).rowsById.size).toBe(3);
});

