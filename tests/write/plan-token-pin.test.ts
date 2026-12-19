import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { archiveWrites, pinnedDate } from "../kit.js";

// Round 73 final review: plan tokens are a script contract (a reviewed
// preview's `--if-plan` must apply with the next build), so their bytes are
// pinned here without the frozen base build. The literals were printed by the
// round-73 base build (.superpowers/sdd/round73-base/build) on these inputs
// (round 74 added the two manifest verbs; the child accepts that build's src
// directory as its argument), and HEAD printed the same. The ledger identity
// and the manifest directory identity every token binds are constants in the
// child (tests/plan-token-pin.child.ts), which mocks them in its own process;
// the date and the time zone are pinned in the child's environment.
// Round 10 re-pinned the three open-id close tokens on purpose: a one-item
// body criterion no longer writes a criteria items record (spec
// 2026-12-19-ledger-vocabulary-design §2.2), so those plans changed; a
// preview from an older build is refused as stale (exit 4) and re-previewed.
pinnedDate("2026-12-08");

const PINNED: Record<string, string> = {
  "close: an open id with --note":
    "v2:2026-12-08:79c687a9e2d766adebc8ef7229ff2008b106674e98ccaa4b95f2f8dd9c355833",
  "close: an open id with --note-file --drop-body":
    "v2:2026-12-08:2d087186d4edb2b950a301ee30dc6c928fe7e8760cea7595f2335ca7b78849b9",
  "close: an open id with --note --keep-body":
    "v2:2026-12-08:12ec2ba96fe4bac0b18197773f4100b749c5a6cc4136adff07ca25b1e9ad9799",
  "close: a closed id's note":
    "v2:2026-12-08:06f41513838dcaf58cb8468f34b8d1bf612dbcb598716efb4748dda7abfe4338",
  "body --from-manifest: two items":
    "v2:2026-12-08:114289bef7486d9f02e9e68893e012fdd75cec1fe3032e41b5182ddb931daf31",
  "close --criteria-manifest: auto and given summaries":
    "v2:2026-12-08:3fbdf695a697e8d697e20aefdc77d6053b98b43e215aef7d41d7cd3c083ff519",
  "compact: --bodies keep-latest=1":
    "v3:2026-12-08:eyJzbmFwc2hvdCI6Ijc4MjQ3YmU4ODdiMTVlMzciLCJpdGVtcyI6W3sia2luZCI6ImV2aWRlbmNlIiwic2VsZWN0b3IiOiIyIiwibGFiZWxzIjpbIuWkjeaguOiusOW9le-8iDIwMjYtMTEtMjjvvIkiXSwic2hhMjU2IjoiMjU4ZmNiOWQ0OTM1YTQxMTEzNzA4MTRlNzEyZDkwYzc2ZDlmMzNiYzI1OWRlZDk1YTk2OWYzMTk5Y2ZhY2ZkNiIsInBvaW50ZXJzIjpbXSwibGF5b3V0IjoiMjEwMzkzYzMwYzE2YTNkNTEwY2ViZjRlY2M0NTYyZDk2ZTBiMGU3Y2I5MDFhNGZmNjc5MzcyNDVjODE2NDkzZSJ9XX0:29b719255eae60a285c50660c0e233b519e4a480196ea103f1fe54c8eb7c0be6",
  "compact: --section":
    "v3:2026-12-08:eyJzbmFwc2hvdCI6Ijg0ZDg2YjU3YzVkNGZjMDEiLCJpdGVtcyI6W3sia2luZCI6InNlY3Rpb24iLCJzZWxlY3RvciI6IiMjIOiuvuiuoeeslOiusCIsImxhYmVscyI6W10sInNoYTI1NiI6Ijc1ZmZkYWRjNjMxMDNkZDAzNTE1NTM5MGRjMGMwOTIxMGYwNTQ4OGU4NjYxODhmN2E5YzM0NGI1NTA4ODhkNzEiLCJwb2ludGVycyI6W119XX0:546b2a6a43c979f2f3bbfea91023da8c0882ec4be58c2d7ff0c62246a7f83a80",
};

test.skipIf(!archiveWrites)("plan tokens keep their bytes (close, compact, both manifest verbs)", () => {
  const child = fileURLToPath(new URL("../plan-token-pin.child.ts", import.meta.url));
  const evidence = "compact: --bodies keep-latest=1";
  const out = spawnSync(process.execPath, [child], { encoding: "utf8", env: { ...process.env, TZ: "UTC", ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: "2026-12-08", ISSUEMD_PINNED_COMPACT_TOKEN: PINNED[evidence] } });
  expect({ status: out.status, stderr: out.status === 0 ? "" : out.stderr }).toEqual({ status: 0, stderr: "" });
  const { [evidence]: current, ...rest } = JSON.parse(out.stdout);
  const { [evidence]: previous, ...pinnedRest } = PINNED;
  expect(previous).toMatch(/^v3:/);
  expect(current).toMatch(/^e1:/);
  expect(rest).toEqual(pinnedRest);
}, 60000);
