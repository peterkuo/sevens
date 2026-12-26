/*
 * Sevens (排七 / Fan Tan) Pure Rule Engine, Conservation Verifier, Record Codec & 10 Puzzles.
 * Supports 3–4 players (default 4, 13 cards each; 3-player deals 18/17/17 = 52 cards).
 * Card IDs follow shared PokerCards: 0..51 (suit = (id/13)|0: 0=C,1=D,2=H,3=S; face = id%13: 0=A..12=K).
 * Penalty points: lower is better (0 = clean sweep; optional -10 zero-cover bonus).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  const cleanZero = n => (n === 0 ? 0 : n);

  const START_SUIT_MAP = { C: 0, H: 2, S: 3 };
  const DEFAULT_RULES = {
    playerCount: 4,
    startSuit: 'S',
    allowVoluntaryCover: false,
    aceValue: 1,
    zeroCoverBonus: false,
    playSevenFirst: false
  };

  const RULE_PRESETS = {
    classic: Object.assign({}, DEFAULT_RULES),
    tactical: {
      playerCount: 4,
      startSuit: 'S',
      allowVoluntaryCover: true,
      aceValue: 1,
      zeroCoverBonus: true,
      playSevenFirst: false
    },
    three: {
      playerCount: 3,
      startSuit: 'S',
      allowVoluntaryCover: false,
      aceValue: 1,
      zeroCoverBonus: false,
      playSevenFirst: false
    }
  };

  function normalizeRules(input) {
    const r = input || {};
    const pc = Number(r.playerCount) === 3 ? 3 : 4;
    const ss = (r.startSuit === 'H' || r.startSuit === 'C' || r.startSuit === 'S') ? r.startSuit : 'S';
    const av = Number(r.aceValue) === 14 ? 14 : 1;
    return {
      playerCount: pc,
      startSuit: ss,
      allowVoluntaryCover: Boolean(r.allowVoluntaryCover),
      aceValue: av,
      zeroCoverBonus: Boolean(r.zeroCoverBonus),
      playSevenFirst: Boolean(r.playSevenFirst)
    };
  }

  function detectPreset(rules) {
    const n = normalizeRules(rules);
    for (const [key, preset] of Object.entries(RULE_PRESETS)) {
      if (encodeRules(n) === encodeRules(preset)) return key;
    }
    return 'custom';
  }

  function encodeRules(rules) {
    const r = normalizeRules(rules);
    return `p${r.playerCount}-s${r.startSuit}-vc${r.allowVoluntaryCover ? 1 : 0}-a${r.aceValue}-zb${r.zeroCoverBonus ? 1 : 0}-sf${r.playSevenFirst ? 1 : 0}`;
  }

  function decodeRules(code) {
    if (typeof code !== 'string') return normalizeRules();
    const m = /^p([34])-s([SHC])-vc([01])-a(1|14)-zb([01])-sf([01])$/.exec(code.trim());
    if (!m) throw new Error('Invalid rules code: ' + code);
    return {
      playerCount: Number(m[1]),
      startSuit: m[2],
      allowVoluntaryCover: m[3] === '1',
      aceValue: Number(m[4]),
      zeroCoverBonus: m[5] === '1',
      playSevenFirst: m[6] === '1'
    };
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(cards, rng) {
    const arr = cards.slice();
    const rand = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function startCardId(rules) {
    const r = normalizeRules(rules);
    const suit = START_SUIT_MAP[r.startSuit];
    return suit * 13 + 6;
  }

  function cardPoints(cardId, rules) {
    const f = cardId % 13;
    if (f === 0) return normalizeRules(rules).aceValue === 14 ? 14 : 1;
    return f + 1;
  }

  function emptyLanes() {
    return [
      { low: null, high: null },
      { low: null, high: null },
      { low: null, high: null },
      { low: null, high: null }
    ];
  }

  function isCardOnLanes(lanes, cardId) {
    const s = (cardId / 13) | 0;
    const f = cardId % 13;
    const lane = lanes[s];
    return lane.low !== null && f >= lane.low && f <= lane.high;
  }

  function getLaneCards(lanes) {
    const out = [];
    for (let s = 0; s < 4; s++) {
      const lane = lanes[s];
      if (lane.low === null) continue;
      for (let f = lane.low; f <= lane.high; f++) out.push(s * 13 + f);
    }
    return out;
  }

  function getOpenSlots(lanes, startCard) {
    // Before opening 7 is placed, only the starting 7 slot is open.
    let anyOpen = false;
    for (let s = 0; s < 4; s++) if (lanes[s].low !== null) { anyOpen = true; break; }
    if (!anyOpen && startCard !== undefined && startCard !== null) return [startCard];
    const open = [];
    for (let s = 0; s < 4; s++) {
      const lane = lanes[s];
      if (lane.low === null) {
        open.push(s * 13 + 6);
      } else {
        if (lane.low > 0) open.push(s * 13 + (lane.low - 1));
        if (lane.high < 12) open.push(s * 13 + (lane.high + 1));
      }
    }
    return open;
  }

  function isCardPlayableOnLanes(lanes, cardId, openingCard, isFirstMove) {
    if (isFirstMove) return cardId === openingCard;
    const s = (cardId / 13) | 0;
    const f = cardId % 13;
    const lane = lanes[s];
    if (lane.low === null) return f === 6;
    return f === lane.low - 1 || f === lane.high + 1;
  }

  function getPlayableCardsFromHand(hand, lanes, rules, isFirstMove) {
    const sc = startCardId(rules);
    if (isFirstMove) {
      return hand.includes(sc) ? [sc] : [];
    }
    const rawPlayable = hand.filter(c => isCardPlayableOnLanes(lanes, c, sc, false));
    if (rules.playSevenFirst) {
      const sevens = rawPlayable.filter(c => c % 13 === 6);
      if (sevens.length > 0) return sevens;
    }
    return rawPlayable;
  }

  function getLegalActionsForHand(hand, lanes, rules, isFirstMove) {
    if (!hand || hand.length === 0) return { playable: [], coverable: [], forcedCover: false, forcedSeven: false };
    const r = normalizeRules(rules);
    const sc = startCardId(r);
    if (isFirstMove) {
      const hasStart = hand.includes(sc);
      return {
        playable: hasStart ? [sc] : [],
        coverable: hasStart ? [] : hand.slice(),
        forcedCover: !hasStart,
        forcedSeven: false
      };
    }
    const rawPlayable = hand.filter(c => isCardPlayableOnLanes(lanes, c, sc, false));
    const sevens = r.playSevenFirst ? rawPlayable.filter(c => c % 13 === 6) : [];
    const forcedSeven = sevens.length > 0;
    const playable = forcedSeven ? sevens : rawPlayable;
    const forcedCover = playable.length === 0;
    const coverable = (forcedCover || (r.allowVoluntaryCover && !forcedSeven)) ? hand.slice() : [];
    return { playable, coverable, forcedCover, forcedSeven };
  }

  function isFirstMoveState(state) {
    for (let s = 0; s < 4; s++) if (state.lanes[s].low !== null) return false;
    return true;
  }

  function getLegalActions(state, seat) {
    if (state.phase !== 'playing' || !Number.isInteger(seat) || seat < 0 || seat >= state.playerCount || seat !== state.turn) {
      return { playable: [], coverable: [], forcedCover: false, forcedSeven: false };
    }
    return getLegalActionsForHand(state.hands[seat], state.lanes, state.rules, isFirstMoveState(state));
  }

  function isActionLegal(state, seat, action) {
    if (!action || (action.type !== 'play' && action.type !== 'cover')) return false;
    const legal = getLegalActions(state, seat);
    if (action.type === 'play') return legal.playable.includes(action.card);
    return legal.coverable.includes(action.card);
  }

  function cloneState(state) {
    return {
      rules: Object.assign({}, state.rules),
      playerCount: state.playerCount,
      dealer: state.dealer,
      starter: state.starter,
      phase: state.phase,
      turn: state.turn,
      turnNo: state.turnNo,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      processedReqIds: Array.isArray(state.processedReqIds) ? state.processedReqIds.slice() : [],
      lanes: state.lanes.map(l => ({ low: l.low, high: l.high })),
      initialHands: state.initialHands.map(h => h.slice()),
      hands: state.hands.map(h => h.slice()),
      covered: state.covered.map(c => c.slice()),
      moves: state.moves.map(m => Object.assign({}, m)),
      knownAbsent: state.knownAbsent.map(arr => arr.slice()),
      initialMatchPenalties: state.initialMatchPenalties.slice(),
      initialRoundsPlayed: state.initialRoundsPlayed,
      matchPenalties: state.matchPenalties.slice(),
      roundsPlayed: state.roundsPlayed,
      lastRoundScore: state.lastRoundScore ? state.lastRoundScore.map(x => Object.assign({}, x)) : null,
      winners: state.winners ? state.winners.slice() : null,
      puzzleId: state.puzzleId || null
    };
  }

  function createEmptyAbsent(n) {
    const out = [];
    for (let s = 0; s < n; s++) out.push(new Array(52).fill(false));
    return out;
  }

  function dealCards(playerCount, dealer, rng) {
    const deck = shuffleDeck(Array.from({ length: 52 }, (_, i) => i), rng);
    const hands = Array.from({ length: playerCount }, () => []);
    for (let i = 0; i < 52; i++) {
      hands[(dealer + 1 + i) % playerCount].push(deck[i]);
    }
    return hands;
  }

  function findStarter(hands, rules) {
    const sc = startCardId(rules);
    for (let s = 0; s < hands.length; s++) {
      if (hands[s].includes(sc)) return s;
    }
    return 0;
  }

  function sortCardsBySuit(cards) {
    return cards.slice().sort((a, b) => {
      const sa = (a / 13) | 0, sb = (b / 13) | 0;
      if (sa !== sb) return sb - sa; // Spades, Hearts, Diamonds, Clubs
      return (a % 13) - (b % 13);
    });
  }

  function sortCardsByRank(cards) {
    return cards.slice().sort((a, b) => {
      const fa = a % 13, fb = b % 13;
      if (fa !== fb) return fa - fb;
      return ((b / 13) | 0) - ((a / 13) | 0);
    });
  }

  function createRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const n = rules.playerCount;
    const dealer = Number.isInteger(o.dealer) ? ((o.dealer % n) + n) % n : (n - 1);
    const hands = o.hands
      ? o.hands.map(h => h.slice())
      : dealCards(n, dealer, o.rng);
    if (hands.length !== n) throw new Error('Hand count must equal playerCount');
    const seen = new Set();
    for (const h of hands) {
      for (const c of h) {
        if (!Number.isInteger(c) || c < 0 || c > 51 || seen.has(c)) {
          throw new Error('Invalid or duplicate card in initial hands');
        }
        seen.add(c);
      }
    }
    if (seen.size !== 52) throw new Error('Initial hands must contain all 52 cards');

    const starter = findStarter(hands, rules);
    const initPen = Array.isArray(o.matchPenalties)
      ? Array.from({ length: n }, (_, i) => {
          const v = o.matchPenalties[i];
          return (typeof v === 'number' && Number.isFinite(v)) ? cleanZero(Math.trunc(v)) : 0;
        })
      : new Array(n).fill(0);
    const initRounds = Number.isInteger(o.roundsPlayed) ? o.roundsPlayed : 0;

    return {
      rules,
      playerCount: n,
      dealer,
      starter,
      phase: 'playing',
      turn: starter,
      turnNo: 0,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: [],
      lanes: emptyLanes(),
      initialHands: hands.map(h => h.slice()),
      hands: hands.map(h => h.slice()),
      covered: Array.from({ length: n }, () => []),
      moves: [],
      knownAbsent: createEmptyAbsent(n),
      initialMatchPenalties: initPen.slice(),
      initialRoundsPlayed: initRounds,
      matchPenalties: initPen.slice(),
      roundsPlayed: initRounds,
      lastRoundScore: null,
      winners: null,
      puzzleId: o.puzzleId || null
    };
  }

  function advanceTurn(state) {
    for (let step = 1; step <= state.playerCount; step++) {
      const next = (state.turn + step) % state.playerCount;
      if (state.hands[next].length > 0) {
        state.turn = next;
        return true;
      }
    }
    return false;
  }

  function scoreSeat(coveredCards, rules) {
    let raw = 0;
    for (let i = 0; i < coveredCards.length; i++) raw += cardPoints(coveredCards[i], rules);
    const bonus = (rules.zeroCoverBonus && coveredCards.length === 0) ? -10 : 0;
    const total = cleanZero(raw + bonus);
    return {
      coverCount: coveredCards.length,
      rawPenalty: cleanZero(raw),
      zeroBonus: cleanZero(bonus),
      totalPenalty: total
    };
  }

  function finalizeRound(state) {
    state.phase = 'round_end';
    state.turn = -1;
    const scores = [];
    let bestPen = Infinity;
    for (let s = 0; s < state.playerCount; s++) {
      const sc = scoreSeat(state.covered[s], state.rules);
      scores.push(Object.assign({ seat: s }, sc));
      if (sc.totalPenalty < bestPen) bestPen = sc.totalPenalty;
      state.matchPenalties[s] = cleanZero(state.matchPenalties[s] + sc.totalPenalty);
    }
    const winners = [];
    for (let s = 0; s < state.playerCount; s++) {
      if (scores[s].totalPenalty === bestPen) winners.push(s);
    }
    state.lastRoundScore = scores;
    state.winners = winners;
    state.roundsPlayed += 1;
  }

  function applyAction(state, seat, action) {
    // Idempotency, stale seq, and controllerEpoch checks MUST run before terminal phase guard.
    if (action && typeof action === 'object') {
      if (typeof action.reqId === 'string' && action.reqId.length > 0 &&
          Array.isArray(state.processedReqIds) && state.processedReqIds.includes(action.reqId)) {
        return state;
      }
      if (typeof action.seq === 'number' && Number.isFinite(action.seq) && action.seq < (state.seq || 0)) {
        return state;
      }
      if (typeof action.controllerEpoch === 'number' && Number.isFinite(action.controllerEpoch) &&
          action.controllerEpoch !== (state.controllerEpoch || 0)) {
        return state;
      }
    }
    if (state.phase !== 'playing') throw new Error('Round is already finished');
    if (seat !== state.turn) throw new Error('Not seat ' + seat + ' turn');
    if (!isActionLegal(state, seat, action)) {
      throw new Error('Illegal action: ' + JSON.stringify(action) + ' for seat ' + seat);
    }
    const card = action.card;
    const hand = state.hands[seat];
    const idx = hand.indexOf(card);
    if (idx < 0) throw new Error('Card not in hand: ' + card);
    hand.splice(idx, 1);

    const openBefore = getOpenSlots(state.lanes, startCardId(state.rules));
    const wasForcedCover = action.type === 'cover' && !state.rules.allowVoluntaryCover;

    if (action.type === 'play') {
      const suit = (card / 13) | 0;
      const face = card % 13;
      const lane = state.lanes[suit];
      if (lane.low === null) {
        lane.low = 6;
        lane.high = 6;
      } else if (face < 6) {
        lane.low = face;
      } else {
        lane.high = face;
      }
      state.moves.push({ turnNo: state.turnNo, seat, type: 'play', card });
    } else {
      // Strictly record inferred impossible cards ONLY when cover is forced (never cheat!).
      if (wasForcedCover) {
        for (let i = 0; i < openBefore.length; i++) {
          state.knownAbsent[seat][openBefore[i]] = true;
        }
      }
      state.covered[seat].push(card);
      state.moves.push({ turnNo: state.turnNo, seat, type: 'cover', card, coverIndex: state.covered[seat].length - 1 });
    }

    state.turnNo += 1;
    state.seq = (state.seq || 0) + 1;
    if (action && typeof action.reqId === 'string' && action.reqId.length > 0) {
      if (!Array.isArray(state.processedReqIds)) state.processedReqIds = [];
      state.processedReqIds.push(action.reqId);
      while (state.processedReqIds.length > 128) state.processedReqIds.shift();
    }
    const hasMore = advanceTurn(state);
    if (!hasMore) {
      finalizeRound(state);
    }
    return state;
  }

  function playCard(state, seat, card) {
    return applyAction(state, seat, { type: 'play', card });
  }

  function coverCard(state, seat, card) {
    return applyAction(state, seat, { type: 'cover', card });
  }

  function verifyConservation(state) {
    const seen = new Set();
    const laneCards = getLaneCards(state.lanes);
    for (const c of laneCards) {
      if (c < 0 || c > 51 || seen.has(c)) return false;
      seen.add(c);
    }
    for (let s = 0; s < state.playerCount; s++) {
      for (const c of state.hands[s]) {
        if (c < 0 || c > 51 || seen.has(c)) return false;
        seen.add(c);
      }
      for (const c of state.covered[s]) {
        if (c < 0 || c > 51 || seen.has(c)) return false;
        seen.add(c);
      }
    }
    if (seen.size !== 52) return false;
    if (state.phase === 'round_end') {
      for (let s = 0; s < state.playerCount; s++) {
        if (state.hands[s].length !== 0) return false;
      }
    }
    return true;
  }

  // Strictly filtered public + single-viewer state. NEVER leaks others' hands or others' covered cards!
  function createVisibleState(state, viewerSeat) {
    const isRoundEnd = state.phase === 'round_end';
    const canSee = Number.isInteger(viewerSeat) && viewerSeat >= 0 && viewerSeat < state.playerCount;
    const hand = canSee ? state.hands[viewerSeat].slice() : [];
    const ownCovers = canSee ? state.covered[viewerSeat].slice() : [];
    const handCounts = state.hands.map(h => h.length);
    const coverCounts = state.covered.map(c => c.length);
    const publicMoves = state.moves.map(m => {
      if (m.type === 'play' || isRoundEnd || m.seat === viewerSeat) {
        return { turnNo: m.turnNo, seat: m.seat, type: m.type, card: m.card, coverIndex: m.coverIndex };
      }
      return { turnNo: m.turnNo, seat: m.seat, type: 'cover', coverIndex: m.coverIndex };
    });
    const legal = (canSee && state.turn === viewerSeat && state.phase === 'playing')
      ? getLegalActionsForHand(hand, state.lanes, state.rules, isFirstMoveState(state))
      : { playable: [], coverable: [], forcedCover: false, forcedSeven: false };

    return {
      rules: Object.assign({}, state.rules),
      playerCount: state.playerCount,
      dealer: state.dealer,
      starter: state.starter,
      phase: state.phase,
      turn: state.turn,
      turnNo: state.turnNo,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      viewerSeat,
      lanes: state.lanes.map(l => ({ low: l.low, high: l.high })),
      hand,
      ownCovers,
      handCounts,
      coverCounts,
      showdownCovers: isRoundEnd ? state.covered.map(c => c.slice()) : null,
      publicMoves,
      knownAbsent: state.knownAbsent.map(a => a.slice()),
      matchPenalties: state.matchPenalties.slice(),
      roundsPlayed: state.roundsPlayed,
      lastRoundScore: state.lastRoundScore ? state.lastRoundScore.map(x => Object.assign({}, x)) : null,
      winners: state.winners ? state.winners.slice() : null,
      legal,
      isFirstMove: isFirstMoveState(state)
    };
  }

  // Verify showdown cover integrity against SRA unsealed dealt cards (zero-trust anti-swap check)
  function verifyCoverIntegrity(dealtCardsBySeat, playedCardsBySeat, revealedCoversBySeat) {
    const errors = [];
    const seen = new Set();
    const n = dealtCardsBySeat.length;
    for (let s = 0; s < n; s++) {
      const dealt = dealtCardsBySeat[s].slice().sort((a, b) => a - b);
      const played = playedCardsBySeat[s] || [];
      const covered = revealedCoversBySeat[s] || [];
      const combined = played.concat(covered).sort((a, b) => a - b);
      if (dealt.length !== combined.length) {
        errors.push('Seat ' + s + ' card count mismatch');
        continue;
      }
      for (let i = 0; i < dealt.length; i++) {
        if (dealt[i] !== combined[i]) {
          errors.push('Seat ' + s + ' cover swap or forgery detected');
          break;
        }
        if (seen.has(combined[i])) {
          errors.push('Duplicate card ' + combined[i] + ' at showdown');
          break;
        }
        seen.add(combined[i]);
      }
    }
    if (seen.size !== 52) errors.push('Showdown deck does not conserve all 52 cards');
    return { ok: errors.length === 0, errors };
  }

  // ---- SEVENS-RECORD v1 Export & Import ----
  function exportRecord(state) {
    const lines = [
      'SEVENS-RECORD v1',
      'RULES: ' + encodeRules(state.rules),
      'SEATS: ' + state.playerCount,
      'DEALER: ' + state.dealer,
      'START_PEN: ' + state.initialMatchPenalties.map(cleanZero).join(' '),
      'ROUNDS: ' + state.initialRoundsPlayed
    ];
    for (let s = 0; s < state.playerCount; s++) {
      lines.push(`H${s}: ` + state.initialHands[s].map(PC.cardCode).join(' '));
    }
    const moveTokens = state.moves.map(m => `${m.type === 'play' ? 'P' : 'C'}${m.seat}:${PC.cardCode(m.card)}`);
    lines.push('MOVES: ' + moveTokens.join(' '));
    return lines.join('\n');
  }

  function importRecord(text) {
    if (typeof text !== 'string') throw new Error('Record must be text');
    const lines = text.replaceAll('\r\n', '\n').trim().split('\n').map(l => l.trim()).filter(Boolean);
    if (lines[0] !== 'SEVENS-RECORD v1') throw new Error('Bad header: expected SEVENS-RECORD v1');
    const map = {};
    for (let i = 1; i < lines.length; i++) {
      const idx = lines[i].indexOf(':');
      if (idx === -1) throw new Error('Malformed line: ' + lines[i]);
      const k = lines[i].slice(0, idx).trim();
      const v = lines[i].slice(idx + 1).trim();
      map[k] = v;
    }
    const rules = decodeRules(map.RULES || '');
    const n = Number(map.SEATS);
    if (n !== rules.playerCount) throw new Error('Seat count mismatch with RULES');
    const dealer = map.DEALER !== undefined ? Number(map.DEALER) : (n - 1);
    const startPen = (map.START_PEN || '').split(/\s+/).filter(Boolean).map(Number);
    if (startPen.length !== n || startPen.some(x => !Number.isInteger(x))) {
      throw new Error('Invalid START_PEN');
    }
    const roundsPlayed = Number(map.ROUNDS || 0);
    if (!Number.isInteger(roundsPlayed) || roundsPlayed < 0) throw new Error('Invalid ROUNDS');

    const hands = [];
    const seen = new Set();
    for (let s = 0; s < n; s++) {
      const raw = (map['H' + s] || '').split(/\s+/).filter(Boolean);
      const cards = raw.map(tok => {
        const cid = PC.parseCard(tok);
        if (cid < 0 || cid > 51) throw new Error('Invalid card code: ' + tok);
        if (seen.has(cid)) throw new Error('Duplicate card in record: ' + tok);
        seen.add(cid);
        return cid;
      });
      hands.push(cards);
    }
    if (seen.size !== 52) throw new Error('Record hands must conserve all 52 cards (got ' + seen.size + ')');

    const st = createRound({ rules, dealer, hands, matchPenalties: startPen, roundsPlayed });
    const movesStr = map.MOVES || '';
    if (movesStr) {
      const toks = movesStr.split(/\s+/).filter(Boolean);
      for (const tok of toks) {
        const m = /^([PC])([0-3]):([A-Z0-9]+)$/.exec(tok);
        if (!m) throw new Error('Malformed move token: ' + tok);
        const type = m[1] === 'P' ? 'play' : 'cover';
        const seat = Number(m[2]);
        const card = PC.parseCard(m[3]);
        if (card < 0 || card > 51) throw new Error('Invalid move card: ' + m[3]);
        applyAction(st, seat, { type, card });
      }
    }
    if (!verifyConservation(st)) throw new Error('Record replay failed 52-card conservation');
    return st;
  }

  // ---- Puzzle Builder & 10 Classic Tactical Puzzles ----
  function buildPuzzleState(spec) {
    const rules = normalizeRules(spec.rules || RULE_PRESETS.classic);
    const n = rules.playerCount;
    const lanes = emptyLanes();
    const used = new Set();

    const addUsed = c => {
      if (c < 0 || c > 51 || used.has(c)) throw new Error(`Puzzle ${spec.id} duplicate/invalid card ${PC.cardCode(c)}`);
      used.add(c);
    };

    if (spec.lanes) {
      const keys = ['C', 'D', 'H', 'S'];
      for (let s = 0; s < 4; s++) {
        const pair = spec.lanes[keys[s]];
        if (!pair) continue;
        const [lo, hi] = pair;
        lanes[s] = { low: lo, high: hi };
        for (let f = lo; f <= hi; f++) addUsed(s * 13 + f);
      }
    }

    const parseList = list => (list || []).map(c => (typeof c === 'string' ? PC.parseCard(c) : c));
    const hands = Array.from({ length: n }, () => []);
    const covered = Array.from({ length: n }, () => []);

    hands[0] = parseList(spec.myHand);
    hands[0].forEach(addUsed);
    covered[0] = parseList(spec.myCovers);
    covered[0].forEach(addUsed);

    if (spec.oppCovers) {
      for (let s = 1; s < n; s++) {
        covered[s] = parseList(spec.oppCovers[s - 1]);
        covered[s].forEach(addUsed);
      }
    }

    if (spec.oppHands) {
      for (let s = 1; s < n; s++) {
        hands[s] = parseList(spec.oppHands[s - 1]);
        hands[s].forEach(addUsed);
      }
    } else {
      const pool = [];
      for (let c = 0; c < 52; c++) if (!used.has(c)) pool.push(c);
      for (let i = 0; i < pool.length; i++) {
        const seat = 1 + (i % (n - 1));
        hands[seat].push(pool[i]);
        addUsed(pool[i]);
      }
    }

    if (used.size !== 52) throw new Error(`Puzzle ${spec.id} does not conserve 52 cards (got ${used.size})`);

    // Build synthetic initialHands & prior lane play history count so turnNo stays realistic
    const st = {
      rules,
      playerCount: n,
      dealer: n - 1,
      starter: 0,
      phase: 'playing',
      turn: 0,
      turnNo: getLaneCards(lanes).length + covered.reduce((a, b) => a + b.length, 0),
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: [],
      lanes,
      initialHands: hands.map(h => h.slice()),
      hands,
      covered,
      moves: [],
      knownAbsent: createEmptyAbsent(n),
      initialMatchPenalties: new Array(n).fill(0),
      initialRoundsPlayed: 0,
      matchPenalties: new Array(n).fill(0),
      roundsPlayed: 0,
      lastRoundScore: null,
      winners: null,
      puzzleId: spec.id
    };

    if (spec.knownAbsent) {
      for (const [seatStr, codes] of Object.entries(spec.knownAbsent)) {
        const seat = Number(seatStr);
        for (const code of codes) st.knownAbsent[seat][PC.parseCard(code)] = true;
      }
    }
    if (!verifyConservation(st)) throw new Error(`Puzzle ${spec.id} failed conservation check`);
    return st;
  }

  // Face index reference: A=0,2=1,3=2,4=3,5=4,6=5,7=6,8=7,9=8,10=9,J=10,Q=11,K=12
  const PUZZLES = [
    {
      id: 'p1-block-spade8',
      titleKey: 'pz1Title',
      descKey: 'pz1Desc',
      rules: RULE_PRESETS.classic,
      goal: { type: 'play', cards: ['H9'] },
      build: () => buildPuzzleState({
        id: 'p1-block-spade8',
        lanes: { S: [5, 6], H: [5, 7], D: [4, 7], C: [5, 8] },
        myHand: ['S8', 'H9', 'HK', 'D3', 'C2'],
        myCovers: []
      })
    },
    {
      id: 'p2-open-for-king',
      titleKey: 'pz2Title',
      descKey: 'pz2Desc',
      rules: RULE_PRESETS.classic,
      goal: { type: 'play', cards: ['D7'] },
      build: () => buildPuzzleState({
        id: 'p2-open-for-king',
        lanes: { S: [5, 7], H: [4, 8], C: [5, 7] },
        myHand: ['D7', 'DK', 'C9', 'S4', 'H2'],
        myCovers: []
      })
    },
    {
      id: 'p3-stop-loss-cover',
      titleKey: 'pz3Title',
      descKey: 'pz3Desc',
      rules: RULE_PRESETS.classic,
      goal: { type: 'cover', cards: ['C2'] },
      build: () => buildPuzzleState({
        id: 'p3-stop-loss-cover',
        lanes: { S: [6, 12], H: [0, 10], D: [0, 9], C: [4, 12] },
        myHand: ['C2', 'S5', 'S3', 'HK', 'DQ'],
        myCovers: []
      })
    },
    {
      id: 'p4-keep-buffer',
      titleKey: 'pz4Title',
      descKey: 'pz4Desc',
      rules: RULE_PRESETS.classic,
      goal: { type: 'play', cards: ['D8'] },
      build: () => buildPuzzleState({
        id: 'p4-keep-buffer',
        lanes: { S: [4, 8], H: [4, 8], D: [5, 6] },
        myHand: ['C7', 'C6', 'C5', 'C4', 'D8', 'DK'],
        myCovers: []
      })
    },
    {
      id: 'p5-ace-14-dump',
      titleKey: 'pz5Title',
      descKey: 'pz5Desc',
      rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: false, aceValue: 14, zeroCoverBonus: false, playSevenFirst: false },
      goal: { type: 'play', cards: ['H2'] },
      build: () => buildPuzzleState({
        id: 'p5-ace-14-dump',
        rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: false, aceValue: 14, zeroCoverBonus: false, playSevenFirst: false },
        lanes: { S: [6, 8], H: [2, 8], D: [4, 9], C: [4, 9] },
        myHand: ['S6', 'H2', 'HA', 'D2'],
        myCovers: []
      })
    },
    {
      id: 'p6-save-zero-cover',
      titleKey: 'pz6Title',
      descKey: 'pz6Desc',
      rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: false, aceValue: 1, zeroCoverBonus: true, playSevenFirst: false },
      goal: { type: 'play', cards: ['S8'] },
      build: () => buildPuzzleState({
        id: 'p6-save-zero-cover',
        rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: false, aceValue: 1, zeroCoverBonus: true, playSevenFirst: false },
        lanes: { S: [0, 6], H: [0, 12], D: [0, 12], C: [0, 11] },
        myHand: ['S8', 'S9', 'S10'],
        oppHands: [['SJ', 'SQ', 'SK'], ['CK'], []],
        myCovers: []
      })
    },
    {
      id: 'p7-cover-dead-min',
      titleKey: 'pz7Title',
      descKey: 'pz7Desc',
      rules: RULE_PRESETS.classic,
      goal: { type: 'cover', cards: ['CA'] },
      build: () => buildPuzzleState({
        id: 'p7-cover-dead-min',
        lanes: { S: [5, 7], H: [5, 8], D: [4, 8], C: [4, 8] },
        myHand: ['CA', 'D2', 'SJ', 'HQ', 'SK'],
        myCovers: []
      })
    },
    {
      id: 'p8-voluntary-lock',
      titleKey: 'pz8Title',
      descKey: 'pz8Desc',
      rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: true, aceValue: 1, zeroCoverBonus: false, playSevenFirst: false },
      goal: { type: 'cover', cards: ['CA'] },
      build: () => buildPuzzleState({
        id: 'p8-voluntary-lock',
        rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: true, aceValue: 1, zeroCoverBonus: false, playSevenFirst: false },
        lanes: { S: [2, 6], H: [0, 12], D: [0, 12], C: [4, 12] },
        myHand: ['S8', 'CA'],
        oppHands: [['S9', 'S10', 'SJ', 'SQ', 'SK'], ['C4', 'C3', 'C2'], ['SA', 'S2']],
        myCovers: []
      })
    },
    {
      id: 'p9-seven-first-rule',
      titleKey: 'pz9Title',
      descKey: 'pz9Desc',
      rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: false, aceValue: 1, zeroCoverBonus: false, playSevenFirst: true },
      goal: { type: 'play', cards: ['D7'] },
      build: () => buildPuzzleState({
        id: 'p9-seven-first-rule',
        rules: { playerCount: 4, startSuit: 'S', allowVoluntaryCover: false, aceValue: 1, zeroCoverBonus: false, playSevenFirst: true },
        lanes: { S: [4, 7], H: [4, 8], C: [5, 8] },
        myHand: ['D7', 'S9', 'DK', 'H3'],
        myCovers: []
      })
    },
    {
      id: 'p10-endgame-exact',
      titleKey: 'pz10Title',
      descKey: 'pz10Desc',
      rules: RULE_PRESETS.classic,
      goal: { type: 'play', cards: ['HQ'] },
      build: () => buildPuzzleState({
        id: 'p10-endgame-exact',
        lanes: { S: [0, 12], H: [0, 10], D: [0, 9], C: [0, 12] },
        myHand: ['HQ', 'HK', 'DJ'],
        oppHands: [['DQ', 'DK'], [], []],
        myCovers: []
      })
    }
  ];

  const api = {
    DEFAULT_RULES,
    RULE_PRESETS,
    normalizeRules,
    detectPreset,
    encodeRules,
    decodeRules,
    mulberry32,
    shuffleDeck,
    startCardId,
    cardPoints,
    emptyLanes,
    isCardOnLanes,
    getLaneCards,
    getOpenSlots,
    isCardPlayableOnLanes,
    getPlayableCardsFromHand,
    getLegalActionsForHand,
    getLegalActions,
    isActionLegal,
    isFirstMoveState,
    cloneState,
    createRound,
    applyAction,
    playCard,
    coverCard,
    scoreSeat,
    verifyConservation,
    createVisibleState,
    sanitizeStateForPlayer: createVisibleState,
    verifyCoverIntegrity,
    sortCardsBySuit,
    sortCardsByRank,
    exportRecord,
    importRecord,
    buildPuzzleState,
    PUZZLES,
    cleanZero
  };

  root.SevensCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
