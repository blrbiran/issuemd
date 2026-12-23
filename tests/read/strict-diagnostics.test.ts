import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

const fixture = writer(tempDir("issuemd-strict-diagnostics-"));
const output = (result: Awaited<ReturnType<typeof run>>) => JSON.parse(result.stdout);

test("read JSON exposes the same strict warning classification regardless of the check flag", async () => {
  const path = fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**根因**：没有判据。"));
  expect((await run(["limits", path, "--body-bytes", "10"])).code).toBe(0);
  const plain = await run(["check", path, "--json"]);
  const strict = await run(["check", path, "--json", "--strict"]);
  expect(plain.code).toBe(0);
  expect(strict.code).toBe(3);
  const report = output(plain);
  expect(report.ok).toBe(true);
  expect(output(strict).ok).toBe(false);
  expect(report.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W201", advisory: true }));
  expect(report.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W261", id: "2", advisory: false }));
  const blocker = report.diagnostics.warnings.find((w: { code: string }) => w.code === "W261");
  expect(report.strict).toEqual({ ok: false, failures: [{ code: "W261", line: blocker.line, id: "2" }] });
  expect(report.strict).toEqual(output(strict).strict);
  expect(report.diagnostics.warnings).toEqual(report.diagnostics.warnings);
  for (const argv of [["list", path], ["show", path, "2"], ["counts", path], ["find", path, "根因"]]) {
    const view = output(await run([...argv, "--json"]));
    expect(view.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W261", advisory: false }));
  }
});

test("an error alone fails strict, even with no blocking warnings", async () => {
  const path = fixture(canonical.replace("**验收判据**：重启后保持上次宽度。", "**状态**：未决\n\n**验收判据**：重启后保持上次宽度。"));
  const report = await run(["check", path, "--strict", "--json"]);
  expect(report.code).toBe(3);
  expect(output(report).diagnostics.errors).toContainEqual(expect.objectContaining({ code: "E107" }));
  expect(output(report).strict).toEqual({ ok: false, failures: [] });
});
