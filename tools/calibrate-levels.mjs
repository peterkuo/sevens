// Gate 3: Same-Table Duplicate Rotating-Seat (2 Hi vs 2 Lo) L1-L6 Monotonic Calibration & P95 Latency Gate
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../sevens-core.js');
const AI = require('../sevens-ai.js');

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

// Same-table 2v2 seat rotation guarantees BOTH levels play under the EXACT same table dynamics & chaos!
function playSameTable(hands, dealer, rules, hiSeats, hiLv, loLv, timingsByLv, seedBase) {
  const st = C.createRound({ rules, dealer, hands: hands.map(h => h.slice()) });
  while (st.phase === 'playing') {
    const s = st.turn;
    const lv = hiSeats.has(s) ? hiLv : loLv;
    const vs = C.createVisibleState(st, s);
    const t0 = performance.now();
    const act = AI.chooseAction(vs, lv, { rng: C.mulberry32(seedBase + st.turnNo * 97 + s * 31 + lv * 7) });
    timingsByLv[lv].push(performance.now() - t0);
    assert.ok(C.isActionLegal(st, s, act), `Illegal action from Lv.${lv}`);
    C.applyAction(st, s, act);
  }
  let hiPen = 0, loPen = 0, hiWin = 0, loWin = 0;
  for (let s = 0; s < 4; s++) {
    const pen = st.lastRoundScore[s].totalPenalty;
    const w = st.winners.includes(s) ? (1 / st.winners.length) : 0;
    if (hiSeats.has(s)) { hiPen += pen; hiWin += w; }
    else { loPen += pen; loWin += w; }
  }
  return { hiPen, loPen, hiWin, loWin };
}

const PAIRS = [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5]];
const DEALS = 150; // 150 deals * 2 seat-swaps = 300 duplicate rounds per pair (600 seat-games/level/pair, 1500 total rounds!)
const rules = C.RULE_PRESETS.classic;
const timingsByLv = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
const summary = [];

for (const [hi, lo] of PAIRS) {
  let hiPenSum = 0, loPenSum = 0, hiWinSum = 0, loWinSum = 0;
  const dealRng = C.mulberry32(51000 + hi * 1000 + lo * 100);
  for (let d = 0; d < DEALS; d++) {
    const base = C.createRound({ rules, dealer: d % 4, rng: dealRng });
    const hands = base.initialHands;
    const rA = playSameTable(hands, d % 4, rules, new Set([0, 2]), hi, lo, timingsByLv, 9000 + d * 17);
    const rB = playSameTable(hands, d % 4, rules, new Set([1, 3]), hi, lo, timingsByLv, 9000 + d * 17);
    hiPenSum += rA.hiPen + rB.hiPen;
    loPenSum += rA.loPen + rB.loPen;
    hiWinSum += rA.hiWin + rB.hiWin;
    loWinSum += rA.loWin + rB.loWin;
  }
  const seatGames = DEALS * 4;
  const hiAvgPen = hiPenSum / seatGames;
  const loAvgPen = loPenSum / seatGames;
  const hiWinPct = (hiWinSum / (DEALS * 2)) * 100;
  const loWinPct = (loWinSum / (DEALS * 2)) * 100;
  summary.push({
    hi, lo,
    hiAvgPen: Number(hiAvgPen.toFixed(2)),
    loAvgPen: Number(loAvgPen.toFixed(2)),
    hiWinPct: Number(hiWinPct.toFixed(1)),
    loWinPct: Number(loWinPct.toFixed(1))
  });
  assert.ok(hiAvgPen < loAvgPen, `Penalty failed monotonicity: Lv.${hi}=${hiAvgPen.toFixed(2)} >= Lv.${lo}=${loAvgPen.toFixed(2)}`);
  assert.ok(hiWinPct > loWinPct, `WinRate failed monotonicity: Lv.${hi}=${hiWinPct.toFixed(1)}% <= Lv.${lo}=${loWinPct.toFixed(1)}%`);
}

const p95 = {};
for (let lv = 1; lv <= 6; lv++) {
  p95[lv] = Number(percentile(timingsByLv[lv], 95).toFixed(2));
  const limit = lv === 6 ? 1000 : 400;
  assert.ok(p95[lv] <= limit, `Latency P95 exceeded for Lv.${lv}: ${p95[lv]}ms > ${limit}ms`);
}

console.log(`PASS calibrate-levels (Same-table Duplicate 2v2 swapped, ${PAIRS.length * DEALS * 2} rounds, 0% illegal):`);
for (const s of summary) {
  console.log(`  Lv.${s.hi} vs Lv.${s.lo}: pen=${s.hiAvgPen} vs ${s.loAvgPen} (Δ=-${(s.loAvgPen - s.hiAvgPen).toFixed(2)}), win=${s.hiWinPct}% vs ${s.loWinPct}%`);
}
console.log(`  P95 ms: L1=${p95[1]} L2=${p95[2]} L3=${p95[3]} L4=${p95[4]} L5=${p95[5]} L6=${p95[6]}`);
