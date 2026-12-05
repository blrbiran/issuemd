/** Exact multi-pattern line matching. No match can span two calls to scan. */
export function indexPayloads(patterns: readonly (readonly string[])[], stateLimit = Infinity) {
  type State = { next: Map<string, number>; failure: number; seen: boolean };
  const make = (): State => ({ next: new Map(), failure: 0, seen: false });
  const states = [make()];
  const ends: number[] = [];
  for (const pattern of patterns) {
    let at = 0;
    for (const line of pattern) {
      const next = states[at]!.next;
      if (!next.has(line)) {
        if (states.length >= stateLimit) return undefined;
        next.set(line, states.length);
        states.push(make());
      }
      at = next.get(line)!;
    }
    ends.push(at);
  }
  function advance(from: number, line: string): number {
    let to = states[from]!.next.get(line);
    while (to === undefined && from !== 0) {
      from = states[from]!.failure;
      to = states[from]!.next.get(line);
    }
    return to ?? 0;
  }

  // Aho–Corasick: process shorter prefixes first, so each failure chain is
  // already available. Exact strings are the alphabet; no hash collisions.
  const bfs = [...states[0]!.next.values()];
  for (let i = 0; i < bfs.length; i++) {
    const state = states[bfs[i]!]!;
    for (const [line, target] of state.next) {
      states[target]!.failure = advance(state.failure, line);
      bfs.push(target);
    }
  }
  return {
    scan(text: Iterable<string>): void {
      let at = 0;
      for (const line of text) {
        at = advance(at, line);
        states[at]!.seen = true;
      }
    },
    matches(): boolean[] {
      // One pass over failure links marks all matching suffixes. Traversing
      // them for every input line would be quadratic on repetitive text.
      for (let i = bfs.length - 1; i >= 0; i--) {
        const state = states[bfs[i]!]!;
        if (state.seen) states[state.failure]!.seen = true;
      }
      return ends.map((at) => at !== 0 && states[at]!.seen);
    },
  };
}

/** Exact contiguous search for small scans and the bounded-index fallback. */
export function verbatimPayloadIn(text: readonly string[]): (payload: readonly string[]) => boolean {
  let index: Map<string, number[]> | undefined;
  return (payload) => {
    if (!index) {
      index = new Map();
      text.forEach((line, at) => {
        const seen = index!.get(line);
        if (seen) seen.push(at);
        else index!.set(line, [at]);
      });
    }
    return (index.get(payload[0]!) ?? []).some((at) => payload.every((line, offset) => text[at + offset] === line));
  };
}

/** Multiple repeated scans warrant one shared index, bounded by distinct prefixes. */
export function matchArchivePayloads(
  payloads: readonly (readonly string[])[], ledger: readonly string[], backups: Iterable<readonly string[]>,
): { inLedger: Set<readonly string[]>; inBackup: Set<readonly string[]> } {
  const inLedger = new Set<readonly string[]>();
  const inBackup = new Set<readonly string[]>();
  const index = payloads.length >= 32 ? indexPayloads(payloads, 256 * 1024) : undefined;
  if (!index) {
    // Do not keep a positional index for every backup alive at once.
    const live = verbatimPayloadIn(ledger);
    let pending = payloads.filter((payload) => {
      if (!live(payload)) return true;
      inLedger.add(payload);
      return false;
    });
    if (pending.length > 0) for (const backup of backups) {
      const matches = verbatimPayloadIn(backup);
      pending = pending.filter((payload) => {
        if (!matches(payload)) return true;
        inBackup.add(payload);
        return false;
      });
      if (pending.length === 0) break;
    }
    return { inLedger, inBackup };
  }
  index.scan(ledger);
  const live = index.matches();
  if (live.some((seen) => !seen)) {
    for (const backup of backups) index.scan(backup);
  }
  const anywhere = index.matches();
  payloads.forEach((payload, i) => {
    if (live[i]) inLedger.add(payload);
    else if (anywhere[i]) inBackup.add(payload);
  });
  return { inLedger, inBackup };
}
