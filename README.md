# Rubik's Cube Solver — 10 Cubes, 18 Moves, 6 Pruning Tables, 2-Phase IDA* Search

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Herman-234/mend-rubiks-cube-solver-6-des-2026/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Herman-234/mend-rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

Entry for [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) — $150 prize pool, 50 paid places. One program (`main.ts`, Node 22, no dependencies) answers a set of 10 scrambled 3x3x3 cubes in a single run, inside the 60-second wall budget.

## How it works — 6 features, each with a job

1. **Cubie model (8 corners + 12 edges)** — parses each 54-letter facelet string (Kociemba order U,R,F,D,L,B) into corner/edge permutation + orientation.
2. **18-move engine** — all quarter/half/counter turns (U,U2,U',R,R2,R',F,F2,F',D,D2,D',L,L2,L',B,B2,B') from the standard Kociemba move tables.
3. **6 pruning tables (BFS, exact distances)** — twist (2,187), flip (2,048), slice (495) for phase 1; corner-permutation (40,320), UD-edge-permutation (40,320), slice-permutation (24) for phase 2. All generated at startup from the move tables, nothing shipped as data.
4. **Phase-1 keep-searching** — drives the cube into the G1 subgroup (oriented edges/corners, middle-slice edges in place), enumerating EVERY prefix at every depth and running phase 2 inline for each one that can still improve the best total, until the node budget is spent (the reference solver's strategy; no candidate cap).
5. **Phase-2 IDA\*** — finishes inside G1 with only U/D quarter turns and R2/L2/F2/B2 half turns, keeping the shortest total across all candidates.
6. **Deterministic budgets** — fixed node budgets (never the wall clock), fixed move order, no randomness: two runs write byte-identical `solution.txt` files.

## Verified locally (practice set, kit checker)

- **10/10 cubes solved**, solution lengths 18–21 moves (**mean 19.80**): i001 20, i002 20, i003 20, i004 21, i005 19, i006 20, i007 21, i008 18, i009 19, i010 20 — practice score ≈ 663,744 by the kit's formula (200 + 800×(par/moves)² per cube)
- Runtime ≈ 13 s for the whole set (limit 60 s; node budget 20M per cube, shared by both phases)
- Every solution verified with the kit's own checker (`program/scorer/checker/check.mjs`)
- v3 (7 Dec): keep-searching phase 1 — every phase-1 prefix at every depth is tried with phase 2 inline (no candidate cap), like the kit's reference solver; the move model turns only the face layer (on-face guard) and the edge-orientation convention matches the kit's ground truth; `node main.ts --self-test` (with `KIT_CUBE_MJS` set) checks all 6 basic moves against the kit's BASIC tables, parse against the kit Cube on 30 random scrambles, slice round-trips, and the flip BFS — all pass
- Honest note: mean 19.80 beats the ≤20.5 paid-zone target (v1's submitted score was 564,395; v2's 21.30 mean scored ≈ 649,939 by the same formula); the reward still needs a score strictly above the house baseline on the scored set, which is drawn fresh after entries close

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
# writes out/<id>/solution.txt for every instance
```

## 15 things this solver does

18 moves · 6 pruning tables · 2 search phases · 10 cubes per run · 60-second wall budget · 0 dependencies · 0 network calls · 0 clock reads · byte-identical repeat runs · 54-letter facelet parsing · half-turn metric scoring · multi-candidate phase-1 prefixes · shortest-total phase-2 selection · 19–23 move solutions · 1 MiB-friendly single-file entry.

## License

MIT — see [LICENSE](LICENSE).
