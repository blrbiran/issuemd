import { createHash, randomUUID } from "node:crypto";
import { closeSync, fchmodSync, fstatSync, openSync, readSync, renameSync, unlinkSync, writeSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Rename `from` over `to` once `guard` passes; `guard` returns a refusal
 * (stale, lock lost) or undefined to go ahead, and replaceFile returns that
 * refusal, or undefined once the rename is done.
 *
 * POSIX: `guard` once, then one rename(2), as before.
 *
 * Windows (round 74): a replace fails with EPERM/EACCES/EBUSY while another
 * process (a reader, a writer still waiting for the lock, an editor, a
 * scanner) has `to` open. That is usually transient, so the rename is retried
 * with a short backoff for up to two seconds, and `guard` runs again before
 * every retry: whoever had `to` open may have changed it meanwhile, and a
 * retry must never rename over bytes nobody reviewed. A refusal that lasts
 * (a read-only file, say) is reported after those two seconds.
 */
export function replaceFile<R>(from: string, to: string, guard: () => R | undefined): R | undefined {
  if (process.platform !== "win32") {
    const refused = guard();
    if (refused !== undefined) return refused;
    renameSync(from, to);
    return undefined;
  }
  const deadline = performance.now() + 2_000;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let wait = 5; ; wait = Math.min(wait * 2, 100)) {
    try {
      // Opening the current bytes for the guard can itself hit a Windows
      // sharing conflict. Retry either step, always from a fresh guard.
      const refused = guard();
      if (refused !== undefined) return refused;
      renameSync(from, to);
      return undefined;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") || performance.now() >= deadline) throw error;
      Atomics.wait(pause, 0, 0, wait);
    }
  }
}

type BufferWriteIO = {
  read: <T>(path: string, consume: (fd: number, stat: Stats) => T) => T | undefined;
  sidecarReadChanged: (error: unknown) => boolean;
  fsyncFile: (fd: number) => void;
  fsyncDir: (dir: string) => { durable: boolean; code?: string };
  testStage: (stage: string) => void;
};

/** Read through EOF even after detecting a mismatch so later I/O errors still win. */
function readChunks(fd: number, size: number, consume: (chunk: Buffer, offset: number) => void): number {
  const scratch = Buffer.allocUnsafe(Math.min(Math.max(size, 1), 256 * 1024));
  let offset = 0;
  for (;;) {
    const size = readSync(fd, scratch, 0, scratch.length, null);
    if (size === 0) return offset;
    consume(scratch.subarray(0, size), offset);
    offset += size;
  }
}

export function digestFile(fd: number, stat: Stats): { sha: string; stat: Stats } {
  const hash = createHash("sha256");
  readChunks(fd, stat.size, (chunk) => { hash.update(chunk); });
  return { sha: hash.digest("hex"), stat };
}

/** Compare a stable file's complete byte stream to a prefix and a suffix. */
export function matchesFile(fd: number, size: number, prefix: Buffer, suffix: Buffer): boolean {
  const length = prefix.length + suffix.length;
  let equal = size === length;
  const read = readChunks(fd, size, (chunk, offset) => {
    if (!equal) return;
    const fromPrefix = Math.max(0, Math.min(chunk.length, prefix.length - offset));
    if (fromPrefix && !chunk.subarray(0, fromPrefix).equals(prefix.subarray(offset, offset + fromPrefix))) {
      equal = false;
    }
    if (fromPrefix < chunk.length) {
      const start = offset + fromPrefix - prefix.length;
      equal &&= chunk.subarray(fromPrefix).equals(suffix.subarray(start, start + chunk.length - fromPrefix));
    }
  });
  return equal && read === length;
}

/** Shared sidecar replacement for contiguous and segmented writes. */
export function writeBufferSegmentsAtomically(
  io: BufferWriteIO,
  path: string,
  segments: readonly Buffer[],
  expectedSha: string | "absent",
  mode: number,
  renamedStage: string,
  stillOwned?: () => boolean,
  expectedIdentity?: { dev: number; ino: number },
  destinationStable?: () => boolean,
  beforeRename?: () => boolean,
  preparedIdentity?: (stat: Stats) => void,
): { ok: true; durable: boolean; code?: string } | { ok: false; stale: true } | { ok: false; lockLost: true } {
  const shaNow = () => {
    let current: ReturnType<typeof digestFile> | undefined;
    try { current = io.read(path, digestFile); }
    catch (error) {
      if (expectedIdentity && io.sidecarReadChanged(error)) {
        return { current: undefined, sha: "changed" };
      }
      throw error;
    }
    return { current, sha: current?.sha ?? "absent" };
  };
  const matches = (at: ReturnType<typeof shaNow>) => at.sha === expectedSha && (!expectedIdentity ||
    (at.current?.stat.dev === expectedIdentity.dev && at.current?.stat.ino === expectedIdentity.ino));
  if (destinationStable && !destinationStable()) return { ok: false, stale: true };
  const before = shaNow();
  if (!matches(before)) return { ok: false, stale: true };

  const temp = join(dirname(path), `.issuemd-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  let renamed = false;
  try {
    try {
      for (const segment of segments) {
        let written = 0;
        while (written < segment.length) written += writeSync(fd, segment, written, segment.length - written);
      }
      // An existing archive keeps its own mode; a new one takes the ledger's (S4).
      fchmodSync(fd, before.current ? before.current.stat.mode & 0o7777 : mode);
      io.fsyncFile(fd);
      if (preparedIdentity) preparedIdentity(fstatSync(fd));
    } finally {
      closeSync(fd);
    }
    io.testStage("buffer-before-rename");
    const refused = replaceFile(temp, path, () => {
      if (!matches(shaNow())) return { ok: false as const, stale: true as const };
      if (destinationStable && !destinationStable()) return { ok: false as const, stale: true as const };
      if (beforeRename && !beforeRename()) return { ok: false as const, stale: true as const };
      if (stillOwned && !stillOwned()) return { ok: false as const, lockLost: true as const };
      return undefined;
    });
    if (refused) return refused;
    renamed = true;
    io.testStage(renamedStage);
    return { ok: true, ...io.fsyncDir(dirname(path)) };
  } finally {
    if (!renamed && (!destinationStable || destinationStable())) unlinkSync(temp);
  }
}
