import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { payloadSha, type FrameIdentity } from "../../src/archive-file.js";
import {
  closedCatalogWitness, editClosedCatalog, emptyClosedCatalog, verifyClosedCatalog,
  type ClosedCatalog, type CatalogEdit,
} from "../../src/closed-issue-catalog.js";

const owner = "8a";
const sha = (text: string) => payloadSha([text]);
const frame = (kind: string, key: string, content = `${kind} ${key}`): FrameIdentity => ({ kind, key, sha256: sha(content) });
const note = (ordinal: number) => frame("close-note", `${owner}.${ordinal}`);
const leaf = (id: string, member: FrameIdentity) => JSON.stringify({ "issuemd:issue-catalog": 1, owner: id, type: "leaf", member });
const branch = (bit: number, left: string, right: string) => JSON.stringify({ "issuemd:issue-catalog": 1, owner, type: "branch", bit, left, right });

type Physical = { count: number; payload: string };

function store(archive: Map<string, Physical>, payload: string, count = 1): string {
  const sha256 = sha(payload);
  archive.set(sha256, { count, payload });
  return sha256;
}

function unwrap<T extends object>(result: T | { problem: string }): T {
  if ("problem" in result) throw new Error(String(result.problem));
  return result;
}

function commit(catalog: ClosedCatalog, edits: readonly CatalogEdit[], archive = new Map<string, Physical>()) {
  const result = unwrap(editClosedCatalog(catalog, edits));
  expect(result.root).toMatch(/^[a-f0-9]{64}$/u);
  for (const { sha256, payload } of result.written) {
    expect(archive.has(sha256)).toBe(false);
    expect(store(archive, payload)).toBe(sha256);
  }
  const next = unwrap(verifyClosedCatalog(catalog.owner, result.root!, (digest) => archive.get(digest)));
  return { ...result, next, archive };
}

test("adding a note gives a full root that reads back the original identity", () => {
  const empty = emptyClosedCatalog(owner);
  const member = note(1);
  const first = commit(empty, [{ add: member }]);
  expect(first.next.owner).toBe(owner);
  expect(first.next.root).toBe(first.root);
  expect(first.next.members()).toEqual([member]);
  expect(first.written).toEqual([{ sha256: sha(leaf(owner, member)), payload: leaf(owner, member) }]);
  expect(empty.root).toBeUndefined();
  expect(empty.members()).toEqual([]);
});

test("the same exact membership yields the same root and bytes in any insertion order", () => {
  const body = frame("body", owner);
  const criteria = frame("criteria", owner);
  const firstEvidence = { kind: "evidence", key: owner, sha256: "a".repeat(63) + "1" };
  const secondEvidence = { ...firstEvidence, sha256: "a".repeat(63) + "2" };
  const order = [body, criteria, note(2), note(10), note(Number.MAX_SAFE_INTEGER), firstEvidence, secondEvidence];
  const empty = emptyClosedCatalog(owner);
  const first = commit(empty, [secondEvidence, note(10), body, note(2), firstEvidence, criteria, order[4]!].map((add) => ({ add })));
  const rebuilt = commit(empty, [...order].reverse().map((add) => ({ add })));
  expect(first.next.members()).toEqual(order);
  expect(rebuilt.root).toBe(first.root);
  expect(rebuilt.written).toEqual(first.written);
  expect(first.written).toHaveLength(2 * order.length - 1);
});

test("partial note removal collapses its branch and shares the untouched subtree", () => {
  const notes = [note(4), note(5), note(6), note(7)];
  const empty = emptyClosedCatalog(owner);
  const old = commit(empty, notes.map((add) => ({ add })));
  const oldBytes = new Map([...old.archive].map(([digest, physical]) => [digest, { ...physical }]));
  const next = commit(old.next, [{ remove: notes[1]! }], old.archive);
  const rebuilt = commit(empty, [notes[0]!, notes[2]!, notes[3]!].map((add) => ({ add })));
  expect(next.root).toBe(rebuilt.root);
  expect(next.written).toHaveLength(1);
  expect(next.next.members()).toEqual([notes[0], notes[2], notes[3]]);
  expect(old.next.members()).toEqual(notes);
  expect(oldBytes.size).toBe(7);
  for (const [digest, physical] of oldBytes) expect(old.archive.get(digest)).toEqual(physical);
  expect(unwrap(verifyClosedCatalog(owner, old.root!, (digest) => old.archive.get(digest))).members()).toEqual(notes);
  expect(editClosedCatalog(next.next, next.next.members().map((remove) => ({ remove })))).toEqual({ root: undefined, written: [] });
});

test("a batch emits only reachable new nodes and a retry of the same identity emits nothing", () => {
  const stable = note(1);
  const temporary = note(3);
  const old = commit(emptyClosedCatalog(owner), [{ add: stable }]);
  expect(editClosedCatalog(old.next, [{ add: stable }, { add: temporary }, { remove: temporary }, { remove: stable }, { add: stable }]))
    .toEqual({ root: old.root, written: [] });
  const next = editClosedCatalog(old.next, [{ add: temporary }, { add: note(2) }, { remove: temporary }]);
  const clean = editClosedCatalog(old.next, [{ add: note(2) }]);
  expect(next).toEqual(clean);
  expect(unwrap(clean).written).toHaveLength(2);
});

test("edits require a trusted base, canonical exact owner and full identity for each slot", () => {
  const empty = emptyClosedCatalog(owner);
  const body = frame("body", owner);
  const wrongBody = frame("body", owner, "different body bytes");
  const wrongNote = frame("close-note", `${owner}.1`, "different note bytes");
  const old = commit(empty, [{ add: body }, { add: note(1) }]);
  const forgeries = [frame("body", "8"), frame("evidence", "08a"), frame("close-note", "8.1"), frame("close-note", "8a.01"),
    frame("close-note", "8a.9007199254740992"), frame("section", owner), { ...body, sha256: body.sha256.slice(0, 16) }];
  for (const add of forgeries) expect(editClosedCatalog(empty, [{ add }])).toHaveProperty("problem");
  for (const add of [wrongBody, wrongNote]) expect(editClosedCatalog(old.next, [{ add }])).toHaveProperty("problem");
  for (const remove of [wrongBody, wrongNote, note(2)]) expect(editClosedCatalog(old.next, [{ remove }])).toHaveProperty("problem");
  expect(editClosedCatalog({ ...old.next }, [{ add: note(2) }])).toHaveProperty("problem");
  expect(() => emptyClosedCatalog("8–9")).toThrow();
  expect(old.next.members()).toEqual([body, note(1)]);
});

test("root and child nodes each require exactly one readable physical frame and matching payload SHA", () => {
  const { root, archive } = commit(emptyClosedCatalog(owner), [{ add: note(1) }, { add: note(3) }, { add: note(4) }]);
  // In this fixture the two notes 1 and 3 share an internal branch.
  expect(archive.size).toBe(5);
  for (const [target, physical] of archive) {
    for (const bad of [undefined, { ...physical, count: 0 }, { ...physical, count: 2 }, { ...physical, payload: `${physical.payload} ` }]) {
      const result = verifyClosedCatalog(owner, root!, (digest) => digest === target ? bad : archive.get(digest));
      expect(result).toHaveProperty("problem");
    }
  }
  expect(verifyClosedCatalog(owner, root!, () => { throw new Error("unreadable frame"); })).toHaveProperty("problem");
  let read = false;
  expect(verifyClosedCatalog(owner, root!.slice(0, 16), () => { read = true; return undefined; })).toHaveProperty("problem");
  expect(read).toBe(false);
});

test("decoded nodes reject crossed owners, extra fields, escapes and source prose", () => {
  const archive = new Map<string, Physical>();
  const valid = leaf(owner, note(1));
  expect(unwrap(verifyClosedCatalog(owner, store(archive, valid), (digest) => archive.get(digest))).members()).toEqual([note(1)]);
  const malformed = [leaf("8", frame("close-note", "8.1")), leaf(owner, frame("close-note", "8.1")),
    leaf(owner, note(1)).replace('"8a"', '"8\\u0061"'), `${valid}\n`, `${valid.slice(0, -1)},"extra":0}`,
    JSON.stringify(`~~~\n<!-- issuemd:issue-catalog owner=${owner} -->\n~~~`), `\`${valid}\``];
  for (const payload of malformed) {
    expect(verifyClosedCatalog(owner, store(archive, payload), (digest) => archive.get(digest))).toHaveProperty("problem");
  }
  const left = store(archive, leaf("8", frame("close-note", "8.2")));
  const right = store(archive, leaf(owner, note(3)));
  expect(verifyClosedCatalog(owner, store(archive, branch(259, left, right)), (digest) => archive.get(digest))).toHaveProperty("problem");
});

test("branch validation rejects reversed ranges, skipped higher splits, aliases and impossible depth", () => {
  const archive = new Map<string, Physical>();
  const left = store(archive, leaf(owner, note(2)));
  const right = store(archive, leaf(owner, note(3)));
  const valid = store(archive, branch(259, left, right));
  expect(unwrap(verifyClosedCatalog(owner, valid, (digest) => archive.get(digest))).members()).toEqual([note(2), note(3)]);
  const anotherBody = store(archive, leaf(owner, frame("body", owner, "other")));
  const body = store(archive, leaf(owner, frame("body", owner)));
  const earlier = store(archive, leaf(owner, note(1)));
  const malformed = [branch(259, right, left), branch(258, left, right), branch(259, left, earlier), branch(259, left, left),
    branch(3, body, anotherBody), branch(260, left, right), branch(-1, left, right), branch(259, valid, right),
    branch(258, valid, left), branch(259, left, right.slice(0, 16))];
  for (const payload of malformed) {
    expect(verifyClosedCatalog(owner, store(archive, payload), (digest) => archive.get(digest))).toHaveProperty("problem");
  }
  const forgedCycle = "0".repeat(64);
  archive.set(forgedCycle, { count: 1, payload: branch(258, forgedCycle, right) });
  expect(verifyClosedCatalog(owner, forgedCycle, (digest) => archive.get(digest))).toHaveProperty("problem");
});

test("the root-set witness commits to sorted exact IDs and rejects stale, missing or repeated entries", () => {
  const root8 = { id: "8", sha256: "a".repeat(64) };
  const root8a = { id: "8a", sha256: "b".repeat(64) };
  const root10 = { id: "10", sha256: "c".repeat(64) };
  const expected = createHash("sha256").update(`issuemd:closed-issue-catalog-witness:v1\0${3}\0` +
    `1:8${root8.sha256}2:8a${root8a.sha256}2:10${root10.sha256}`).digest("hex");
  const witness = closedCatalogWitness([root10, root8a, root8]);
  expect(witness).toEqual({ count: 3, sha256: expected });
  expect(closedCatalogWitness([root8, root8a, root10])).toEqual(witness);
  const priorRoot = commit(emptyClosedCatalog(owner), [{ add: note(1) }]);
  const newerRoot = commit(priorRoot.next, [{ add: note(2) }], priorRoot.archive);
  const before = closedCatalogWitness([root8, { id: owner, sha256: priorRoot.root! }]);
  const after = closedCatalogWitness([root8, { id: owner, sha256: newerRoot.root! }]);
  expect(unwrap(before).count).toBe(unwrap(after).count);
  expect(before).not.toEqual(after);
  expect(closedCatalogWitness([root8, root10])).not.toEqual(witness);
  expect(closedCatalogWitness([root8a, root8a])).toHaveProperty("problem");
  expect(closedCatalogWitness([root8a, { ...root8a, sha256: root10.sha256 }])).toHaveProperty("problem");
  for (const id of ["08", "8a–9", "8A", "8\n", "8 "]) expect(closedCatalogWitness([{ ...root8, id }])).toHaveProperty("problem");
  expect(closedCatalogWitness([{ ...root8, sha256: root8.sha256.slice(0, 16) }])).toHaveProperty("problem");
  expect(unwrap(closedCatalogWitness([])).count).toBe(0);
});

// Reopening each historical root is quadratic overall. Keep that longer
// experiment opt-in while running the same update assertions by default.
const fullGrowth = process.env.ISSUEMD_TEST_CATALOG_GROWTH === "1";

test("sequential note appends emit only their changed paths", () => {
  const archive = new Map<string, Physical>();
  let catalog = emptyClosedCatalog(owner);
  let peakNodes = 0;
  let peakBytes = 0;
  let totalNodes = 0;
  let totalBytes = 0;
  const end = fullGrowth ? 4096 : 256;
  for (let ordinal = 1; ordinal <= end; ordinal++) {
    const result = unwrap(editClosedCatalog(catalog, [{ add: note(ordinal) }]));
    const bytes = result.written.reduce((sum, item) => sum + Buffer.byteLength(item.payload), 0);
    const pathBound = Math.ceil(Math.log2(ordinal)) + 1;
    expect(result.written.length).toBeGreaterThan(0);
    expect(result.written.length).toBeLessThanOrEqual(pathBound);
    expect(bytes).toBeLessThanOrEqual(pathBound * 256);
    for (const { sha256, payload } of result.written) {
      expect(archive.has(sha256)).toBe(false);
      archive.set(sha256, { count: 1, payload });
    }
    catalog = unwrap(verifyClosedCatalog(owner, result.root!, (digest) => archive.get(digest)));
    peakNodes = Math.max(peakNodes, result.written.length);
    peakBytes = Math.max(peakBytes, bytes);
    totalNodes += result.written.length;
    totalBytes += bytes;
    if (ordinal === 256 || ordinal === 1024 || ordinal === 4096) {
      const members = catalog.members();
      expect(members).toHaveLength(ordinal);
      expect(members.at(-1)).toEqual(note(ordinal));
      const flatBytes = Buffer.byteLength(JSON.stringify(members));
      expect(peakBytes).toBeLessThan(flatBytes);
      console.info(`catalog notes=${ordinal} peakNodes=${peakNodes} peakBytes=${peakBytes} totalNodes=${totalNodes} totalBytes=${totalBytes} flatBytes=${flatBytes}`);
    }
  }
}, fullGrowth ? 120_000 : 5_000);
