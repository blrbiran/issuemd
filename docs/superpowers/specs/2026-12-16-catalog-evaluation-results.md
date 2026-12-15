# Closed archive candidate evidence

## Decision

Advance bounded packed pages for **further production design**, not format activation. The prototype uses fanout 16 and a note-only dense ordinal encoding. The existing read-only catalog and write refusal stay intact. The flat list is a comparison control; its cumulative history grows quadratically. Packed pages need a production codec, arbitrary attachment mutations, exact relationship checks, and revalidation of export/control-size budgets before selection becomes durable.

## Compatibility gate

On a strict-clean disposable fixture with one archived body and note, the frozen previous-main `priority` changed a row and still passed current strict check. Old `reopen` reported success but generated a body without the archived original; old `close --note` reported success but duplicated `1.1`. Both left W278 on current `check`; `expunge` refused the unknown catalog kind without writing. Changing the index heading blocked `priority` but not old `adopt`. An unsupported status-declaration suffix blocked previous-main `adopt` and `reopen` but not all ordinary writes; the older frozen baseline accepted all four probes. Comments, heading changes, a CLI pin or a green strict check do not prove isolation.

The next stage needs an actual writer boundary, with old binaries tested as the read-only principal (including directory replacement and alternate/alias paths). It also needs exact source ledger + companion pairs from the three test sites, provided as isolated copies. Keep the migration command and ordinary catalog write path off until that boundary and full installed-closure/final-source-CAS/retry tests pass. A copied catalog ledger does not become legacy by changing its filename. No tester data was used in this benchmark.

## Reproduction

```bash
node scripts/closed-catalog-bench.mjs .dist-test --rounds 6
```

Darwin, Node 24.22.3; same original note frame bytes and exact digests, existing body envelope as an identical carrier for all control frames. For a long history, each new prefix retains earlier published controls. Reachable roots are decoded independently from the serialized control payloads, checked against the expected original identities, and challenged with missing and duplicate roots. For Patricia, also compare the independently built final batch root and node count. Fresh size keeps only the reachable controls with those same attachments. The real publisher runs on disposable exact-byte prefixes with index writes disabled; each output is compared byte-for-byte to its expected prefix and serialized suffix. Four input shapes, one warmup per arm then six fresh-process samples per arm with the order rotated. Substrate times include preparation and publication but exclude CLI planning, startup, independent leaf decoding and the final source commit.

### 512 and 1,024 notes in one owner

| Notes | Arm | Reachable controls | Unreachable controls retained | Fresh archive bytes | Incremental archive bytes |
|---:|---|---:|---:|---:|---:|
| 512 | Flat | 1 / 34,542 B | 511 / 8,886,290 B | 246,660 | 9,132,950 |
| 512 | Patricia | 1,023 / 434,647 B | 1,793 / 797,885 B | 646,765 | 1,444,650 |
| 512 | Packed16 | 35 / 44,970 B | 1,229 / 873,670 B | 257,088 | 1,130,758 |
| 1,024 | Flat | 1 / 68,846 B | 1,023 / 35,336,466 B | 493,544 | 35,830,010 |
| 1,024 | Patricia | 2,047 / 869,872 B | 4,097 / 1,823,165 B | 1,294,570 | 3,117,735 |
| 1,024 | Packed16 | 69 / 89,713 B | 2,731 / 1,899,791 B | 514,411 | 2,414,202 |

Packed16 uses about 90% fewer live control bytes and lowers total incremental archive size by 22–23% versus Patricia at 512 and 1,024. It leaves **more unreachable control bytes** than Patricia here; the results do not warrant ignoring historical write growth. At 1,024 the longest prototype control line was 1,082 B, versus 214 B for Patricia and 68,615 B for flat. The prototype exceeds the present 256 B catalog node budget and is not an existing export format. For 64 owners × 8 notes, flat and Packed16 each retained 64 live and 448 historical controls (260,300 B fresh / 487,758 B incremental); Patricia retained 960 live and 320 historical controls (619,265 B fresh / 762,490 B incremental).

### Next actual companion publication (median)

| Workload | Flat ms | Patricia ms | Packed16 ms | Patricia → Packed16 staged bytes | Patricia → Packed16 peak RSS |
|---|---:|---:|---:|---:|---:|
| 1 | 17.6 | 17.0 | 16.6 | 2,134 → 1,560 | 54.6 → 54.6 MiB |
| 512 | 77.7 | 71.4 | 53.4 | 1,446,359 → 1,132,225 | 73.2 → 68.9 MiB |
| 64 × 8 | 40.3 | 53.3 | 43.1 | 764,189 → 489,005 | 68.9 → 66.1 MiB |
| 512 + ~8 MiB unrelated | 112.5 | 106.8 | 89.5 | 9,843,400 → 9,529,266 | 81.2 → 77.9 MiB |

The 64 × 8 flat and Packed16 fixtures, including the next append, are byte-identical. Their 2.8 ms median difference is a timing-noise control. The assembled multi-owner prefix is parsed once and its original note identities compared to the workload set. Publication logically reads three times the old length plus one readback of the new length; for 512 this is 5,780,309 → 4,524,499 B, excluding preparation. For the 8 MiB workload it is 39,368,473 → 38,112,663 B. Full-prefix operations dominate logical byte counts; elapsed time is not attributed within these operations. These are source-derived logical bytes, not measured OS storage traffic. Next, add a budgeted production-like full verify benchmark and consider shared publisher optimization only if the real complete workflow remains I/O-bound. This report does not claim `show` or `check` speedups.
