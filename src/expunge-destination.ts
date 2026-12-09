import { createHash } from "node:crypto";
import { statSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { readBytesNoFollow } from "./io.js";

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

/**
 * What a run saw at the destination (round 74 Task 9c, owner decision
 * 2026-12-09): "absent"; or the regular file there, by identity (dev/ino) and
 * by the SHA-256 of its bytes; or "unreadable" (a symbolic link, a special
 * file, a read error), which `prepareExpungeTarget` refuses on its own.
 */
export type ExpungeTargetState = "absent" | "unreadable" | [dev: number, ino: number, sha256: string];

export const targetSha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Read the destination as `prepareExpungeTarget` does (no symlinks) and name its state. */
export function expungeTargetState(path: string): ExpungeTargetState {
  try {
    const read = readBytesNoFollow(path);
    return read ? [read.stat.dev, read.stat.ino, targetSha256(read.raw)] : "absent";
  } catch {
    return "unreadable";
  }
}

/**
 * The operation identity of an expunge destination: its path, its directory
 * identity and the target's state. The state binds the preview token to the
 * target the reviewer saw: deleted, replaced, edited or created in between,
 * the apply is refused as a stale preview (E132, exit 4) before the lock.
 */
export function expungeOperationDestination(path: string, parent: { dev: number; ino: number }, state: ExpungeTargetState): string {
  return JSON.stringify([path, parent.dev, parent.ino, state]);
}

/** Whether two operation destinations name the same path and directory (their target states may differ). */
export function sameExpungePlace(a: string, b: string | undefined): boolean {
  if (b === undefined) return false;
  const place = (destination: string) => JSON.stringify((JSON.parse(destination) as unknown[]).slice(0, 3));
  return place(a) === place(b);
}
