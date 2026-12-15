/** Pure directory planning over an exact, descriptor-scoped node reader. */
import { createHash } from "node:crypto";
import { payloadSha, validFrameKey, type FrameIdentity } from "./archive-file.js";
import { compareIds, idText, parseId } from "./issue-id.js";

type Problem = { problem: string };
export type CatalogEdit = { add: FrameIdentity } | { remove: FrameIdentity };
export type ClosedCatalog = {
  readonly owner: string;
  readonly root: string | undefined;
  members(): readonly FrameIdentity[];
};
type PhysicalNode = { count: number; payload: string };
type ReadNode = (sha256: string) => PhysicalNode | undefined;
type WrittenNode = { sha256: string; payload: string };

const HEX_WIDTH = 64;
const SLOT_BITS = 4 * (1 + HEX_WIDTH);
const MAX_MEMBERS = 65_536;
const MAX_NODES = 2 * MAX_MEMBERS - 1;
const MAX_NODE_BYTES = 256;
const VERSION = { "issuemd:issue-catalog": 1 } as const;

// Within a branch, all keys share the prefix before its bit. `first` is
// the minimum key, so it also represents that entire common prefix.
type NodeData = { first: string; size: number; digest?: string };
type Leaf = NodeData & { type: "leaf"; member: FrameIdentity };
type Branch = NodeData & { type: "branch"; bit: number; left: Node; right: Node };
type Node = Leaf | Branch;
type VerifiedTree = { node: Node | undefined; digests: ReadonlySet<string> };
const bases = new WeakMap<ClosedCatalog, VerifiedTree>();

function canonicalId(text: string) {
  const parsed = typeof text === "string" && text.length <= 17 ? parseId(text) : undefined;
  return parsed && idText(parsed) === text ? parsed : undefined;
}

function fullSha(value: unknown): value is string {
  return typeof value === "string" && value.length === HEX_WIDTH && /^[0-9a-f]+$/u.test(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function memberLeaf(owner: string, value: unknown, digest?: string): Leaf | undefined {
  if (!record(value)) return undefined;
  const { kind, key, sha256 } = value;
  if (typeof kind !== "string" || typeof key !== "string" || !fullSha(sha256)) return undefined;
  let first: string;
  if (kind === "close-note") {
    if (!key.startsWith(`${owner}.`) || !validFrameKey(kind, key)) return undefined;
    const ordinal = Number(key.slice(owner.length + 1));
    first = "2" + ordinal.toString(16).padStart(HEX_WIDTH, "0");
  } else {
    if (key !== owner) return undefined;
    switch (kind) {
      case "body": first = "0".repeat(1 + HEX_WIDTH); break;
      case "criteria": first = "1" + "0".repeat(HEX_WIDTH); break;
      case "evidence": first = "3" + sha256; break;
      default: return undefined;
    }
  }
  return { type: "leaf", member: { kind, key, sha256 }, first, size: 1, digest };
}

function leafPayload(owner: string, member: FrameIdentity): string {
  return JSON.stringify({ ...VERSION, owner, type: "leaf", member });
}

function branchPayload(owner: string, bit: number, left: string, right: string): string {
  return JSON.stringify({ ...VERSION, owner, type: "branch", bit, left, right });
}

function branchNode(bit: number, left: Node, right: Node, digest?: string): Branch {
  return { type: "branch", bit, left, right, first: left.first, size: left.size + right.size, digest };
}

function bitAt(key: string, bit: number): number {
  const nibble = parseInt(key[bit >> 2]!, 16);
  return (nibble >> (3 - (bit & 3))) & 1;
}

function firstDifferentBit(left: string, right: string): number {
  if (left === right) return SLOT_BITS;
  let at = 0;
  while (left.charCodeAt(at) === right.charCodeAt(at)) at++;
  const different = parseInt(left[at]!, 16) ^ parseInt(right[at]!, 16);
  return 4 * at + Math.clz32(different) - 28;
}

function makeCatalog(owner: string, node: Node | undefined, digests: ReadonlySet<string>): ClosedCatalog {
  const catalog: ClosedCatalog = Object.freeze({
    owner,
    root: node?.digest,
    members() {
      const members: FrameIdentity[] = [];
      const visit = (current: Node) => {
        if (current.type === "leaf") members.push({ ...current.member });
        else {
          visit(current.left);
          visit(current.right);
        }
      };
      if (node) visit(node);
      return members;
    },
  });
  bases.set(catalog, { node, digests });
  return catalog;
}

export function emptyClosedCatalog(owner: string): ClosedCatalog {
  if (!canonicalId(owner)) throw new RangeError("closed catalog requires a canonical exact owner");
  return makeCatalog(owner, undefined, new Set());
}

/** Read each reachable directory node once. The reader supplies the physical
 * count from the same archive view. Leaf members are attachment identities
 * for the caller to resolve by kind, key and SHA. */
export function verifyClosedCatalog(owner: string, root: string, read: ReadNode): ClosedCatalog | Problem {
  if (!canonicalId(owner) || !fullSha(root)) return { problem: "invalid closed catalog owner or root SHA" };
  const digests = new Set<string>();
  function visit(digest: string, parentBit: number): Node | Problem {
    if (digests.has(digest)) return { problem: `repeated closed catalog node ${digest}` };
    if (digests.size >= MAX_NODES) return { problem: "closed catalog exceeds the node budget" };
    digests.add(digest);
    let physical: PhysicalNode | undefined;
    try { physical = read(digest); }
    catch { return { problem: `unreadable closed catalog node ${digest}` }; }
    if (!physical || physical.count !== 1) return { problem: `closed catalog node ${digest} requires exactly one physical frame` };
    const { payload } = physical;
    if (typeof payload !== "string" || payload.length > MAX_NODE_BYTES || Buffer.byteLength(payload) > MAX_NODE_BYTES || payloadSha([payload]) !== digest) {
      return { problem: `invalid closed catalog payload or SHA for node ${digest}` };
    }
    let decoded: unknown;
    try { decoded = JSON.parse(payload); }
    catch { return { problem: `invalid closed catalog node JSON for ${digest}` }; }
    if (!record(decoded) || decoded["issuemd:issue-catalog"] !== VERSION["issuemd:issue-catalog"] || decoded.owner !== owner) {
      return { problem: `invalid closed catalog node version or owner for ${digest}` };
    }
    if (decoded.type === "leaf") {
      const leaf = memberLeaf(owner, decoded.member, digest);
      return leaf && leafPayload(owner, leaf.member) === payload ? leaf : { problem: `invalid closed catalog leaf ${digest}` };
    }
    const { bit, left, right } = decoded;
    if (decoded.type !== "branch" || typeof bit !== "number" || !Number.isInteger(bit) || bit <= parentBit || bit >= SLOT_BITS ||
        !fullSha(left) || !fullSha(right) || branchPayload(owner, bit, left, right) !== payload) {
      return { problem: `invalid closed catalog branch ${digest}` };
    }
    const low = visit(left, bit);
    if ("problem" in low) return low;
    const high = visit(right, bit);
    if ("problem" in high) return high;
    if (firstDifferentBit(low.first, high.first) !== bit || bitAt(low.first, bit) !== 0) {
      return { problem: `invalid closed catalog branch ranges for ${digest}` };
    }
    return branchNode(bit, low, high, digest);
  }
  const node = visit(root, -1);
  return "problem" in node ? node : makeCatalog(owner, node, digests);
}

function terminal(node: Node, slot: string): Leaf {
  while (node.type === "branch") node = bitAt(slot, node.bit) === 0 ? node.left : node.right;
  return node;
}

/** Copy just the route to the replacement, collapsing a branch on removal. */
function replacePath(node: Node, slot: string, stopBit: number, replace: (old: Node) => Node | undefined): Node | undefined {
  if (node.type === "leaf" || node.bit >= stopBit) return replace(node);
  if (bitAt(slot, node.bit) === 0) {
    const left = replacePath(node.left, slot, stopBit, replace);
    return left ? branchNode(node.bit, left, node.right) : node.right;
  }
  const right = replacePath(node.right, slot, stopBit, replace);
  return right ? branchNode(node.bit, node.left, right) : node.left;
}

export function editClosedCatalog(catalog: ClosedCatalog, edits: readonly CatalogEdit[]): { root?: string; written: readonly WrittenNode[] } | Problem {
  const base = bases.get(catalog);
  if (!base) return { problem: "closed catalog edit requires a verified base" };
  const { owner } = catalog;
  let node = base.node;
  for (const edit of edits) {
    const add = "add" in edit;
    const leaf = memberLeaf(owner, add ? edit.add : edit.remove);
    if (!leaf) return { problem: "invalid closed catalog member identity or owner" };
    const { first: slot, member } = leaf;
    const found = node && terminal(node, slot);
    const sameSlot = found?.first === slot;
    if (!add) {
      if (!node || !sameSlot || found.member.sha256 !== member.sha256) return { problem: `missing exact closed catalog member ${member.kind} ${member.key}` };
      node = replacePath(node, slot, SLOT_BITS, () => undefined);
    } else if (!node) {
      node = leaf;
    } else if (sameSlot) {
      if (found.member.sha256 !== member.sha256) return { problem: `occupied closed catalog slot ${member.kind} ${member.key}` };
    } else {
      const bit = firstDifferentBit(found!.first, slot);
      node = replacePath(node, slot, bit, (old) => bitAt(slot, bit) === 0 ? branchNode(bit, leaf, old) : branchNode(bit, old, leaf));
    }
  }
  if (node && node.size > MAX_MEMBERS) return { problem: "closed catalog exceeds the node budget" };

  // Defer hashing until the final root is known. Intermediate paths from
  // the batch disappear, and verified subtrees end the walk immediately.
  const written: WrittenNode[] = [];
  const seal = (current: Node): string => {
    if (current.digest !== undefined) return current.digest;
    const payload = current.type === "leaf" ? leafPayload(owner, current.member) :
      branchPayload(owner, current.bit, seal(current.left), seal(current.right));
    const sha256 = payloadSha([payload]);
    if (!base.digests.has(sha256)) written.push({ sha256, payload });
    return sha256;
  };
  return { root: node && seal(node), written };
}

export function closedCatalogWitness(roots: readonly { id: string; sha256: string }[]): { count: number; sha256: string } | Problem {
  const ordered = [];
  const seen = new Set<string>();
  for (const { id, sha256 } of roots) {
    const parsed = canonicalId(id);
    if (!parsed || !fullSha(sha256)) return { problem: "invalid closed catalog witness entry" };
    if (seen.has(id)) return { problem: `repeated closed catalog witness owner ${id}` };
    seen.add(id);
    ordered.push({ id, sha256, parsed });
  }
  ordered.sort((left, right) => compareIds(left.parsed, right.parsed));
  const count = ordered.length;
  const hash = createHash("sha256").update(`issuemd:closed-issue-catalog-witness:v1\0${count}\0`);
  for (const { id, sha256 } of ordered) hash.update(`${id.length}:${id}${sha256}`);
  return { count, sha256: hash.digest("hex") };
}
