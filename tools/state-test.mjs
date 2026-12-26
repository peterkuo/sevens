/**
 * 7-Point Stability Stress Test for Sevens Classic (排七)
 * Uses shared-invariants.mjs (runStressTest) over 1,000 fixed-seed rounds covering:
 *  - All 5 rule variants (3P/4P, S/H/C opening 7, voluntary cover, A=1/14, zero-cover bonus, 7-first)
 *  - 10% duplicate reqId idempotency (including post-terminal reqId replay)
 *  - 10% stale seq packet discard
 *  - 5% disconnect/reconnect controllerEpoch switch & stale-epoch rejection
 *  - Every 5 steps: pure JSON serialize <-> deserialize round-trip & strict sanitizeStateForPlayer isolation
 *  - 52-card conservation, integer scoring, zero -0, showdown cover integrity, non-mutating deriveUIState
 *  - Standalone P2P spectator sanitization (without global MentalPoker) & falsy viewerSeat guard
 *  - Memory stability sampled every 100 games
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const C = require('../sevens-core.js');
const AI = require('../sevens-ai.js');
const P2P = require('../p2p-net.js');

const VARIANT_CONFIGS = [
  C.RULE_PRESETS.classic,
  C.RULE_PRESETS.tactical,
  C.RULE_PRESETS.three,
  { playerCount: 4, startSuit: 'H', allowVoluntaryCover: false, aceValue: 14, zeroCoverBonus: true, playSevenFirst: false },
  { playerCount: 4, startSuit: 'C', allowVoluntaryCover: true, aceValue: 14, zeroCoverBonus: true, playSevenFirst: true }
];

const SECRET_KEYS = [
  'holeCards', 'hand', 'hands', 'covered', 'initialHands',
  'seed', 'deck', 'wall', 'stock', 'uraInd', 'rinshan',
  'swapSelected', 'processedReqIds', 'proof', 'undoStack', 'redoStack'
];

// ---- Targeted Regression Guards for KNOWN_BUGS #15, #17, #19, #20 ----
function runTargetedGuards() {
  // #17 Non-finite / falsy matchPenalties & float START_PEN
  const badInit = C.createRound({
    rules: C.RULE_PRESETS.classic,
    dealer: 0,
    matchPenalties: [NaN, Infinity, -Infinity, '10'],
    rng: C.mulberry32(7)
  });
  for (const p of badInit.matchPenalties) {
    assert.equal(Number.isFinite(p) && Number.isInteger(p) && p === 0, true, 'Non-finite matchPenalties must sanitize to 0');
  }
  const sampleRec = C.exportRecord(badInit);
  const floatRec = sampleRec.replace(/START_PEN: [^\n]+/, 'START_PEN: 1.5 0 0 0');
  assert.throws(() => C.importRecord(floatRec), 'importRecord must reject fractional START_PEN');

  // #20 Seat 0 must NOT be treated as falsy; null/""/false/0.5 must NOT see seat 0's hand
  const vs0 = C.createVisibleState(badInit, 0);
  assert.equal(vs0.viewerSeat, 0);
  assert.equal(vs0.hand.length, 13);
  for (const fakeSeat of [null, '', false, true, 0.5, -1, 4, NaN]) {
    const vsFake = C.createVisibleState(badInit, fakeSeat);
    assert.equal(vsFake.hand.length, 0, `Invalid viewerSeat ${String(fakeSeat)} leaked hand!`);
    assert.equal(vsFake.ownCovers.length, 0, `Invalid viewerSeat ${String(fakeSeat)} leaked ownCovers!`);
  }

  // #19 Standalone P2P filterSpectatorMessage without global MentalPoker
  const prevMP = globalThis.MentalPoker;
  try {
    delete globalThis.MentalPoker;
    assert.equal(P2P.filterSpectatorMessage({ type: 'mp_hand_private', hand: [1, 2] }), null);
    assert.equal(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
    assert.equal(P2P.filterSpectatorMessage({ type: 'mp_key_handover', keys: {} }), null);
    assert.equal(P2P.filterSpectatorMessage({ type: 'private_hand', hand: [0] }), null);
    assert.equal(P2P.filterSpectatorMessage({ type: 'cover_private', card: 51 }), null);
    const covOnly = P2P.filterSpectatorMessage({ type: 'game_cover', seat: 1, card: 42, slot: 7, count: 3 });
    assert.equal(covOnly.card, undefined);
    assert.equal(covOnly.slot, undefined);
    assert.equal(covOnly.count, 3);
    const syncSafe = P2P.filterSpectatorMessage({
      type: 'state_sync',
      hands: [[1]],
      covered: [[2]],
      initialHands: [[3]],
      proof: { secret: 1 },
      seed: 99,
      deck: [1, 2],
      undoStack: [{}],
      redoStack: [{}],
      handCounts: [13, 13, 13, 13]
    });
    for (const k of ['hands', 'covered', 'initialHands', 'proof', 'seed', 'deck', 'undoStack', 'redoStack']) {
      assert.equal(syncSafe[k], undefined, `state_sync leaked ${k}`);
    }
    assert.deepEqual(syncSafe.handCounts, [13, 13, 13, 13]);
  } finally {
    if (prevMP !== undefined) globalThis.MentalPoker = prevMP;
  }

  // #15 Post-terminal idempotent reqId, stale seq, and stale controllerEpoch must NOT throw
  const fin = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3, rng: C.mulberry32(99) });
  let lastReq = '';
  let lastAct = null;
  while (fin.phase === 'playing') {
    const leg = C.getLegalActions(fin, fin.turn);
    const act = leg.playable.length ? { type: 'play', card: leg.playable[0] } : { type: 'cover', card: leg.coverable[0] };
    lastReq = 'fin_' + fin.turnNo;
    lastAct = { ...act, reqId: lastReq };
    C.applyAction(fin, fin.turn, lastAct);
  }
  assert.equal(fin.phase, 'round_end');
  const finSnap = JSON.stringify(fin);
  assert.equal(JSON.stringify(C.applyAction(fin, 0, lastAct)), finSnap);
  assert.equal(JSON.stringify(C.applyAction(fin, 0, { type: 'play', card: 0, seq: fin.seq - 1 })), finSnap);
  assert.equal(JSON.stringify(C.applyAction(fin, 0, { type: 'play', card: 0, controllerEpoch: fin.controllerEpoch + 9 })), finSnap);
  assert.throws(() => C.applyAction(fin, 0, { type: 'play', card: 0 }), 'Un-tagged action after round_end must still throw');
}

runTargetedGuards();

// ---- 1,000-Game Stress Test Adapter ----
const adapter = {
  createGame(seed) {
    const rules = VARIANT_CONFIGS[seed % VARIANT_CONFIGS.length];
    return C.createRound({
      rules,
      dealer: seed % rules.playerCount,
      rng: C.mulberry32(seed)
    });
  },

  getTotalResources(state) {
    let total = C.getLaneCards(state.lanes).length;
    for (let s = 0; s < state.playerCount; s++) {
      total += state.hands[s].length + state.covered[s].length;
    }
    return total;
  },

  isGameOver(state) {
    return state.phase === 'round_end';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  generateRandomAction(state, actorId, seed) {
    const leg = C.getLegalActions(state, actorId);
    const rng = C.mulberry32(seed);
    // Mix AI L4 decisions on 10% of games (lightweight static engine) & random legal otherwise
    if (seed % 10 === 0) {
      const vs = C.createVisibleState(state, actorId);
      const pick = AI.chooseAction(vs, 4, { rng });
      if (pick) return pick;
    }
    const choices = [];
    for (const c of leg.playable) choices.push({ type: 'play', card: c });
    for (const c of leg.coverable) choices.push({ type: 'cover', card: c });
    assert.ok(choices.length > 0, `No legal action for active seat ${actorId}`);
    return choices[Math.floor(rng() * choices.length)];
  },

  applyAction(state, action) {
    const next = C.cloneState(state);
    return C.applyAction(next, next.turn, action);
  },

  simulateReconnectTakeover(state, actorId) {
    const next = C.cloneState(state);
    const oldEpoch = next.controllerEpoch || 0;
    next.controllerEpoch = oldEpoch + 1;
    // Verify stale action from previous epoch is discarded silently
    const before = JSON.stringify(next);
    const leg = C.getLegalActions(next, actorId);
    const sampleCard = leg.playable[0] ?? leg.coverable[0] ?? 0;
    const sampleType = leg.playable.length ? 'play' : 'cover';
    C.applyAction(next, next.turn, { type: sampleType, card: sampleCard, controllerEpoch: oldEpoch });
    assert.equal(JSON.stringify(next), before, '[#3 controllerEpoch] Stale epoch action was not discarded!');
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, viewerId) {
    const safe = C.sanitizeStateForPlayer(state, viewerId);
    // Extra strict side-channel assertions beyond Invariants.checkInfoIsolation
    for (const forbidden of ['hands', 'covered', 'initialHands', 'processedReqIds', 'seed', 'deck', 'proof', 'undoStack', 'redoStack']) {
      assert.equal(safe[forbidden], undefined, `[#8] sanitizeStateForPlayer leaked ${forbidden}`);
    }
    if (state.phase === 'playing') {
      assert.equal(safe.showdownCovers, null, '[#8] showdownCovers leaked before round_end');
      for (const m of safe.publicMoves) {
        if (m.type === 'cover' && m.seat !== viewerId) {
          assert.equal(m.card, undefined, `[#8] cover move leaked card id for seat ${m.seat}`);
        }
      }
    }
    return safe;
  },

  deriveUIState(state, actorId) {
    const vs = C.sanitizeStateForPlayer(state, actorId);
    const open = C.getOpenSlots(vs.lanes, C.startCardId(vs.rules));
    return {
      turnNo: vs.turnNo,
      openCount: open.length,
      handLen: vs.hand.length,
      coverCnt: vs.ownCovers.length,
      playableCnt: vs.legal.playable.length
    };
  },

  checkCustomInvariants(state) {
    assert.equal(C.verifyConservation(state), true, '[#4] 52-card conservation failed');
    for (const p of state.matchPenalties) {
      assert.equal(Number.isInteger(p), true, `[#4] Non-integer matchPenalty: ${p}`);
      assert.equal(Object.is(p, -0), false, '[#4] Detected -0 in matchPenalties');
    }
    if (state.phase === 'round_end') {
      assert.equal(state.turn, -1, '[#5] Terminal turn must be -1');
      assert.equal(state.turnNo, 52, '[#5] Terminal turnNo must be 52');
      assert.ok(Array.isArray(state.winners) && state.winners.length >= 1, '[#5] Terminal winners missing');
      for (const sc of state.lastRoundScore) {
        assert.equal(Number.isInteger(sc.totalPenalty), true);
        assert.equal(Object.is(sc.totalPenalty, -0), false);
        assert.equal(Object.is(sc.zeroBonus, -0), false);
      }
      // Verify showdown cover integrity matches initialHands
      const playedBySeat = Array.from({ length: state.playerCount }, () => []);
      for (const m of state.moves) if (m.type === 'play') playedBySeat[m.seat].push(m.card);
      assert.equal(C.verifyCoverIntegrity(state.initialHands, playedBySeat, state.covered).ok, true, '[#5] Cover integrity failed');
      // Verify spectator sees zero private hand/cover cards even at mid/end check
      const spec = C.sanitizeStateForPlayer(state, -1);
      assert.equal(spec.hand.length, 0);
      assert.equal(spec.ownCovers.length, 0);
      Invariants.checkInfoIsolation(spec, -1, SECRET_KEYS);
    }
  },

  cleanup() {
    if (typeof globalThis.gc === 'function') globalThis.gc();
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 60,
  baseSeed: 20261226,
  allowedStates: ['playing', 'round_end'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'sevens'
});
