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
 * are never reclaimed. Every remover (unlock or a waiting writer) holds an
 * exclusive reclaim sentinel (`<lock>.reclaim`) while it renames the lock
 * aside, so no remover can rename away a lock another writer just took; and
 * every writer re-reads its own lock bytes right before its commit rename,
 * writing nothing (exit 4) if they are gone. Residual: removers from older
 * builds or a hand `rm` ignore the sentinel (the token check still catches
 * the lost lock, short of the microseconds between check and rename).
 *
 * Round 39 §6: containers can share a hostname but not a pid namespace, and
 * then see a live holder as dead. A lock records its writer's pid namespace
 * (`pidns=`, the `/proc/self/ns/pid` link on Linux; absent where unreadable),
 * and a waiting writer reclaims only a lock from its own namespace, or one
 * where neither side can read a namespace (non-Linux, or no readable /proc). A lock without `pidns`
 * read by a process that has one (an older build's lock, or a container) is
 * left to `unlock`, whose checks list the namespace.
 */
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, linkSync, lstatSync, openSync, readFileSync, readlinkSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeSync, type BigIntStats } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { testStage } from "./io.js";

const UNLOCK_MIN_AGE_MS = 60_000;
/** A pid-only lock has no host or start time, so it must be much older (round 37 B3). */
export const LEGACY_UNLOCK_MIN_AGE_MS = 10 * 60_000;

export function lockPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), `.${basename(ledgerPath)}.issuemd-lock`);
}

/**
 * The exclusive create of a lock-like name (the ledger lock, the reclaim
 * sentinel): `{ fd }`, or `{ taken }` when something already holds the name.
 *
 * POSIX: `open(O_CREAT|O_EXCL)`, which never follows a link (EEXIST).
 *
 * Windows (round 74) differs twice. An exclusive create follows a symbolic
 * link at the name and creates its target, so a link (even a dangling one)
 * would be no obstacle: the name is lstat'ed first and anything there means
 * taken; a link planted between that lstat and the create is caught after
 * it (the name must be the very file opened), and the file the create made
 * at the link's target is removed. And a lock that is being deleted while a
 * waiting writer still has it open refuses a new create (EPERM/EACCES) until
 * the last handle closes: that is `{ taken, denied }`, a busy lock, unless it
 * outlasts the wait with no lock there (the caller then reports the error).
 * A refusal that lasts (an ACL that denies creating files there) is thus
 * reported only after the whole lock wait; that delay is accepted. A name
 * Windows cannot even lstat (other than "not found") is `denied` too.
 */
export function createLockFile(path: string): { fd: number } | { taken: true; denied?: NodeJS.ErrnoException } {
  if (process.platform !== "win32") {
    try {
      return { fd: openSync(path, "wx", 0o600) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return { taken: true };
      throw error;
    }
  }
  // bigint stats: a 64-bit NTFS file id does not fit a double.
  const named = (): BigIntStats | NodeJS.ErrnoException | undefined => {
    try {
      return lstatSync(path, { bigint: true });
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : error as NodeJS.ErrnoException;
    }
  };
  const before = named();
  if (before instanceof Error) return { taken: true, denied: before };
  if (before !== undefined) return { taken: true };
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") return { taken: true };
    if (code === "EPERM" || code === "EACCES" || code === "EBUSY") return { taken: true, denied: error as NodeJS.ErrnoException };
    throw error;
  }
  const opened = fstatSync(fd, { bigint: true });
  const now = named();
  if (now !== undefined && !(now instanceof Error) && now.isFile() && now.ino === opened.ino && now.dev === opened.dev) return { fd };
  closeSync(fd);
  try {
    const target = realpathSync(path);
    const made = statSync(target, { bigint: true });
    if (made.ino === opened.ino && made.dev === opened.dev && made.size === 0n) unlinkSync(target);
  } catch { /* nothing more to undo */ }
  return { taken: true };
}

function readPidNamespace(): string | undefined {
  try {
    return readlinkSync("/proc/self/ns/pid") || undefined;
  } catch {
    return undefined;
  }
}

let pidNamespaceReader: () => string | undefined = readPidNamespace;

/** Test-only: replace how the current pid namespace is read; `undefined` restores the real reader. */
export function setPidNamespaceReaderForTest(reader: (() => string | undefined) | undefined): void {
  pidNamespaceReader = reader ?? readPidNamespace;
}

/** This process's pid namespace (Linux: e.g. `pid:[4026531836]`); undefined where it cannot be read. */
export function currentPidNamespace(): string | undefined {
  try {
    return pidNamespaceReader()?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** First line stays the bare pid so older builds still read their own locks. */
export function lockContent(): string {
  const pidns = currentPidNamespace();
  return `${process.pid}\nhost=${hostname()}\n${pidns ? `pidns=${pidns}\n` : ""}started=${new Date().toISOString()}\ntoken=${randomBytes(8).toString("hex")}\n`;
}

type LockInfo = {
  /** The recorded start time is later than this clock; the age came from the mtime. */
  clockSkew?: boolean;
  path: string;
  /** "file" for a regular lock file; anything else is reported, never read. */
  kind: "file" | "missing" | "other";
  raw?: string;
  pid?: number;
  host?: string;
  /** The writer's pid namespace (round 39), when it could read one. */
  pidns?: string;
  started?: string;
  ageMs?: number;
  /** alive/dead on this host; unknown when the host differs or is not recorded, or the lock is from another pid namespace. */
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
  const pidns = field("pidns") || undefined;
  const started = field("started");
  const startedMs = started ? Date.parse(started) : Number.NaN;
  // Test-only clock override; inert unless the test-hook switch is also set,
  // so it cannot become a production bypass of the age check.
  const testAge = process.env.ISSUEMD_TEST_HOOKS === "1" ? process.env.ISSUEMD_TEST_LOCK_AGE_MS : undefined;
  // A start time later than this clock is skew, not an age: fall back to the
  // mtime and never report a negative age (round 41 A4).
  const clockSkew = Number.isFinite(startedMs) && startedMs > now;
  const ageMs = testAge != null && /^\d+$/.test(testAge) ? Number(testAge) : Math.max(0, now - (Number.isFinite(startedMs) && !clockSkew ? startedMs : mtimeMs));
  // A pid from another pid namespace says nothing about this one (round 39).
  const liveness = pid == null || host == null || host !== hostname() || (pidns != null && pidns !== currentPidNamespace()) ? "unknown" : pidState(pid);
  const legacy = pid != null && /^\d+\r?\n?$/.test(raw);
  const mtimeAgeMs = testAge != null && /^\d+$/.test(testAge) ? Number(testAge) : Math.max(0, now - mtimeMs);
  return {
    path, kind: "file", raw, ...(pid != null ? { pid } : {}), ...(host ? { host } : {}), ...(pidns ? { pidns } : {}), ...(started ? { started } : {}), ageMs, liveness, ...(clockSkew ? { clockSkew: true } : {}),
    ...(legacy ? { legacy: true, mtimeAgeMs } : {}),
  };
}

/**
 * How the lock's pid namespace compares with this process's (round 39):
 * "same"; "none" when neither records one (non-Linux, or no readable /proc); "unrecorded" when the
 * lock has none but this process has one (an older build's lock); "other"
 * when the lock has one and it is not this process's.
 */
function pidNamespaceMatch(info: Pick<LockInfo, "pidns">): "same" | "none" | "unrecorded" | "other" {
  const mine = currentPidNamespace();
  if (info.pidns == null) return mine == null ? "none" : "unrecorded";
  return info.pidns === mine ? "same" : "other";
}

/** One line for the "lock is held" timeout: who holds it and what to do. */
export function describeLock(info: LockInfo, file: string): string {
  if (info.kind === "missing") return "";
  if (info.kind === "other") return `the lock path is not a regular file; inspect '${info.path}' by hand\n`;
  const who = `held by pid ${info.pid ?? "?"}${info.host ? ` on ${info.host}` : " (no host recorded)"}` +
    `${info.ageMs != null ? `, ${Math.round(Math.max(0, info.ageMs) / 1000)} s old` : ""}` +
    `${info.clockSkew ? " (its start time is in the future; clock skew?)" : ""}`;
  const namespace = pidNamespaceMatch(info);
  if (namespace === "other" && info.host != null && info.host === hostname()) {
    return `lock ${who} was written in another pid namespace (lock ${info.pidns}, this process ${currentPidNamespace() ?? "none readable"}), ` +
      `so whether that pid runs cannot be checked from here (a container sharing this hostname, say). Confirm no writer is running there, then remove '${info.path}' by hand\n`;
  }
  if (info.liveness === "dead") {
    const waitMs = youngDeadHolderWaitMs(info);
    if (waitMs != null) {
      return `lock ${who}; that pid is not running on this host. issuemd reclaims it automatically once it is ${UNLOCK_MIN_AGE_MS / 1000} s old — retry in about ${Math.ceil(waitMs / 1000)} s\n`;
    }
    const quoted = `'${file.replaceAll("'", "'\\''")}'`;
    // Two whole commands, never wrapped in another pair of quotes: a quoted
    // path inside '…' does not paste back into a shell (round 37 A3c).
    const unrecorded = namespace === "unrecorded"
      ? " The lock records no pid namespace (older issuemd), so a waiting write does not clear it: a writer in a container sharing this hostname cannot be ruled out."
      : "";
    return `lock ${who}; that pid is not running on this host.${unrecorded} If no other machine${unrecorded ? " or container" : ""} writes this file, check it with: issuemd unlock ${quoted} --dry-run\n` +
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

/**
 * Milliseconds until a waiting write reclaims this lock, when the only thing
 * standing in the way is its youth: same host, pid not running, a pid
 * namespace a waiting write accepts (round 41 A4). Otherwise undefined.
 */
export function youngDeadHolderWaitMs(info: LockInfo): number | undefined {
  if (info.kind !== "file" || info.legacy || info.liveness !== "dead") return undefined;
  const failed = unlockChecks(info).filter((check) => !check.ok);
  if (failed.length !== 1 || failed[0]!.name !== "old enough") return undefined;
  const namespace = pidNamespaceMatch(info);
  if (namespace !== "same" && namespace !== "none") return undefined;
  return Math.max(0, UNLOCK_MIN_AGE_MS - Math.max(0, info.ageMs ?? 0));
}

type UnlockCheck = { name: string; ok: boolean; detail: string };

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
    pidNamespaceCheck(info),
  ];
}

/**
 * Round 39 §6. An unrecorded namespace passes here (the caller of `unlock`
 * vouches for it) but never for a waiting writer (`reclaimStaleLock`).
 */
function pidNamespaceCheck(info: LockInfo): UnlockCheck {
  const mine = currentPidNamespace();
  switch (pidNamespaceMatch(info)) {
    case "same": return { name: "pid namespace", ok: true, detail: `lock ${info.pidns}, this process ${mine}` };
    case "none": return { name: "pid namespace", ok: true, detail: "neither the lock nor this process records one" };
    case "unrecorded": return { name: "pid namespace", ok: true, detail: `no pid namespace recorded (lock from an older issuemd); this process ${mine}` };
    case "other": return { name: "pid namespace", ok: false, detail: `lock ${info.pidns}, this process ${mine ?? "none readable"}: the pid cannot be checked from here` };
  }
}

/** Where removers of a stale lock serialize: `.<name>.issuemd-lock.reclaim`. */
export function reclaimSentinelPath(ledgerPath: string): string {
  return `${lockPath(ledgerPath)}.reclaim`;
}

/** A sentinel older than this whose pid is gone on this host, or that records no pid/host, was left by a killed remover. */
const RECLAIM_SENTINEL_MAX_AGE_MS = 10_000;

/** Read a small regular file without following links or blocking on a FIFO. */
function readRegular(path: string): { raw: string; mtimeMs: number } | undefined {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return undefined;
  }
  if (!stat.isFile()) return undefined;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) return undefined;
    const buffer = Buffer.alloc(Math.min(opened.size, 4096));
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return { raw: buffer.subarray(0, read).toString("utf8"), mtimeMs: opened.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

/**
 * Rename `path` aside and delete it only if the renamed bytes are `raw`;
 * anything else is put back with link(2), which never overwrites a file
 * created meanwhile. Any fs error (EPERM/EBUSY on Windows, say) leaves the
 * file where it was as far as we can and reports "changed".
 */
function removeIfUnchanged(path: string, raw: string): "removed" | "changed" {
  const aside = join(dirname(path), `.issuemd-unlock-${randomBytes(6).toString("hex")}`);
  try {
    testStage("reclaim-rename");
    renameSync(path, aside);
  } catch {
    return "changed";
  }
  let taken: string | undefined;
  try {
    taken = readFileSync(aside, "utf8");
  } catch { /* fall through: treat as changed and try to restore */ }
  if (taken === raw) {
    try {
      unlinkSync(aside);
      return "removed";
    } catch { /* could not delete: put it back below */ }
  }
  let restored = false;
  try {
    testStage("reclaim-renamed");
    linkSync(aside, path);
    restored = true;
  } catch { /* a newer file exists */ }
  // Restored: the aside name is just a second link. Not restored and not the
  // checked bytes: it is someone else's file (a remover that believes it holds
  // the sentinel, say); deleting it would leave two holders unaware of each
  // other, so it stays where it is (round 38 review).
  if (restored || taken === raw) {
    try { unlinkSync(aside); } catch { /* already gone */ }
  }
  return "changed";
}

type SentinelOwner = { pid?: number; host?: string; pidns?: string };

function sentinelOwner(raw: string): SentinelOwner {
  const [first = "", ...rest] = raw.split("\n");
  const field = (name: string) => rest.find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1).trim() || undefined;
  const pid = /^\d+$/.test(first.trim()) ? Number(first.trim()) : undefined;
  const host = field("host");
  const pidns = field("pidns");
  return { ...(pid != null ? { pid } : {}), ...(host ? { host } : {}), ...(pidns ? { pidns } : {}) };
}

/**
 * The sentinel's pid can be checked here only on this host and, like a lock
 * (round 39 §6), in this pid namespace or where neither side records one.
 */
function sentinelPidCheckable(owner: SentinelOwner): boolean {
  if (owner.host !== hostname()) return false;
  const namespace = pidNamespaceMatch(owner);
  return namespace === "same" || namespace === "none";
}

/**
 * A leftover sentinel may be cleared once RECLAIM_SENTINEL_MAX_AGE_MS old when
 * its owner is provably gone (same host and pid namespace, pid not running) or
 * unrecorded (no parsable pid or host: a remover killed between create and
 * write). One from another host or pid namespace, or whose pid runs here
 * (possibly reused), is only reported.
 */
function sentinelClearable(owner: SentinelOwner, ageMs: number): boolean {
  if (ageMs < RECLAIM_SENTINEL_MAX_AGE_MS) return false;
  if (owner.pid == null || owner.host == null) return true;
  return sentinelPidCheckable(owner) && pidState(owner.pid) === "dead";
}

/**
 * The reclaim sentinel, if one is in the way: where it is, who holds it, how
 * old it is, and what to do (round 38 review). Empty when there is none.
 */
export function describeSentinel(ledgerPath: string, now = Date.now()): string {
  const path = reclaimSentinelPath(ledgerPath);
  let left: ReturnType<typeof readRegular>;
  try {
    left = readRegular(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "" : `the reclaim sentinel '${path}' cannot be read; inspect it by hand\n`;
  }
  if (!left) {
    try { lstatSync(path); } catch { return ""; }
    return `the reclaim sentinel '${path}' is not a regular file; inspect it by hand\n`;
  }
  const owner = sentinelOwner(left.raw);
  const ageMs = Math.max(0, now - left.mtimeMs);
  const who = owner.pid == null ? "no readable owner" : `pid ${owner.pid}${owner.host ? ` on ${owner.host}` : " (no host recorded)"}`;
  const head = `a stale-lock removal holds the reclaim sentinel '${path}' (${who}, ${Math.round(ageMs / 1000)} s old)`;
  const limit = RECLAIM_SENTINEL_MAX_AGE_MS / 1000;
  if (owner.pid == null || owner.host == null || (sentinelPidCheckable(owner) && pidState(owner.pid) === "dead")) {
    return ageMs < RECLAIM_SENTINEL_MAX_AGE_MS
      ? `${head}; if its owner was killed it is cleared automatically once ${limit} s old — retry then\n`
      : `${head}; it is left over and is cleared on the next retry\n`;
  }
  if (owner.host !== hostname()) {
    return `${head}; its owner cannot be checked from this host. Confirm no issuemd write or unlock is running there, then remove '${path}' by hand\n`;
  }
  if (!sentinelPidCheckable(owner)) {
    const where = owner.pidns == null ? "it records no pid namespace (older issuemd)" : `it was written in another pid namespace (${owner.pidns})`;
    return `${head}; ${where}, so its pid cannot be checked from here (a container sharing this hostname, say). ` +
      `Confirm no issuemd write or unlock is running there, then remove '${path}' by hand\n`;
  }
  return `${head}; that pid is still running on this host — wait for it to finish. If it is not an issuemd process (the pid was reused), remove '${path}' by hand\n`;
}

/**
 * Take the reclaim sentinel (exclusive create). Every remover of a stale lock
 * — `unlock --confirm` and a waiting writer — holds it, so no two removers
 * ever rename the lock aside at once (round 38 #222 review: with two removers
 * one could rename aside the lock the other had just taken). A sentinel left
 * by a killed remover (older than RECLAIM_SENTINEL_MAX_AGE_MS, and either same
 * host and same pid namespace (or neither records one) with its pid gone, or
 * with no parsable pid/host) is cleared with the
 * same compare-before-delete removal; this call then reports busy, and the
 * next poll takes it.
 */
function takeSentinel(ledgerPath: string): string | undefined {
  const path = reclaimSentinelPath(ledgerPath);
  const mine = lockContent();
  let fd: number;
  try {
    const created = createLockFile(path);
    if (!("fd" in created)) {
      if (!created.denied) {
        try {
          const left = readRegular(path);
          if (left && sentinelClearable(sentinelOwner(left.raw), Date.now() - left.mtimeMs)) removeIfUnchanged(path, left.raw);
        } catch { /* leave it */ }
      }
      return undefined;
    }
    fd = created.fd;
  } catch {
    return undefined;
  }
  try {
    writeSync(fd, mine);
  } catch {
    try { closeSync(fd); } catch { /* ignore */ }
    try { unlinkSync(path); } catch { /* ignore */ }
    return undefined;
  } finally {
    try { closeSync(fd); } catch { /* already closed */ }
  }
  return mine;
}

/** Only the holder removes the sentinel, and only while it still holds its bytes. */
function dropSentinel(ledgerPath: string, mine: string): void {
  const path = reclaimSentinelPath(ledgerPath);
  try {
    if (readRegular(path)?.raw === mine) unlinkSync(path);
  } catch { /* a leftover sentinel only delays the next reclaim */ }
}

/**
 * Remove the lock only if its bytes are still exactly what was checked, while
 * holding the reclaim sentinel. The lock is first renamed to a private name:
 * whatever was renamed is compared, and anything other than the checked bytes
 * is put back with link(2), which never overwrites a lock created meanwhile.
 * "busy": another remover holds the sentinel; nothing was touched.
 */
export function removeCheckedLock(ledgerPath: string, checked: LockInfo): "removed" | "changed" | "busy" {
  const sentinel = takeSentinel(ledgerPath);
  if (sentinel == null) return "busy";
  try {
    const again = readLock(ledgerPath);
    if (again.kind !== "file" || again.raw !== checked.raw || checked.raw == null) return "changed";
    return removeIfUnchanged(checked.path, checked.raw);
  } catch {
    return "changed";
  } finally {
    dropSentinel(ledgerPath, sentinel);
  }
}

/**
 * Round 38 #222: a waiting writer clears a lock only when `unlock --confirm`
 * would (same host, pid not running, at least UNLOCK_MIN_AGE_MS old) and its
 * bytes are unchanged at removal. Round 39 §6: and only when the lock's pid
 * namespace is this process's, or neither side records one. Returns the stderr note on removal; the
 * caller still has to win the exclusive create afterwards. Any error means
 * "not reclaimed": the caller keeps waiting as before.
 */
export function reclaimStaleLock(ledgerPath: string): string | undefined {
  try {
    const info = readLock(ledgerPath);
    if (info.kind !== "file" || info.legacy || !unlockChecks(info).every((check) => check.ok)) return undefined;
    const namespace = pidNamespaceMatch(info);
    if (namespace !== "same" && namespace !== "none") return undefined;
    if (removeCheckedLock(ledgerPath, info) !== "removed") return undefined;
    return `note: reclaimed a stale lock left by pid ${info.pid} on ${info.host} (started ${info.started ?? "unknown"})\n`;
  } catch {
    return undefined;
  }
}
