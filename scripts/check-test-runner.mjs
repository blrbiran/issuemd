import { spawnSync } from "node:child_process";

// npm runs scripts through cmd.exe on Windows, where Bun can be a .cmd shim.
const windows = process.platform === "win32";
const result = windows
  ? spawnSync("bun --version", { shell: true, encoding: "utf8", windowsHide: true })
  : spawnSync("bun", ["--version"], { encoding: "utf8" });
if (result.error?.code === "ENOENT" || (windows && result.status === 9009)) {
  console.error("The IssueMD tests use Bun (bun:test), not Vitest. Install Bun from https://bun.sh/docs/installation, then run npm test again.");
  process.exitCode = 1;
} else if (result.error || result.status !== 0) {
  if (result.stderr) process.stderr.write(result.stderr);
  console.error(`Cannot run bun --version: ${result.error?.message ?? result.signal ?? `exit ${result.status}`}`);
  process.exitCode = result.status ?? 1;
}
