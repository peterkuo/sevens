// Gate 1: Independent Reference Model Differential Test (2,000+ rounds across ALL variants & 3P/4P)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../sevens-core.js');
const PC = require('../poker-cards.js');

// ---- Independent Reference Model (shares ZERO logic with sevens-core.js) ----
function refStartCard(startSuit) {
  return ({ C: 0, H: 2, S: 3 }[startSuit]) * 13 + 6;
}
function refPts(cardId, aceVal) {
  const f = cardId % 13;
  return f === 0 ? aceVal : f + 1;
}
function refLegal(hand, laneState, cfg, firstMove) {
  const sc = refStartCard(cfg.startSuit);
  if (firstMove) {
    return hand.includes(sc)
      ? { play: [sc], cover: [] }
      : { play: [], cover: hand.slice() };
  }
  const rawPlay = [];
  for (const c of hand) {
    const s = Math.floor(c / 13);
    const f = c % 13;
    const [lo, hi] = laneState[s];
    if (lo === null) {
      if (f === 6) rawPlay.push(c);
    } else if (f === lo - 1 || f === hi + 1) {
      rawPlay.push(c);
    }
  }
  const sevens = cfg.playSevenFirst ? rawPlay.filter(c => c % 13 === 6) : [];
  const play = sevens.length > 0 ? sevens : rawPlay;
  const cover = (play.length === 0 || (cfg.allowVoluntaryCover && sevens.length === 0)) ? hand.slice() : [];
  return { play, cover };
}

const rng = C.mulberry32(20261225);
const variantConfigs = [
  C.RULE_PRESETS.classic,
  C.RULE_PRESETS.tactical,
  C.RULE_PRESETS.three,
  { playerCount: 4, startSuit: 'H', allowVoluntaryCover: false, aceValue: 14, zeroCoverBonus: true, playSevenFirst: false },
  { playerCount: 4, startSuit: 'C', allowVoluntaryCover: true, aceValue: 14, zeroCoverBonus: false, playSevenFirst: true }
];

let totalRounds = 0;
let totalCovers = 0;
let zeroBonusCount = 0;

for (let v = 0; v < variantConfigs.length; v++) {
  const rules = C.normalizeRules(variantConfigs[v]);
  const code = C.encodeRules(rules);
  assert.deepEqual(C.decodeRules(code), rules, 'Rules codec mismatch: ' + code);

  for (let r = 0; r < 400; r++) {
    const n = rules.playerCount;
    const startPen = Array.from({ length: n }, () => Math.floor(rng() * 40));
    const startRounds = Math.floor(rng() * 5);
    const st = C.createRound({ rules, dealer: r % n, matchPenalties: startPen, roundsPlayed: startRounds, rng });
    assert.equal(st.starter, st.hands.findIndex(h => h.includes(refStartCard(rules.startSuit))));
    assert.equal(st.hands.reduce((a, h) => a + h.length, 0), 52);

    const refLanes = [[null, null], [null, null], [null, null], [null, null]];
    const refCovers = Array.from({ length: n }, () => []);
    let first = true;

    while (st.phase === 'playing') {
      const s = st.turn;
      const legA = C.getLegalActions(st, s);
      const legR = refLegal(st.hands[s], refLanes, rules, first);
      assert.deepEqual(legA.playable.slice().sort((a, b) => a - b), legR.play.slice().sort((a, b) => a - b), `Playable mismatch v=${v} r=${r}`);
      assert.deepEqual(legA.coverable.slice().sort((a, b) => a - b), legR.cover.slice().sort((a, b) => a - b), `Coverable mismatch v=${v} r=${r}`);

      const choices = [];
      for (const c of legR.play) choices.push({ type: 'play', card: c });
      for (const c of legR.cover) choices.push({ type: 'cover', card: c });
      const act = choices[Math.floor(rng() * choices.length)];

      C.applyAction(st, s, act);
      first = false;
      if (act.type === 'play') {
        const suit = Math.floor(act.card / 13);
        const face = act.card % 13;
        if (refLanes[suit][0] === null) refLanes[suit] = [6, 6];
        else if (face < 6) refLanes[suit][0] = face;
        else refLanes[suit][1] = face;
      } else {
        refCovers[s].push(act.card);
        totalCovers++;
      }
    }

    assert.equal(st.phase, 'round_end');
    assert.equal(st.turnNo, 52);
    assert.equal(C.verifyConservation(st), true);

    // Check independent scoring & zero-cover bonus
    let minRef = Infinity;
    const refTotals = [];
    for (let s = 0; s < n; s++) {
      const raw = refCovers[s].reduce((sum, c) => sum + refPts(c, rules.aceValue), 0);
      const bon = (rules.zeroCoverBonus && refCovers[s].length === 0) ? -10 : 0;
      if (bon < 0) zeroBonusCount++;
      const tot = (raw + bon === 0) ? 0 : (raw + bon);
      refTotals.push(tot);
      if (tot < minRef) minRef = tot;
      assert.equal(st.lastRoundScore[s].rawPenalty, raw);
      assert.equal(st.lastRoundScore[s].zeroBonus, bon);
      assert.equal(st.lastRoundScore[s].totalPenalty, tot);
      assert.equal(st.matchPenalties[s], startPen[s] + tot);
    }
    const refWinners = refTotals.map((t, s) => (t === minRef ? s : -1)).filter(x => x !== -1);
    assert.deepEqual(st.winners, refWinners);
    assert.equal(st.roundsPlayed, startRounds + 1);

    // SEVENS-RECORD v1 full round-trip on every 10th round (must preserve START_PEN & ROUNDS!)
    if (r % 10 === 0) {
      const rec = C.exportRecord(st);
      const back = C.importRecord(rec);
      assert.equal(back.phase, st.phase);
      assert.deepEqual(back.matchPenalties, st.matchPenalties);
      assert.equal(back.roundsPlayed, st.roundsPlayed);
      assert.deepEqual(back.winners, st.winners);
      assert.deepEqual(back.covered, st.covered);
    }
    totalRounds++;
  }
}

// Direct first-move opening card check
assert.equal(C.isCardPlayableOnLanes(C.emptyLanes(), 45, 45, true), true);
assert.equal(C.isCardPlayableOnLanes(C.emptyLanes(), 32, 45, true), false);

console.log(`PASS differential: rounds=${totalRounds}, variants=${variantConfigs.length}, covers=${totalCovers}, zeroBonus=${zeroBonusCount}, record-rt=OK`);
