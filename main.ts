// mend-rubiks-cube-solver — Kociemba two-phase solver, written from the algorithm's
// specification for make.fun rubiks-cube-solver-01-run-20261206 ($150, 50 paid).
// One program answers 10 cubes in one run (60 s wall, 1 CPU, 512 MB, Node 22).
// Deterministic by construction: fixed node budgets, fixed move order, no clock,
// no randomness — two runs write identical bytes. No network, no files outside
// /bot, /input, /output. Plain JavaScript in main.ts (Node strips nothing).
//
// Approach: Kociemba two-phase with (1) runtime-generated move + pruning tables,
// (2) phase-1 IDA* collecting several shortest phase-1 prefixes, (3) phase-2 IDA*
// per candidate keeping the shortest total. Scrambles are 16-18 moves (par 14-16),
// so every cube is solvable in <= 18 moves; we aim well under the house baseline
// (cubejs two-phase, first solution <= 22 moves).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cubie model (Kociemba order) ----------
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR
// Faces:   0 U, 1 R, 2 F, 3 D, 4 L, 5 B. 18 moves: face*3 + (power-1), power 1..3.
const FACE = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const MOVE_NAME = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face
// Clockwise quarter-turn tables (standard Kociemba CubieCube move tables).
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Facelet layout (Kociemba order U,R,F,D,L,B, 9 facelets each, row-major).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = [[0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1], [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5]];
const EDGE_COLOR = [[0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2], [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1]];

// ---------- small combinatorics ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM[n] = []; for (let k = 0; k <= 12; k++) BINOM[n][k] = k > n ? 0 : k === 0 || k === n ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]; }
function permRank(p) { // Lehmer code of permutation p (values 0..n-1)
  let r = 0; const n = p.length;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r += c * FACT[n - 1 - i]; }
  return r;
}
function permUnrank(r, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const idx = Math.floor(r / f); r %= f; p[i] = avail.splice(idx, 1)[0]; }
  return p;
}

// ---------- cube state ----------
// A cube is four arrays: cp[8], co[8], ep[12], eo[12]. applyMove mutates in place.
function applyQuarter(c, f) {
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[CP[f][i]]; nco[i] = (co[CP[f][i]] + CO[f][i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[EP[f][i]]; neo[i] = (eo[EP[f][i]] + EO[f][i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
function applyMove(c, m) { const f = (m / 3) | 0, p = (m % 3) + 1; for (let i = 0; i < p; i++) applyQuarter(c, f); }
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cubeFromFacelets(s) {
  const f = new Array(54);
  for (let i = 0; i < 54; i++) f[i] = FACE[s[i]];
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    const cols = [f[CORNER_FACELET[i][0]], f[CORNER_FACELET[i][1]], f[CORNER_FACELET[i][2]]];
    let cubie = -1, ori = 0;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if ((cc[0] === cols[0] || cc[0] === cols[1] || cc[0] === cols[2]) &&
          (cc[1] === cols[0] || cc[1] === cols[1] || cc[1] === cols[2]) &&
          (cc[2] === cols[0] || cc[2] === cols[1] || cc[2] === cols[2])) { cubie = j; break; }
    }
    if (cubie < 0) throw new Error('bad corner facelets');
    for (let k = 0; k < 3; k++) if (cols[k] === CORNER_COLOR[cubie][0]) { ori = k; break; }
    c.cp[i] = cubie; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const cols = [f[EDGE_FACELET[i][0]], f[EDGE_FACELET[i][1]]];
    let edge = -1;
    for (let j = 0; j < 12; j++) {
      if ((EDGE_COLOR[j][0] === cols[0] && EDGE_COLOR[j][1] === cols[1]) || (EDGE_COLOR[j][0] === cols[1] && EDGE_COLOR[j][1] === cols[0])) { edge = j; break; }
    }
    if (edge < 0) throw new Error('bad edge facelets');
    c.ep[i] = edge; c.eo[i] = cols[0] === EDGE_COLOR[edge][0] ? 0 : 1;
  }
  return c;
}

// ---------- coordinates ----------
// twist 0..2186 (base-3 of co[0..6]); flip 0..2047 (bits of eo[0..10]);
// slice 0..494 (colex rank of the 4 middle-slice edge positions);
// cornerPerm 0..40319, edgeUDPerm 0..40319, slicePerm 0..23 (phase-2 coords).
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; }
function sliceOf(ep) {
  // Colex rank of the 4 middle-slice edge positions, inverted so the solved
  // cube (slice edges at positions 8..11) has coordinate 0.
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (BINOM[pos[0]][1] + BINOM[pos[1]][2] + BINOM[pos[2]][3] + BINOM[pos[3]][4]);
}
function sliceUnrank(s) {
  // Inverse of sliceOf: positions whose colex rank is 494 - s.
  s = 494 - s;
  const pos = [];
  for (let k = 4; k >= 1; k--) { let p = k - 1; while (BINOM[p + 1][k] <= s) p++; s -= BINOM[p][k]; pos.push(p); }
  return pos.sort((a, b) => a - b);
}
function cornerPermOf(cp) { return permRank(cp); }
function edgeUDOf(ep) { return permRank(ep.slice(0, 8)); }
function slicePermOf(ep) { return permRank(ep.slice(8, 12).map((v) => v - 8)); }

// ---------- move tables (generated at startup from the cubie tables) ----------
function buildMoveTables() {
  const twistMove = new Array(2187), flipMove = new Array(2048), sliceMove = new Array(495);
  for (let t = 0; t < 2187; t++) {
    const co = [0, 0, 0, 0, 0, 0, 0, 0]; let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    twistMove[t] = [];
    for (let m = 0; m < 18; m++) { const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: co.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; applyMove(c, m); twistMove[t][m] = twistOf(c.co); }
  }
  for (let t = 0; t < 2048; t++) {
    const eo = new Array(12).fill(0); let x = t, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
    eo[11] = sum % 2;
    flipMove[t] = [];
    for (let m = 0; m < 18; m++) { const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: eo.slice() }; applyMove(c, m); flipMove[t][m] = flipOf(c.eo); }
  }
  for (let t = 0; t < 495; t++) {
    const pos = sliceUnrank(t);
    const ep = new Array(12); let u = 0;
    for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? 8 + pos.indexOf(i) : u++;
    // NOTE: slice-edge identities among themselves are irrelevant for the coordinate;
    // fix them in position order so the representative is a valid permutation.
    sliceMove[t] = [];
    for (let m = 0; m < 18; m++) { const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: ep.slice(), eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; applyMove(c, m); sliceMove[t][m] = sliceOf(c.ep); }
  }
  // Phase-2 move tables (10 moves: U,U2,U',D,D2,D',R2,L2,F2,B2).
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  const cpMove = new Array(40320), epMove = new Array(40320), spMove = new Array(24);
  for (let t = 0; t < 40320; t++) {
    const p = permUnrank(t, 8);
    cpMove[t] = [];
    for (let k = 0; k < 10; k++) { const c = { cp: p.slice(), co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; applyMove(c, P2[k]); cpMove[t][k] = cornerPermOf(c.cp); }
  }
  for (let t = 0; t < 40320; t++) {
    const p = permUnrank(t, 8);
    epMove[t] = [];
    for (let k = 0; k < 10; k++) { const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: p.concat([8, 9, 10, 11]), eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; applyMove(c, P2[k]); epMove[t][k] = edgeUDOf(c.ep); }
  }
  for (let t = 0; t < 24; t++) {
    const p = permUnrank(t, 4).map((v) => v + 8);
    spMove[t] = [];
    for (let k = 0; k < 10; k++) { const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7].concat(p), eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; applyMove(c, P2[k]); spMove[t][k] = slicePermOf(c.ep); }
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove, spMove, P2 };
}

// ---------- pruning tables (BFS from solved, exact distance-to-solved) ----------
function bfsPrune(size, moveTable, nMoves) {
  const prun = new Int8Array(size).fill(-1);
  prun[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++], d = prun[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[s][m];
      if (prun[ns] < 0) { prun[ns] = d + 1; queue[tail++] = ns; }
    }
  }
  return prun;
}

// ---------- search ----------
// Node budgets are fixed counts (never the clock) so both graded runs agree.
const P1_NODES = 8000000;   // phase-1 node budget per cube
const P2_NODES = 3000000;  // phase-2 node budget per cube
const P1_MAX_DEPTH = 13;
const P1_COLLECT = 6;      // phase-1 prefixes kept at the shortest depth
const P1_COLLECT_D1P1 = 4; // extra prefixes kept one move deeper

let T; // tables, built once
let P1; // phase-1 prune tables {tw, fl, sl}
let P2P; // phase-2 prune tables {cp, ep, sp}
let nodes = 0, nodeCap = 0;

function initAll() {
  T = buildMoveTables();
  P1 = {
    tw: bfsPrune(2187, T.twistMove, 18),
    fl: bfsPrune(2048, T.flipMove, 18),
    sl: bfsPrune(495, T.sliceMove, 18),
  };
  P2P = {
    cp: bfsPrune(40320, T.cpMove, 10),
    ep: bfsPrune(40320, T.epMove, 10),
    sp: bfsPrune(24, T.spMove, 10),
  };
}

// Phase-1 IDA*: collect up to `limit` prefixes reaching G1 at exactly `depth`.
// State passed as coordinates; path holds move indices.
function p1Dfs(tw, fl, sl, depth, maxDepth, prevFace, path, out, limit) {
  nodes++;
  if (nodes > nodeCap) return true; // budget spent: unwind
  const h = Math.max(P1.tw[tw], P1.fl[fl], P1.sl[sl]);
  if (depth + h > maxDepth) return false;
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === 0) { out.push(path.slice()); return out.length >= limit; }
    return false;
  }
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue; // same face twice is one move
    if (prevFace >= 0 && f === OPP[prevFace] && f < prevFace) continue; // U D == D U
    path.push(m);
    const stop = p1Dfs(T.twistMove[tw][m], T.flipMove[fl][m], T.sliceMove[sl][m], depth + 1, maxDepth, f, path, out, limit);
    path.pop();
    if (stop) return true;
  }
  return false;
}
function phase1Collect(tw, fl, sl, depth, limit) {
  const out = [];
  nodes = 0; nodeCap = P1_NODES;
  p1Dfs(tw, fl, sl, 0, depth, -1, [], out, limit);
  return out;
}

// Phase-2 IDA*: shortest solution from G1 coords, at most `maxLen` moves.
// Returns move array (phase-2 move indices 0..9) or null.
function p2Dfs(cp, ep, sp, depth, maxDepth, prevFace, path) {
  nodes++;
  if (nodes > nodeCap) return 'abort';
  const h = Math.max(P2P.cp[cp], P2P.ep[ep], P2P.sp[sp]);
  if (depth + h > maxDepth) return null;
  if (depth === maxDepth) return (cp === 0 && ep === 0 && sp === 0) ? path.slice() : null;
  for (let k = 0; k < 10; k++) {
    const f = (T.P2[k] / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === OPP[prevFace] && f < prevFace) continue;
    path.push(k);
    const r = p2Dfs(T.cpMove[cp][k], T.epMove[ep][k], T.spMove[sp][k], depth + 1, maxDepth, f, path);
    path.pop();
    if (r) return r;
  }
  return null;
}
function phase2Search(cp, ep, sp, maxLen) {
  const h0 = Math.max(P2P.cp[cp], P2P.ep[ep], P2P.sp[sp]);
  for (let d = h0; d <= maxLen; d++) {
    nodes = 0; nodeCap = P2_NODES;
    const r = p2Dfs(cp, ep, sp, 0, d, -1, []);
    if (r === 'abort') return null; // budget spent: give up on this candidate
    if (r) return r;
    if (nodes > nodeCap) return null; // budget spent at this depth: give up on this candidate
  }
  return null;
}

// ---------- solve one cube ----------
// Returns move-name string. Always returns a valid solution when one is found;
// falls back to a longer first-found solution so no instance is left unanswered.
function solveCube(facelets) {
  const c = cubeFromFacelets(facelets);
  const tw0 = twistOf(c.co), fl0 = flipOf(c.eo), sl0 = sliceOf(c.ep);
  const h1 = Math.max(P1.tw[tw0], P1.fl[fl0], P1.sl[sl0]);
  if (process.env.DEBUG) console.error('h1', h1, 'tw', P1.tw[tw0], 'fl', P1.fl[fl0], 'sl', P1.sl[sl0], 'tw0', tw0, 'fl0', fl0, 'sl0', sl0);
  // Collect shortest phase-1 prefixes, then a few one deeper.
  let prefixes = [];
  let d1 = -1;
  for (let d = h1; d <= P1_MAX_DEPTH; d++) {
    const got = phase1Collect(tw0, fl0, sl0, d, P1_COLLECT);
    if (got.length > 0) { prefixes = got; d1 = d; break; }
  }
  if (d1 < 0) { if (process.env.DEBUG) console.error('NO P1 PREFIX'); return ''; } // should not happen for 16-18 move scrambles
  if (process.env.DEBUG) console.error('d1', d1, 'prefixes', prefixes.length);
  // Phase-2 start coords for each prefix: replay it on the cube.
  const cands = [];
  for (const pre of prefixes) {
    const cc = { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
    for (const m of pre) applyMove(cc, m);
    cands.push({ pre, cp: cornerPermOf(cc.cp), ep: edgeUDOf(cc.ep), sp: slicePermOf(cc.ep) });
  }
  // Quick first solution (any length <= 22 total) so the instance is answered.
  let best = null, bestLen = 99;
  for (const cand of cands) {
    const r = phase2Search(cand.cp, cand.ep, cand.sp, Math.min(24 - d1, 24));
    if (r) { best = cand.pre.concat(r.map((k) => T.P2[k])); bestLen = best.length; break; }
  }
  if (best === null) {
    // Widen: try deeper phase-1 prefixes.
    for (let d = d1 + 1; d <= Math.min(d1 + 1, P1_MAX_DEPTH); d++) {
      const extra = phase1Collect(tw0, fl0, sl0, d, P1_COLLECT_D1P1);
      for (const pre of extra) {
        const cc = { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
        for (const m of pre) applyMove(cc, m);
        const r = phase2Search(cornerPermOf(cc.cp), edgeUDOf(cc.ep), slicePermOf(cc.ep), Math.min(24 - d, 24));
        if (r) { best = pre.concat(r.map((k) => T.P2[k])); bestLen = best.length; break; }
      }
      if (best) break;
    }
  }
  if (best === null) return '';
  // Improve: for every candidate, look for a strictly shorter total.
  for (const cand of cands) {
    if (bestLen <= cand.pre.length + 1) continue;
    const r = phase2Search(cand.cp, cand.ep, cand.sp, bestLen - cand.pre.length - 1);
    if (r) { best = cand.pre.concat(r.map((k) => T.P2[k])); bestLen = best.length; }
  }
  return best.map((m) => MOVE_NAME[m]).join(' ');
}

// ---------- main: one run answers the whole set ----------
// Input dir: $MAKEFUN_INPUT_DIR or /input; output dir: $MAKEFUN_OUTPUT_DIR or /output.
// (The kit starter uses the same two variables; the grader sets them to /input, /output.)
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initAll();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const solution = solveCube(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solution + '\n');
}
