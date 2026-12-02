/**
 * The writer lock beside a ledger (`.<name>.issuemd-lock`): who holds it, and
 * whether a leftover one can be cleared safely (dogfood #222).
 *
 * The lock says who wrote it, the timeout message reports that, and an
 * explicit `issuemd unlock FILE --confirm` clears it only when every check
 * passes. Since round 38 (#222, overturning round 36 Q4) a waiting writer
 * also reclaims a lock that passes the very same checks (`reclaimStaleLock`),
 * through the same rename-compare-delete removal, then competes for a new
 * lock with the usual exclusive create, so two reclaimers never both hold
 * it. Locks from another host, pid-only locks, young locks and live holders
 * are never reclaimed. While the leftover lock exists, no writer can take a
 * new one (creation is exclusive), so the remaining race is two concurrent
 * removers; renaming aside and comparing before delete narrows that to the
 * microseconds between one remover's rename and its link-back.
 */
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, linkSync, lstatSync, openSync, readFileSync, readSync, renameSync, unlinkSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";

export const UNLOCK_MIN_AGE_MS = 60_000;
/** A pid-only lock has no host or start time, so it must be much older (round 37 B3). */
export const LEGACY_UNLOCK_MIN_AGE_MS = 10 * 60_000;

export function lockPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), `.${basename(ledgerPath)}.issuemd-lock`);
}

/** First line stays the bare pid so older builds still read their own locks. */
export function lockContent(): string {
  return `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=${randomBytes(8).toString("hex")}\n`;
}

export type LockInfo = {
  path: string;
  /** "file" for a regular lock file; anything else is reported, never read. */
  kind: "file" | "missing" | "other";
  raw?: string;
  pid?: number;
  host?: string;
  started?: string;
  ageMs?: number;
  /** alive/dead on this host; unknown when the host differs or is not recorded. */
  liveness?: "alive" | "dead" | "unknown";
  /** An older build's lock: the bare pid line and nothing else. */
  legacy?: boolean;
  /** Age from the file's mtime, independent of a recorded start time. */
  mtimeAgeMs?: number;
};

function pidState(pid: number): "alive" | "dead" {
  try {
    process.kill(pid, 0);
    return "alive";
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM" ? "alive" : "dead";
  }
}

/** Read a lock without following links or blocking on a FIFO. */
export function readLock(ledgerPath: string, now = Date.now()): LockInfo {
  const path = lockPath(ledgerPath);
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { path, kind: "missing" };
    throw error;
  }
  if (!stat.isFile()) return { path, kind: "other" };
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let raw: string;
  let mtimeMs: number;
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) return { path, kind: "other" };
    const buffer = Buffer.alloc(Math.min(opened.size, 4096));
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    raw = buffer.subarray(0, read).toString("utf8");
    mtimeMs = opened.mtimeMs;
  } finally {
    closeSync(fd);
  }
  const [first = "", ...rest] = raw.split("\n");
  const field = (name: string) => rest.find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1).trim();
  const pid = /^\d+$/.test(first.trim()) ? Number(first.trim()) : undefined;
  const host = field("host");
  const started = field("started");
  const startedMs = started ? Date.parse(started) : Number.NaN;
  // Test-only clock override; inert unless the test-hook switch is also set,
  // so it cannot become a production bypass of the age check.
  const testAge = process.env.ISSUEMD_TEST_HOOKS === "1" ? process.env.ISSUEMD_TEST_LOCK_AGE_MS : undefined;
  const ageMs = testAge != null && /^\d+$/.test(testAge) ? Number(testAge) : now - (Number.isFinite(startedMs) ? startedMs : mtimeMs);
  const liveness = pid == null || host == null || host !== hostname() ? "unknown" : pidState(pid);
  const legacy = pid != null && /^\d+\r?\n?$/.test(raw);
  const mtimeAgeMs = testAge != null && /^\d+$/.test(testAge) ? Number(testAge) : now - mtimeMs;
  return {
    path, kind: "file", raw, ...(pid != null ? { pid } : {}), ...(host ? { host } : {}), ...(started ? { started } : {}), ageMs, liveness,
    ...(legacy ? { legacy: true, mtimeAgeMs } : {}),
  };
}

/** One line for the "lock is held" timeout: who holds it and what to do. */
export function describeLock(info: LockInfo, file: string): string {
  if (info.kind === "missing") return "";
  if (info.kind === "other") return `the lock path is not a regular file; inspect '${info.path}' by hand\n`;
  const who = `held by pid ${info.pid ?? "?"}${info.host ? ` on ${info.host}` : " (no host recorded)"}` +
    `${info.ageMs != null ? `, ${Math.round(info.ageMs / 1000)} s old` : ""}`;
  if (info.liveness === "dead") {
    const quoted = `'${file.replaceAll("'", "'\\''")}'`;
    // Two whole commands, never wrapped in another pair of quotes: a quoted
    // path inside '…' does not paste back into a shell (round 37 A3c).
    return `lock ${who}; that pid is not running on this host. If no other machine writes this file, check it with: issuemd unlock ${quoted} --dry-run\n` +
      `then clear it with: issuemd unlock ${quoted} --confirm\n`;
  }
  if (info.liveness === "alive") return `lock ${who}; that process is still running — wait for it to finish\n`;
  if (info.legacy) {
    const quoted = `'${file.replaceAll("'", "'\\''")}'`;
    return `lock ${who} is a pid-only lock from an older issuemd. If no writer runs anywhere (it records no host, so a writer on another machine sharing this disk cannot be ruled out), ` +
      `check it with 'issuemd unlock ${quoted} --dry-run --legacy'\n`;
  }
  return `lock ${who}; its owner cannot be checked from this host. Confirm no writer is running, then remove '${info.path}' by hand\n`;
}

export type UnlockCheck = { name: string; ok: boolean; detail: string };

/**
 * The opt-in checks for a pid-only lock (round 37 B3): it records no host, so
 * "not running here" is the best evidence available; the higher age bar and
 * the caller's explicit --legacy stand in for the missing host check.
 */
export function legacyUnlockChecks(info: LockInfo): UnlockCheck[] {
  if (info.kind !== "file") return [{ name: "regular file", ok: false, detail: info.kind === "missing" ? "no lock" : "not a regular file" }];
  const state = info.pid == null ? undefined : pidState(info.pid);
  const age = info.mtimeAgeMs ?? 0;
  return [
    { name: "regular file", ok: true, detail: info.path },
    { name: "pid-only lock", ok: !!info.legacy, detail: info.legacy ? "no host recorded: a writer on another machine sharing this disk cannot be ruled out" : "the lock records more than a pid; use unlock without --legacy" },
    { name: "owner exited", ok: state === "dead", detail: info.pid == null ? "no pid recorded" : `pid ${info.pid} ${state === "dead" ? "is not running on this host" : "is running on this host"}` },
    { name: "old enough", ok: age >= LEGACY_UNLOCK_MIN_AGE_MS, detail: `mtime ${Math.round(age / 1000)} s old (needs ${LEGACY_UNLOCK_MIN_AGE_MS / 60_000} min)` },
  ];
}

export function unlockChecks(info: LockInfo): UnlockCheck[] {
  if (info.kind !== "file") return [{ name: "regular file", ok: false, detail: info.kind === "missing" ? "no lock" : "not a regular file" }];
  return [
    { name: "regular file", ok: true, detail: info.path },
    { name: "same host", ok: info.host != null && info.host === hostname(), detail: info.host ? `lock host ${info.host}, this host ${hostname()}` : "no host recorded (lock from an older issuemd)" },
    { name: "owner exited", ok: info.liveness === "dead", detail: info.pid == null ? "no pid recorded" : `pid ${info.pid} ${info.liveness === "dead" ? "is not running" : info.liveness === "alive" ? "is running" : "cannot be checked"}` },
    { name: "old enough", ok: (info.ageMs ?? 0) >= UNLOCK_MIN_AGE_MS, detail: `${Math.round((info.ageMs ?? 0) / 1000)} s old (needs ${UNLOCK_MIN_AGE_MS / 1000} s)` },
  ];
}

/**
 * Remove the lock only if its bytes are still exactly what was checked. The
 * lock is first renamed to a private name, so a second unlocker racing this
 * one cannot make it delete a lock a writer took in between: whatever was
 * renamed is compared, and anything other than the checked bytes is put back
 * with link(2), which never overwrites a lock created meanwhile.
 */
export function removeCheckedLock(ledgerPath: string, checked: LockInfo): "removed" | "changed" {
  const again = readLock(ledgerPath);
  if (again.kind !== "file" || again.raw !== checked.raw) return "changed";
  const aside = join(dirname(checked.path), `.issuemd-unlock-${randomBytes(6).toString("hex")}`);
  try {
    renameSync(checked.path, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "changed";
    throw error;
  }
  let taken: string | undefined;
  try {
    taken = readFileSync(aside, "utf8");
  } catch { /* fall through: treat as changed and try to restore */ }
  if (taken === checked.raw) {
    unlinkSync(aside);
    return "removed";
  }
  try { linkSync(aside, checked.path); } catch { /* a newer lock exists; leave it */ }
  try { unlinkSync(aside); } catch { /* already restored or gone */ }
  return "changed";
}

/**
 * Round 38 #222: a waiting writer clears a lock only when `unlock --confirm`
 * would (same host, pid not running, at least UNLOCK_MIN_AGE_MS old) and its
 * bytes are unchanged at removal. Returns the stderr note on removal; the
 * caller still has to win the exclusive create afterwards.
 */
export function reclaimStaleLock(ledgerPath: string): string | undefined {
  let info: LockInfo;
  try {
    info = readLock(ledgerPath);
  } catch {
    return undefined;
  }
  if (info.kind !== "file" || info.legacy || !unlockChecks(info).every((check) => check.ok)) return undefined;
  if (removeCheckedLock(ledgerPath, info) !== "removed") return undefined;
  return `note: reclaimed a stale lock left by pid ${info.pid} on ${info.host} (started ${info.started ?? "unknown"})\n`;
}
