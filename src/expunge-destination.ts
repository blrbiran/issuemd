import { statSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/**
 * Resolve `expunge --to PATH` to a path plus the identity of its directory.
 * It lives apart from expunge.ts because cli.ts resolves the destination
 * before dispatch: importing the whole expunge planner there would put the
 * write engine back on the read path (round 67).
 */
export function resolveExpungeDestination(target: string): { path: string; dir: string; dirStat: { dev: number; ino: number } } | { refusal: string; code: 2 } {
  const requested = resolve(target);
  const requestedDir = dirname(requested);
  let dir: string;
  let dirStat: ReturnType<typeof statSync>;
  try {
    dir = realpathSync(requestedDir);
    dirStat = statSync(dir);
  } catch {
    return { refusal: `--to '${target}': the directory '${requestedDir}' does not exist`, code: 2 as const };
  }
  if (!dirStat.isDirectory()) return { refusal: `--to '${target}': '${requestedDir}' is not a directory`, code: 2 as const };
  return { path: join(dir, basename(requested)), dir, dirStat };
}

/** The operation identity of an expunge destination: its path plus its directory identity. */
export function expungeOperationDestination(path: string, parent: { dev: number; ino: number }): string {
  return JSON.stringify([path, parent.dev, parent.ino]);
}
