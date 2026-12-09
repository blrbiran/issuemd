import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { archiveWrites, pinnedDate } from "../tests/kit.js";

// Round 73 final review: plan tokens are a script contract (a reviewed
// preview's `--if-plan` must apply with the next build), so their bytes are
// pinned here without the frozen base build. The literals were printed by the
// round-73 base build (.superpowers/sdd/round73-base/build) on these inputs,
// and HEAD printed the same. The ledger identity every token binds is a
// constant in the child (tests/plan-token-pin.child.ts), which mocks it in its
// own process; the date is pinned.
pinnedDate("2026-12-08");

const PINNED: Record<string, string> = {
  "close: an open id with --note":
    "v2:2026-12-08:42e3bccedbd9e47f140b88759903dac3881a8bfcd91d786f52612b3e1b82706a",
  "close: an open id with --note-file --drop-body":
    "v2:2026-12-08:1f89d3038e92909591ddb7a0caaf6f34fa30520ebdc062711ca825ee3ca55966",
  "close: an open id with --note --keep-body":
    "v2:2026-12-08:5fc5df52789e187965106a256ee8c2630c41b1736da28c4a135aa6d255bc42e5",
  "close: a closed id's note":
    "v2:2026-12-08:06f41513838dcaf58cb8468f34b8d1bf612dbcb598716efb4748dda7abfe4338",
  "compact: --bodies keep-latest=1":
    "v3:2026-12-08:eyJzbmFwc2hvdCI6Ijc4MjQ3YmU4ODdiMTVlMzciLCJpdGVtcyI6W3sia2luZCI6ImV2aWRlbmNlIiwic2VsZWN0b3IiOiIyIiwibGFiZWxzIjpbIuWkjeaguOiusOW9le-8iDIwMjYtMTEtMjjvvIkiXSwic2hhMjU2IjoiMjU4ZmNiOWQ0OTM1YTQxMTEzNzA4MTRlNzEyZDkwYzc2ZDlmMzNiYzI1OWRlZDk1YTk2OWYzMTk5Y2ZhY2ZkNiIsInBvaW50ZXJzIjpbXX1dfQ:98bb37cf019615f507b8b3d4015fcd2876c00f4cb76ae76b2c760d2d05af5828",
  "compact: --section":
    "v3:2026-12-08:eyJzbmFwc2hvdCI6Ijg0ZDg2YjU3YzVkNGZjMDEiLCJpdGVtcyI6W3sia2luZCI6InNlY3Rpb24iLCJzZWxlY3RvciI6IiMjIOiuvuiuoeeslOiusCIsImxhYmVscyI6W10sInNoYTI1NiI6Ijc1ZmZkYWRjNjMxMDNkZDAzNTE1NTM5MGRjMGMwOTIxMGYwNTQ4OGU4NjYxODhmN2E5YzM0NGI1NTA4ODhkNzEiLCJwb2ludGVycyI6W119XX0:546b2a6a43c979f2f3bbfea91023da8c0882ec4be58c2d7ff0c62246a7f83a80",
};

test.skipIf(!archiveWrites)("plan tokens keep their bytes (open close, closed note, compact)", () => {
  const child = fileURLToPath(new URL("../tests/plan-token-pin.child.ts", import.meta.url));
  const out = spawnSync(process.execPath, [child], { encoding: "utf8", env: { ...process.env, TZ: "UTC" } });
  expect({ status: out.status, stderr: out.status === 0 ? "" : out.stderr }).toEqual({ status: 0, stderr: "" });
  expect(JSON.parse(out.stdout)).toEqual(PINNED);
}, 60000);
