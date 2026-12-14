import { spawnSync } from "node:child_process";
import { join } from "node:path";

// npm runs scripts through cmd.exe on Windows, where Bun can be a .cmd shim.
const windows = process.platform === "win32";
const result = windows
  ? spawnSync("bun --version", { shell: true, encoding: "utf8", windowsHide: true })
  : spawnSync("bun", ["--version"], { encoding: "utf8" });
// cmd.exe can map command-not-found to exit 1, which is also a valid Bun
// failure. Check name resolution only on failure, without parsing its locale.
const missing = windows
  ? result.status !== 0 && spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe"), ["/Q", "bun"],
    { stdio: "ignore", windowsHide: true }).status === 1
  : result.error?.code === "ENOENT";
if (missing) {
  console.error("The IssueMD tests use Bun (bun:test), not Vitest. Install Bun from https://bun.sh/docs/installation, then run npm test again.");
  process.exitCode = 1;
} else if (result.error || result.status !== 0) {
  if (result.stderr) process.stderr.write(result.stderr);
  console.error(`Cannot run bun --version: ${result.error?.message ?? result.signal ?? `exit ${result.status}`}`);
  process.exitCode = result.status ?? 1;
}
