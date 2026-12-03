import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "issuemd-r42-body-bytes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const title = "t".repeat(185);
const heading = `### Issue 2: ${title}`;

function fixture(bytes: number) {
  // The blank lines on each side of the first paragraph add two LF bytes.
  // The second body makes the ledger large enough to emit the size hint.
  const body = `${heading}\n\n${"字".repeat(100)}${"x".repeat(bytes - 302)}\n\n`;
  const path = join(dir, `${bytes}.md`);
  writeFileSync(path, canonical
    .replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", `| 2 | 未决 | P1 | ${title} |`)
    .replace(/### Issue 2:[\s\S]*?(?=### Issue 3:)/, body)
    .replace("**现象**：导出时连续空行被折叠成一行。", "x".repeat(115_000)));
  return path;
}

for (const bytes of [20_300, 20_500]) {
  test(`the check size at ${bytes} body bytes uses the W201 threshold basis`, async () => {
    const path = fixture(bytes);
    const result = await run(["check", path, "--json"]);
    expect(result.code).toBe(0);
    const { limits, size, warnings } = JSON.parse(result.stdout);
    expect(limits.bodyBytes).toBe(20_480);
    const warning = warnings.find(({ code, id }: { code: string; id: string }) => code === "W201" && id === "2");
    if (bytes === 20_300) expect(warning).toBeUndefined();
    else expect(warning?.message).toContain("20500 UTF-8 bytes (limit 20480)");
    const entry = size.openBodies.largest.find(({ id }: { id: string }) => id === "2");
    expect(entry?.bytes).toBe(bytes);
    const hint = (await run(["check", path])).stdout.split("\n").find((line) => line.startsWith("size:"));
    expect(hint).toContain(`#2 ${(entry.bytes / 1024).toFixed(1)} KiB`);
    expect(hint).toContain(`open bodies hold ${(size.openBodies.bytes / 1024).toFixed(1)} KiB`);
  });
}
