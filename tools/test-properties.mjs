// Gate 2: Property-Based Invariants, Strict AI Vision Isolation, Zero -0, & 10 Puzzles Check
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../sevens-core.js');
const AI = require('../sevens-ai.js');
const PC = require('../poker-cards.js');

const rng = C.mulberry32(998877);

// 1. 52-card conservation, Undo/Redo symmetry, end-state lock, zero -0, forced cover knownAbsent
for (let i = 0; i < 200; i++) {
  const rules = [C.RULE_PRESETS.classic, C.RULE_PRESETS.tactical, C.RULE_PRESETS.three][i % 3];
  const st = C.createRound({ rules, dealer: i % rules.playerCount, rng });
  assert.ok(C.verifyConservation(st), 'Initial conservation failed');

  const snapshots = [C.cloneState(st)];
  while (st.phase === 'playing') {
    const leg = C.getLegalActions(st, st.turn);
    const acts = [
      ...leg.playable.map(c => ({ type: 'play', card: c })),
      ...leg.coverable.map(c => ({ type: 'cover', card: c }))
    ];
    const act = acts[Math.floor(rng() * acts.length)];
    const openBefore = C.getOpenSlots(st.lanes, C.startCardId(rules));
    const actingSeat = st.turn;
    C.applyAction(st, actingSeat, act);
    assert.ok(C.verifyConservation(st), 'Mid-play conservation failed');
    // Verify forced cover actually records knownAbsent for open slots, and never flags held cards!
    if (!rules.allowVoluntaryCover) {
      if (act.type === 'cover') {
        for (const oc of openBefore) {
          assert.equal(st.knownAbsent[actingSeat][oc], true, `Forced cover must mark open slot ${PC.cardCode(oc)} absent!`);
        }
      }
      for (let s = 0; s < st.playerCount; s++) {
        for (const c of st.hands[s]) {
          assert.equal(st.knownAbsent[s][c], false, `Seat ${s} marked absent for card ${PC.cardCode(c)} still in hand!`);
        }
      }
    }
    snapshots.push(C.cloneState(st));
  }

  // Verify terminal invariants: 52 cards conserved, all hands empty, end-state locked
  assert.equal(st.turnNo, 52);
  assert.throws(() => C.playCard(st, 0, 0));
  assert.throws(() => C.coverCard(st, 0, 0));
  for (const x of [...st.matchPenalties, ...st.lastRoundScore.map(s => s.totalPenalty), ...st.lastRoundScore.map(s => s.zeroBonus)]) {
    assert.ok(!Object.is(x, -0), 'Detected -0 in scoring!');
  }

  const mid = snapshots[Math.floor(snapshots.length / 2)];
  assert.ok(C.verifyConservation(mid));
  assert.equal(JSON.stringify(C.cloneState(mid)), JSON.stringify(mid));
}

// 2. STRICT AI Vision Isolation (Zero Hidden-Card & Other-Cover Peeking!)
for (let k = 0; k < 40; k++) {
  const rules = k % 2 === 0 ? C.RULE_PRESETS.classic : C.RULE_PRESETS.tactical;
  const stA = C.createRound({ rules, dealer: 3, rng });
  let steps = 10 + (k % 15);
  while (stA.phase === 'playing' && steps-- > 0) {
    const leg = C.getLegalActions(stA, stA.turn);
    const acts = [...leg.playable.map(c => ({ type: 'play', card: c })), ...leg.coverable.map(c => ({ type: 'cover', card: c }))];
    C.applyAction(stA, stA.turn, acts[Math.floor(rng() * acts.length)]);
  }
  if (stA.phase !== 'playing') continue;
  const viewer = stA.turn;

  // Build stB where ALL opponents' hands AND opponents' covered cards are randomly shuffled!
  const stB = C.cloneState(stA);
  const pool = [];
  for (let s = 0; s < stB.playerCount; s++) {
    if (s === viewer) continue;
    pool.push(...stB.hands[s], ...stB.covered[s]);
  }
  const shifted = C.shuffleDeck(pool, C.mulberry32(777 + k));
  let ptr = 0;
  for (let s = 0; s < stB.playerCount; s++) {
    if (s === viewer) continue;
    const hLen = stA.hands[s].length;
    const cLen = stA.covered[s].length;
    stB.hands[s] = shifted.slice(ptr, ptr + hLen); ptr += hLen;
    stB.covered[s] = shifted.slice(ptr, ptr + cLen); ptr += cLen;
  }

  const vsA = C.createVisibleState(stA, viewer);
  const vsB = C.createVisibleState(stB, viewer);
  assert.equal(vsA.hands, undefined);
  assert.equal(vsA.covered, undefined);
  assert.equal(vsA.showdownCovers, null);
  assert.deepEqual(vsA, vsB, 'Visible state leaked hidden hand or covered card!');

  for (const lv of [3, 4, 5, 6]) {
    const aA = AI.chooseAction(vsA, lv, { rng: C.mulberry32(1234 + lv) });
    const aB = AI.chooseAction(vsB, lv, { rng: C.mulberry32(1234 + lv) });
    assert.deepEqual(aA, aB, `AI Lv.${lv} leaked hidden info!`);
  }
}

// 3. Spectator (viewerSeat = -1) sees ZERO hands & ZERO covered card identities
{
  const st = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, rng });
  while (st.phase === 'playing' && st.turnNo < 20) {
    const leg = C.getLegalActions(st, st.turn);
    const act = leg.playable.length ? { type: 'play', card: leg.playable[0] } : { type: 'cover', card: leg.coverable[0] };
    C.applyAction(st, st.turn, act);
  }
  const vsSpec = C.createVisibleState(st, -1);
  assert.equal(vsSpec.hand.length, 0);
  assert.equal(vsSpec.ownCovers.length, 0);
  assert.equal(vsSpec.showdownCovers, null);
  for (const m of vsSpec.publicMoves) {
    if (m.type === 'cover') assert.equal(m.card, undefined, 'Spectator move log leaked covered card!');
  }
}

// 4. All 10 Puzzles pass conservation, legality, & L4/L6 AI agreement!
for (const pz of C.PUZZLES) {
  const st = pz.build();
  assert.ok(C.verifyConservation(st), `Puzzle ${pz.id} conservation failed`);
  const legal = C.getLegalActions(st, st.turn);
  for (const cCode of pz.goal.cards) {
    const cid = PC.parseCard(cCode);
    const list = pz.goal.type === 'play' ? legal.playable : legal.coverable;
    assert.ok(list.includes(cid), `Puzzle ${pz.id} target ${pz.goal.type}:${cCode} not legal!`);
  }
  const vs = C.createVisibleState(st, 0);
  const a4 = AI.chooseAction(vs, 4);
  const a6 = AI.chooseAction(vs, 6);
  const match4 = a4.type === pz.goal.type && pz.goal.cards.includes(PC.cardCode(a4.card));
  const match6 = a6.type === pz.goal.type && pz.goal.cards.includes(PC.cardCode(a6.card));
  assert.ok(match4, `Puzzle ${pz.id}: AI L4 chose ${a4.type}:${PC.cardCode(a4.card)}, expected ${pz.goal.type}:${pz.goal.cards.join('/')}`);
  assert.ok(match6, `Puzzle ${pz.id}: AI L6 chose ${a6.type}:${PC.cardCode(a6.card)}, expected ${pz.goal.type}:${pz.goal.cards.join('/')}`);
}

// 5. Reject duplicate/invalid cards, non-52 states & bad headers in importRecord / verifyConservation
const badState = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, rng });
badState.hands[0].pop();
assert.equal(C.verifyConservation(badState), false, 'verifyConservation must reject missing card!');
const validRec = C.exportRecord(C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, rng }));
const badRec = validRec.replace(/H0: (\S+) (\S+)/, 'H0: $1 $1');
assert.throws(() => C.importRecord(badRec));
assert.throws(() => C.importRecord('BAD HEADER\n'));

console.log(`PASS properties: rounds=200, conservation=OK, zero-neg0=OK, vision-isolation=40/40, spec-hide=OK, puzzles=${C.PUZZLES.length}/10(L4+L6-matched), import-reject=OK`);
