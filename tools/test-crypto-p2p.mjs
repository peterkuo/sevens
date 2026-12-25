// Gate 5: Mental Poker (SRA) 3P/4P, Cover-Card Showdown Integrity, Tamper Detection, & Spectator Isolation
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const C = require('../sevens-core.js');

// 1. 4-player (13 each) and 3-player (18/17/17 = 52) SRA round-trip + cover integrity verification
for (const n of [4, 3]) {
  const playerIds = Array.from({ length: n }, (_, i) => 'S' + i);
  const proto = MP.runFullProtocol(playerIds, { deckSize: 52, handSize: Math.floor(52 / n) });
  const rawHands = proto.dealHands();
  const hands = playerIds.map(pid => rawHands[pid].slice());
  // Distribute remaining publicStock cards (for 3-player: 52 - 51 = 1 card!) round-robin fairly
  let extraIdx = 0;
  let extra = proto.flipNextPublicCard();
  while (extra) {
    hands[extraIdx % n].push(extra.card);
    extraIdx++;
    extra = proto.flipNextPublicCard();
  }
  assert.equal(hands.reduce((a, h) => a + h.length, 0), 52);

  const proof = proto.buildProofBundle();
  assert.equal(MP.verifyProofBundle(proof).ok, true, `Valid ${n}P SRA proof must pass`);

  // Play a full game from those dealt hands and verify showdown cover integrity!
  const rules = n === 3 ? C.RULE_PRESETS.three : C.RULE_PRESETS.classic;
  const st = C.createRound({ rules, dealer: n - 1, hands });
  const playedBySeat = Array.from({ length: n }, () => []);
  while (st.phase === 'playing') {
    const s = st.turn;
    const leg = C.getLegalActions(st, s);
    const act = leg.playable.length ? { type: 'play', card: leg.playable[0] } : { type: 'cover', card: leg.coverable[0] };
    if (act.type === 'play') playedBySeat[s].push(act.card);
    C.applyAction(st, s, act);
  }

  // Honest reveal passes cover integrity check!
  assert.equal(C.verifyCoverIntegrity(st.initialHands, playedBySeat, st.covered).ok, true);

  // Tamper test: seat 0 tries to swap a covered card with another seat's card!
  const forged = st.covered.map(c => c.slice());
  const donor = forged.findIndex((c, idx) => idx > 0 && c.length > 0);
  if (donor !== -1 && forged[0].length > 0) {
    [forged[0][0], forged[donor][0]] = [forged[donor][0], forged[0][0]];
    assert.equal(C.verifyCoverIntegrity(st.initialHands, playedBySeat, forged).ok, false, 'Cover swap must fail verification!');
  } else if (forged[0].length > 0) {
    forged[0][0] = (forged[0][0] + 1) % 52;
    assert.equal(C.verifyCoverIntegrity(st.initialHands, playedBySeat, forged).ok, false, 'Forged cover card must fail!');
  }

  // Crypto tamper checks: shuffle, key, relock, prime
  const t1 = JSON.parse(JSON.stringify(proof));
  t1.shuffleTranscript[1][0] = t1.shuffleTranscript[0][0];
  assert.equal(MP.verifyProofBundle(t1).ok, false);

  const t2 = JSON.parse(JSON.stringify(proof));
  t2.participants[0].outerKey.e = '3';
  assert.equal(MP.verifyProofBundle(t2).ok, false);

  const t3 = JSON.parse(JSON.stringify(proof));
  t3.relockTranscript[1][5] = t3.relockTranscript[1][6];
  assert.equal(MP.verifyProofBundle(t3).ok, false);

  const t4 = JSON.parse(JSON.stringify(proof));
  t4.primeHex = 'ff';
  assert.equal(MP.verifyProofBundle(t4).ok, false);
}

// 2. Voluntary Leave Key Handover check
{
  const proto = MP.runFullProtocol(['S0', 'S1', 'S2', 'S3'], { deckSize: 52, handSize: 13 });
  const leaving = proto.participants[1];
  const bundle = MP.exportRemainingKeys(leaving, [13, 14, 15]);
  const aiDeputy = MP.createParticipantState('AI1', 52);
  MP.importSeatKeys(aiDeputy, bundle);
  assert.equal(aiDeputy.cardKeys[13].d, leaving.cardKeys[13].d);
}

// 3. Spectator message sanitization (ZERO private hands OR face-down cover identities!)
assert.equal(P2P.PEER_PREFIX, 'taione-svn-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.ok(P2P.RECONNECT_WINDOW_MS >= 60000 && P2P.RECONNECT_WINDOW_MS <= 120000);
assert.equal(P2P.filterSpectatorMessage({ type: 'private_hand', seat: 2, cards: [1, 2, 3] }), null);
assert.equal(P2P.filterSpectatorMessage({ type: 'cover_private', seat: 1, card: 51 }), null);
assert.equal(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(P2P.filterSpectatorMessage({ type: 'mp_key_handover', keys: {} }), null);
const strippedCover = P2P.filterSpectatorMessage({ type: 'game_action', seat: 2, action: 'cover', coverIndex: 1, count: 2, card: 51, slot: 14 });
assert.equal(strippedCover.card, undefined, 'Spectator cover broadcast MUST strip card ID!');
assert.equal(strippedCover.slot, undefined, 'Spectator cover broadcast MUST strip slot index!');
assert.equal(strippedCover.count, 2);
assert.ok(P2P.filterSpectatorMessage({ type: 'game_action', seat: 0, action: 'play', card: 45 }) !== null);

console.log('PASS crypto-p2p: SRA(4P+3P)=52/52, cover-integrity=OK, tampers=5/5-rejected, handover=OK, prefix=taione-svn-, spec-filter=OK');
