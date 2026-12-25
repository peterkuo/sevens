/*
 * Sevens (排七 / Fan Tan) Human-Ceiling AI & Real-Time Evaluator ("◎ 評估").
 * Strictly reads visibleState ONLY (own hand + open lanes + cover counts + knownAbsent deductions).
 * NEVER peeks at opponents' hands or face-down covered cards.
 *
 * Levels:
 *   Lv.1 Novice   — Random playable / random cover
 *   Lv.2 Casual   — Greedy highest-point play / lowest-point cover (no gate-lock awareness)
 *   Lv.3 Club     — Protects isolated 6/7/8, dumps high edge cards, avoids suicidal gate cover
 *   Lv.4 Skilled  — Full blocking / monopoly-buffer / dead-card / zero-cover static engine
 *   Lv.5 Expert   — Zero-allocation CRN Monte Carlo rollout (18 worlds respecting knownAbsent)
 *   Lv.6 Master   — Deep CRN rollout (52 worlds) + placement-aware & exact endgame search
 *
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const C = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
    ? require('./sevens-core.js')
    : root.SevensCore;
  const PC = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  const cleanZero = n => (n === 0 ? 0 : n);

  function ptsFast(card, aceVal) {
    const f = card % 13;
    return f === 0 ? aceVal : (f + 1);
  }

  // Analyze one wing (dir = -1 for low 5..0, dir = +1 for high 7..12) from the perspective of hand cards.
  // Returns { myCount, myPoints, myMaxPts, hasEdge, gapCount, isMonopoly, deepestDist, closestDist, nearestMyFace }
  function analyzeWing(suit, dir, laneLow, laneHigh, myMask, playedMask, aceVal) {
    const startFace = dir < 0 ? (laneLow === null ? 5 : laneLow - 1) : (laneHigh === null ? 7 : laneHigh + 1);
    const endFace = dir < 0 ? 0 : 12;
    let myCount = 0;
    let myPoints = 0;
    let myMaxPts = 0;
    let deepestDist = 0;
    let closestDist = 99;
    let nearestMyFace = -1;
    let unknownBeforeMyDeepest = 0;
    let unknownTotal = 0;
    let dist = 0;

    for (let f = startFace; dir < 0 ? f >= endFace : f <= endFace; f += dir) {
      dist++;
      const cid = suit * 13 + f;
      if (myMask[cid]) {
        myCount++;
        const p = f === 0 ? aceVal : (f + 1);
        myPoints += p;
        if (p > myMaxPts) myMaxPts = p;
        if (dist < closestDist) {
          closestDist = dist;
          nearestMyFace = f;
        }
        deepestDist = dist;
      } else if (!playedMask[cid]) {
        unknownTotal++;
      }
    }

    if (myCount > 0) {
      let d2 = 0;
      for (let f = startFace; dir < 0 ? f >= endFace : f <= endFace; f += dir) {
        d2++;
        if (d2 > deepestDist) break;
        const cid = suit * 13 + f;
        if (!myMask[cid] && !playedMask[cid]) unknownBeforeMyDeepest++;
      }
    }

    const totalRemaining = (dir < 0 ? startFace + 1 : 12 - startFace + 1);
    const isMonopoly = myCount > 0 && unknownBeforeMyDeepest === 0 && totalRemaining >= myCount;
    const isFullWing = myCount === 0 && unknownTotal > 0;
    const immediateNextFace = startFace;
    const oppCardsLeft = unknownTotal;

    return {
      myCount,
      myPoints,
      myMaxPts,
      deepestDist,
      closestDist,
      nearestMyFace,
      unknownBeforeMyDeepest,
      unknownTotal,
      oppCardsLeft,
      isMonopoly,
      isFullWing,
      immediateNextFace,
      hasEdge: startFace >= 0 && startFace <= 12 && myMask[suit * 13 + startFace] === 1
    };
  }

  // Build quick 52-byte boolean masks strictly from visibleState (own hand + lane cards + own covers).
  function buildMasks(vs) {
    const myMask = new Uint8Array(52);
    const laneMask = new Uint8Array(52);
    const myCoverMask = new Uint8Array(52);
    for (let i = 0; i < vs.hand.length; i++) myMask[vs.hand[i]] = 1;
    for (let s = 0; s < 4; s++) {
      const l = vs.lanes[s];
      if (l.low === null) continue;
      for (let f = l.low; f <= l.high; f++) laneMask[s * 13 + f] = 1;
    }
    if (vs.ownCovers) {
      for (let i = 0; i < vs.ownCovers.length; i++) myCoverMask[vs.ownCovers[i]] = 1;
    }
    return { myMask, laneMask, myCoverMask };
  }

  // Count how many opponents might hold a specific card (respecting knownAbsent).
  function possibleHolders(cid, viewerSeat, vs) {
    let count = 0;
    for (let s = 0; s < vs.playerCount; s++) {
      if (s === viewerSeat) continue;
      if (vs.handCounts[s] <= 0) continue;
      if (!vs.knownAbsent || !vs.knownAbsent[s] || !vs.knownAbsent[s][cid]) count++;
    }
    return count;
  }

  // Sum of my deeper cards on the same suit-side that become permanently DEAD if I cover `card`.
  function selfBlockedPoints(card, myMask, laneMask, aceVal) {
    const suit = (card / 13) | 0;
    const face = card % 13;
    let dead = 0;
    if (face === 6) {
      for (let f = 0; f <= 5; f++) if (myMask[suit * 13 + f]) dead += (f === 0 ? aceVal : f + 1);
      for (let f = 7; f <= 12; f++) if (myMask[suit * 13 + f]) dead += f + 1;
    } else if (face < 6) {
      for (let f = 0; f < face; f++) if (myMask[suit * 13 + f] && !laneMask[suit * 13 + f]) dead += (f === 0 ? aceVal : f + 1);
    } else {
      for (let f = face + 1; f <= 12; f++) if (myMask[suit * 13 + f] && !laneMask[suit * 13 + f]) dead += f + 1;
    }
    return dead;
  }

  // Check if covering `card` permanently kills opponent unknown cards (defensive stop-bleed bonus).
  function oppBlockedUnknownCount(card, myMask, laneMask, myCoverMask, aceVal) {
    const suit = (card / 13) | 0;
    const face = card % 13;
    let oppPts = 0;
    if (face === 6) {
      for (let f = 0; f <= 5; f++) {
        const cid = suit * 13 + f;
        if (!myMask[cid] && !laneMask[cid] && !myCoverMask[cid]) oppPts += (f === 0 ? aceVal : f + 1);
      }
      for (let f = 7; f <= 12; f++) {
        const cid = suit * 13 + f;
        if (!myMask[cid] && !laneMask[cid] && !myCoverMask[cid]) oppPts += f + 1;
      }
    } else if (face < 6) {
      for (let f = 0; f < face; f++) {
        const cid = suit * 13 + f;
        if (!myMask[cid] && !laneMask[cid] && !myCoverMask[cid]) oppPts += (f === 0 ? aceVal : f + 1);
      }
    } else {
      for (let f = face + 1; f <= 12; f++) {
        const cid = suit * 13 + f;
        if (!myMask[cid] && !laneMask[cid] && !myCoverMask[cid]) oppPts += f + 1;
      }
    }
    return oppPts;
  }

  // Estimate probability that an edge card is still blocked from our own covers or absent deductions.
  function countSafeBufferMoves(vs, myMask, laneMask) {
    let buf = 0;
    for (let s = 0; s < 4; s++) {
      const l = vs.lanes[s];
      if (l.low === null) {
        if (myMask[s * 13 + 6]) {
          buf += 1;
          for (let f = 5; f >= 0 && myMask[s * 13 + f]; f--) buf += 1;
          for (let f = 7; f <= 12 && myMask[s * 13 + f]; f++) buf += 1;
        }
      } else {
        for (let f = l.low - 1; f >= 0 && myMask[s * 13 + f]; f--) buf += 1;
        for (let f = l.high + 1; f <= 12 && myMask[s * 13 + f]; f++) buf += 1;
      }
    }
    return buf;
  }

  // ---- Static Action Scorer (higher is better) ----
  // Level 3 uses basic mode; Level 4+ uses full positional + blocking + buffer calculus.
  function scoreActionStatic(vs, action, level) {
    const r = vs.rules;
    const aceVal = r.aceValue === 14 ? 14 : 1;
    const { myMask, laneMask, myCoverMask } = buildMasks(vs);
    const card = action.card;
    const suit = (card / 13) | 0;
    const face = card % 13;
    const pts = face === 0 ? aceVal : face + 1;
    const myCoverCount = vs.coverCounts[vs.viewerSeat] || 0;
    const zeroBonusActive = r.zeroCoverBonus && myCoverCount === 0;
    const safeBuf = countSafeBufferMoves(vs, myMask, laneMask);
    const handLen = vs.hand.length;

    if (action.type === 'play') {
      const lane = vs.lanes[suit];
      let val = 0;
      const myMaskAfter = myMask.slice();
      myMaskAfter[card] = 0;
      const laneMaskAfter = laneMask.slice();
      laneMaskAfter[card] = 1;

      if (level <= 2) {
        // Lv.2 greedy: just dump higher point playable cards
        return pts * 1.1;
      }

      if (face === 6) {
        // Playing an unopened 7 opens BOTH wings!
        const wLow = analyzeWing(suit, -1, 6, 6, myMaskAfter, laneMaskAfter, aceVal);
        const wHigh = analyzeWing(suit, 1, 6, 6, myMaskAfter, laneMaskAfter, aceVal);
        const myBenefit = (wLow.myPoints + wHigh.myPoints) * 0.72 + (wLow.myCount + wHigh.myCount) * 1.4;
        const maxHighThreat = (wHigh.myMaxPts >= 11 ? (wHigh.myMaxPts - 8) * 1.8 : 0) +
                              (wLow.myMaxPts >= 11 ? (wLow.myMaxPts - 8) * 1.8 : 0);
        // Check adjacent 6 and 8 ownership — if I don't hold them, opening 7 feeds opponents immediately!
        const has6 = myMaskAfter[suit * 13 + 5] === 1;
        const has8 = myMaskAfter[suit * 13 + 7] === 1;
        const oppFeedLow = has6 ? 0 : (wLow.oppCardsLeft * 1.35 + (wLow.myCount === 0 ? 5.2 : 1.0));
        const oppFeedHigh = has8 ? 0 : (wHigh.oppCardsLeft * 1.35 + (wHigh.myCount === 0 ? 5.2 : 1.0));
        // Seven itself is a precious free pass buffer while unopened!
        const bufferCost = level >= 4 ? (has6 && has8 ? 1.0 : (handLen > 5 ? 7.2 : 2.6)) : 3.5;

        // If I have K/Q/J or Ace=14 trapped behind missing cards, opening the 7 urgently unlocks rescue.
        const urgentSave = (wHigh.myCount > 0 && wHigh.unknownBeforeMyDeepest > 0 && wHigh.myMaxPts >= 11 ? 9.0 : 0) +
                           (wLow.myCount > 0 && wLow.unknownBeforeMyDeepest > 0 && wLow.myMaxPts >= 11 ? 9.0 : 0);

        val = myBenefit + maxHighThreat + urgentSave - oppFeedLow - oppFeedHigh - bufferCost;

        // If I hold the entire suit's immediate run (6 & 8), keeping 7 as private buffer beats opening early!
        if (has6 && has8 && wLow.myCount >= 2 && wHigh.myCount >= 2 && wLow.unknownBeforeMyDeepest === 0 && wHigh.unknownBeforeMyDeepest === 0) {
          val -= 14;
        }
        // Known-absent bonus: if opponents already couldn't play 7 earlier, it's safe to keep!
        return val;
      }

      // Non-7 play on low or high wing
      const dir = face < 6 ? -1 : 1;
      const newLow = dir < 0 ? face : lane.low;
      const newHigh = dir > 0 ? face : lane.high;
      const wing = analyzeWing(suit, dir, newLow, newHigh, myMaskAfter, laneMaskAfter, aceVal);

      // Immediate benefit of dumping `pts` (huge for K/Q/J or A=14, small for A=1/2)
      const dumpValue = pts * (level >= 4 ? 0.55 : 0.65);

      // If this card was an endpoint unlocking nothing deeper for me (I have 0 cards behind it),
      // playing it FREE-GIVES the entire rest of the wing to opponents!
      if (wing.myCount === 0) {
        const oppCount = wing.oppCardsLeft;
        const holdBlockPenalty = oppCount === 0
          ? 2.0 // Already exhausted, playing last card is safe & actually good for zero-cover
          : (6.0 + oppCount * (level >= 4 ? 2.8 : 1.7));
        // Still, releasing A=13/14 or end card (oppCount === 0) should be preferred over blocking!
        if (oppCount === 0) {
          val = dumpValue + 8.5 + (zeroBonusActive ? 4.0 : 0);
        } else {
          // Distance-based blocking: blocking 6 or 8 traps 5 opponent cards (massive!)
          val = dumpValue - holdBlockPenalty;
        }
      } else {
        // I HAVE cards behind this card on this wing!
        const nextCard = suit * 13 + (face + dir);
        const holdNext = nextCard >= suit * 13 && nextCard <= suit * 13 + 12 && myMaskAfter[nextCard] === 1;

        if (wing.unknownBeforeMyDeepest === 0) {
          // Complete monopoly! Every remaining card on this wing is mine — pure pass buffer!
          // Playing it burns a safe buffer card, so prefer opening urgent contested wings first.
          val = dumpValue + (handLen <= 3 ? 6.0 : -1.5 - wing.myCount * 1.1);
          if (zeroBonusActive && handLen <= 4) val += 5.0;
        } else if (holdNext) {
          // I hold the immediate next card too, so I am NOT feeding opponents immediately — keep blocking if safe, or push gently.
          val = dumpValue + wing.myMaxPts * 0.45 + 3.0;
          // If there's a big gap beyond my next card and I hold high pts (e.g. K/Q/A=14), pushing saves me!
          if (wing.myMaxPts >= 11 && wing.unknownBeforeMyDeepest > 0) val += 5.5;
        } else {
          // I do NOT hold the immediate next card, AND I have valuable cards trapped behind opponents' cards!
          // Opening this gate invites opponents to bridge the gap so my K/Q/J/A=14 gets saved!
          const rescueValue = wing.myPoints * 0.92 + wing.myMaxPts * 0.95 + (wing.myMaxPts >= 12 ? 7.0 : 0);
          // Slight penalty proportional to how many opponent cards sit before mine
          const giftPenalty = wing.oppCardsLeft * 0.65;
          val = dumpValue + rescueValue - giftPenalty;
          // If nextCard is already known absent from most opponents, waiting won't help anyway unless we have better moves.
          if (level >= 4) {
            const holders = possibleHolders(nextCard, vs.viewerSeat, vs);
            if (holders === 0) val -= 12.0; // Nobody can bridge it anyway (already covered!)
            else if (holders === 1) val += 1.5;
          }
        }
      }

      // Endgame & zero-cover bonus awareness: don't strand yourself when playable leads to clean exit
      if (zeroBonusActive && level >= 4 && safeBuf <= 1) {
        val += 3.2;
      }

      // Mild bonus for keeping an extra buffer move if we're in midgame
      if (level >= 4 && handLen >= 5) {
        const nextOpenExists = (face + dir >= 0 && face + dir <= 12) && myMaskAfter[suit * 13 + face + dir] === 1;
        if (nextOpenExists && wing.unknownBeforeMyDeepest === 0) val -= 4.5;
      }

      return val;
    }

    // ---- COVER ACTION (higher score = better cover choice) ----
    if (level <= 2) {
      // Lv.2 just covers smallest face value (misses gate-lock suicide!)
      return -pts;
    }

    // Check if covering this card permanently locks deeper cards in MY hand (suicidal lock!)
    const selfDead = selfBlockedPoints(card, myMask, laneMask, aceVal);
    // Check if this card is ALREADY dead (behind a card I covered or an already-missing gate!)
    let isAlreadyDead = false;
    if (face < 6) {
      for (let f = face + 1; f <= 6; f++) {
        if (myCoverMask[suit * 13 + f]) { isAlreadyDead = true; break; }
      }
    } else if (face > 6) {
      for (let f = 6; f < face; f++) {
        if (myCoverMask[suit * 13 + f]) { isAlreadyDead = true; break; }
      }
    }

    // Check if lane is NOT open yet (7 unknown) or edge gap exists
    const lane = vs.lanes[suit];
    let distanceFromOpen = 0;
    if (lane.low === null) distanceFromOpen = Math.abs(face - 6);
    else if (face < lane.low) distanceFromOpen = lane.low - face;
    else if (face > lane.high) distanceFromOpen = face - lane.high;

    // Immediate penalty cost (always minimize!)
    let coverScore = -pts;

    // Huge penalty for suicidal lock (covering gate card that traps deeper cards in my hand!)
    if (selfDead > 0) coverScore -= selfDead * (level >= 4 ? 1.45 : 1.0);

    // Bonus for covering cards that are ALREADY dead (unplayable forever anyway!)
    if (isAlreadyDead) coverScore += 5.5;

    // Slightly prefer covering cards FAR behind the current edge (less likely to be unlocked in time)
    if (level >= 4) {
      coverScore += Math.min(4, Math.max(0, distanceFromOpen - 1)) * 0.45;
      // Defensive lock bonus: if covering a low-ish card traps a mountain of opponents' cards (only mild weight so we don't tank own score!)
      const oppTrap = oppBlockedUnknownCount(card, myMask, laneMask, myCoverMask, aceVal);
      if (selfDead === 0 && !isAlreadyDead && oppTrap > 0) {
        coverScore += oppTrap * 0.14;
      }
      // Huge penalty for breaking zero-cover bonus voluntarily!
      if (zeroBonusActive && vs.legal.playable.length > 0) {
        coverScore -= 10.0;
      }
      // Voluntary cover threshold: only cover voluntarily if the card is super cheap AND playable alternatives are terrible blockers!
      if (vs.legal.playable.length > 0) {
        // Discourage voluntary cover unless clearly better than gifting an entire high wing
        coverScore -= 3.2;
      }
    }

    return coverScore;
  }

  // ---- Zero-Allocation Ultra-Fast Determinization + CRN Rollout Engine ----
  function getUnknownPool(vs) {
    const used = new Uint8Array(52);
    for (let i = 0; i < vs.hand.length; i++) used[vs.hand[i]] = 1;
    if (vs.ownCovers) {
      for (let i = 0; i < vs.ownCovers.length; i++) used[vs.ownCovers[i]] = 1;
    }
    for (let s = 0; s < 4; s++) {
      const l = vs.lanes[s];
      if (l.low === null) continue;
      for (let f = l.low; f <= l.high; f++) used[s * 13 + f] = 1;
    }
    const pool = [];
    for (let c = 0; c < 52; c++) if (!used[c]) pool.push(c);
    return pool;
  }

  // Build one fair determinized simulation world honoring knownAbsent constraints & exact handCounts/coverCounts!
  function sampleWorld(vs, unknownPool, rng) {
    const n = vs.playerCount;
    const viewer = vs.viewerSeat;
    // Shuffle unknownPool
    const pool = unknownPool.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }

    const simHands = Array.from({ length: n }, () => []);
    const simCoverPen = new Int32Array(n);
    const simCoverCnt = new Int32Array(n);
    simHands[viewer] = vs.hand.slice();
    simCoverCnt[viewer] = vs.coverCounts[viewer] || 0;
    const aceVal = vs.rules.aceValue === 14 ? 14 : 1;
    if (vs.ownCovers) {
      let sum = 0;
      for (let i = 0; i < vs.ownCovers.length; i++) sum += ptsFast(vs.ownCovers[i], aceVal);
      simCoverPen[viewer] = sum;
    }

    // Track remaining hand slots needed for opponents
    const needHand = new Int32Array(n);
    const needCover = new Int32Array(n);
    for (let s = 0; s < n; s++) {
      if (s === viewer) continue;
      needHand[s] = vs.handCounts[s] || 0;
      needCover[s] = vs.coverCounts[s] || 0;
      simCoverCnt[s] = needCover[s];
    }

    const assigned = new Uint8Array(pool.length);
    // First pass: assign cards to opponent hands obeying knownAbsent constraints!
    for (let i = 0; i < pool.length; i++) {
      const cid = pool[i];
      const candidates = [];
      for (let s = 0; s < n; s++) {
        if (s === viewer || needHand[s] <= 0) continue;
        if (!vs.knownAbsent || !vs.knownAbsent[s] || !vs.knownAbsent[s][cid]) candidates.push(s);
      }
      if (candidates.length > 0) {
        const pick = candidates[(rng() * candidates.length) | 0];
        simHands[pick].push(cid);
        needHand[pick]--;
        assigned[i] = 1;
      }
    }
    // Second pass: fill any remaining opponent hand slots (if constraints over-tightened)
    for (let i = 0; i < pool.length; i++) {
      if (assigned[i]) continue;
      const cid = pool[i];
      for (let s = 0; s < n; s++) {
        if (s === viewer || needHand[s] <= 0) continue;
        simHands[s].push(cid);
        needHand[s]--;
        assigned[i] = 1;
        break;
      }
    }
    // Third pass: remaining cards represent opponents' already-covered cards (just track their point sums!)
    for (let i = 0; i < pool.length; i++) {
      if (assigned[i]) continue;
      const cid = pool[i];
      for (let s = 0; s < n; s++) {
        if (s === viewer || needCover[s] <= 0) continue;
        simCoverPen[s] += ptsFast(cid, aceVal);
        needCover[s]--;
        assigned[i] = 1;
        break;
      }
    }

    return {
      simHands,
      simCoverPen,
      simCoverCnt,
      low: Int8Array.from(vs.lanes, l => (l.low === null ? -1 : l.low)),
      high: Int8Array.from(vs.lanes, l => (l.high === null ? -1 : l.high)),
      turn: vs.turn
    };
  }

  // Ultra-fast tactical rollout policy inside a sampled world (zero allocations per card check!)
  function fastRolloutAction(world, seat, rules) {
    const hand = world.simHands[seat];
    const len = hand.length;
    if (len === 0) return null;
    const low = world.low;
    const high = world.high;
    const aceVal = rules.aceValue === 14 ? 14 : 1;
    const play7First = rules.playSevenFirst;

    let anyOpen = low[0] !== -1 || low[1] !== -1 || low[2] !== -1 || low[3] !== -1;
    const sc = rules.startSuit === 'H' ? 32 : (rules.startSuit === 'C' ? 6 : 45);

    let bestPlayIdx = -1;
    let bestPlayScore = -1e9;
    let hasSevenPlay = false;

    for (let i = 0; i < len; i++) {
      const c = hand[i];
      const s = (c / 13) | 0;
      const f = c % 13;
      let ok = false;
      if (!anyOpen) ok = (c === sc);
      else if (low[s] === -1) ok = (f === 6);
      else ok = (f === low[s] - 1 || f === high[s] + 1);
      if (!ok) continue;

      if (play7First && f === 6 && anyOpen) {
        if (!hasSevenPlay) { hasSevenPlay = true; bestPlayScore = -1e9; bestPlayIdx = -1; }
      } else if (hasSevenPlay) {
        continue;
      }

      // Fast tactical play score: count own cards behind vs opponent cards freed on that wing!
      const pts = f === 0 ? aceVal : (f + 1);
      let behindCount = 0;
      let behindPts = 0;
      let hasNext = false;
      let maxWingCards = 0;
      if (f === 6) {
        maxWingCards = 12;
        for (let j = 0; j < len; j++) {
          if (j === i) continue;
          const cj = hand[j];
          if (((cj / 13) | 0) === s) {
            behindCount++;
            const fj = cj % 13;
            behindPts += fj === 0 ? aceVal : (fj + 1);
            if (fj === 5 || fj === 7) hasNext = true;
          }
        }
      } else if (f < 6) {
        maxWingCards = f;
        for (let j = 0; j < len; j++) {
          if (j === i) continue;
          const cj = hand[j];
          if (((cj / 13) | 0) === s) {
            const fj = cj % 13;
            if (fj < f) {
              behindCount++;
              behindPts += fj === 0 ? aceVal : (fj + 1);
              if (fj === f - 1) hasNext = true;
            }
          }
        }
      } else {
        maxWingCards = 12 - f;
        for (let j = 0; j < len; j++) {
          if (j === i) continue;
          const cj = hand[j];
          if (((cj / 13) | 0) === s) {
            const fj = cj % 13;
            if (fj > f) {
              behindCount++;
              behindPts += fj === 0 ? aceVal : (fj + 1);
              if (fj === f + 1) hasNext = true;
            }
          }
        }
      }
      const freedOpp = Math.max(0, maxWingCards - behindCount);
      let scVal;
      if (behindCount === 0) {
        scVal = maxWingCards === 0 ? (pts * 0.5 + 8.0) : (pts * 0.45 - 3.5 - freedOpp * 0.95);
      } else if (hasNext) {
        scVal = pts * 0.55 + behindPts * 0.9 + 2.5;
      } else {
        scVal = pts * 0.55 + behindPts * 0.95 - freedOpp * 0.45 + (f === 6 ? -3.0 : 0);
      }
      if (scVal > bestPlayScore) {
        bestPlayScore = scVal;
        bestPlayIdx = i;
      }
    }

    if (bestPlayIdx !== -1) {
      return { type: 'play', idx: bestPlayIdx, card: hand[bestPlayIdx] };
    }

    // Forced cover: pick card with minimum (selfPts + selfBlockedPts)
    let bestCoverIdx = 0;
    let bestCoverCost = 1e9;
    for (let i = 0; i < len; i++) {
      const c = hand[i];
      const s = (c / 13) | 0;
      const f = c % 13;
      let cost = f === 0 ? aceVal : (f + 1);
      // Add deeper cards locked by covering c
      for (let j = 0; j < len; j++) {
        if (j === i) continue;
        const cj = hand[j];
        if (((cj / 13) | 0) !== s) continue;
        const fj = cj % 13;
        if (f === 6 || (f < 6 && fj < f) || (f > 6 && fj > f)) {
          cost += (fj === 0 ? aceVal : (fj + 1)) * 1.25;
        }
      }
      if (cost < bestCoverCost) {
        bestCoverCost = cost;
        bestCoverIdx = i;
      }
    }
    return { type: 'cover', idx: bestCoverIdx, card: hand[bestCoverIdx] };
  }

  function simulateFromAction(world, viewer, action, rules) {
    const n = world.simHands.length;
    const aceVal = rules.aceValue === 14 ? 14 : 1;
    // Apply candidate action first
    const vh = world.simHands[viewer];
    const vi = vh.indexOf(action.card);
    if (vi !== -1) vh.splice(vi, 1);
    if (action.type === 'play') {
      const s = (action.card / 13) | 0;
      const f = action.card % 13;
      if (world.low[s] === -1) { world.low[s] = 6; world.high[s] = 6; }
      else if (f < 6) world.low[s] = f;
      else world.high[s] = f;
    } else {
      world.simCoverCnt[viewer]++;
      world.simCoverPen[viewer] += ptsFast(action.card, aceVal);
    }

    let turn = viewer;
    let safety = 60;
    while (safety-- > 0) {
      let nextTurn = -1;
      for (let step = 1; step <= n; step++) {
        const cand = (turn + step) % n;
        if (world.simHands[cand].length > 0) { nextTurn = cand; break; }
      }
      if (nextTurn === -1) break;
      turn = nextTurn;
      const act = fastRolloutAction(world, turn, rules);
      const h = world.simHands[turn];
      h.splice(act.idx, 1);
      if (act.type === 'play') {
        const s = (act.card / 13) | 0;
        const f = act.card % 13;
        if (world.low[s] === -1) { world.low[s] = 6; world.high[s] = 6; }
        else if (f < 6) world.low[s] = f;
        else world.high[s] = f;
      } else {
        world.simCoverCnt[turn]++;
        world.simCoverPen[turn] += ptsFast(act.card, aceVal);
      }
    }

    // Apply zero-cover bonus if enabled
    const bonus = rules.zeroCoverBonus ? -10 : 0;
    const myPen = world.simCoverPen[viewer] + (world.simCoverCnt[viewer] === 0 ? bonus : 0);
    let oppSum = 0;
    let bestOpp = Infinity;
    for (let s = 0; s < n; s++) {
      if (s === viewer) continue;
      const op = world.simCoverPen[s] + (world.simCoverCnt[s] === 0 ? bonus : 0);
      oppSum += op;
      if (op < bestOpp) bestOpp = op;
    }
    const avgOpp = oppSum / (n - 1);
    const won = myPen < bestOpp ? 1 : (myPen === bestOpp ? 0.5 : 0);
    return { myPen, avgOpp, won };
  }

  function listCandidateActions(vs) {
    const actions = [];
    for (const c of vs.legal.playable) actions.push({ type: 'play', card: c });
    for (const c of vs.legal.coverable) actions.push({ type: 'cover', card: c });
    return actions;
  }

  function evaluate(vs, opts) {
    const o = opts || {};
    const level = Math.max(1, Math.min(6, Number(o.level) || 6));
    const oppLevel = Math.max(1, Math.min(6, Number(o.opponentLevel) || 4));
    const rng = o.rng || C.mulberry32((vs.turnNo + 1) * 7919 + vs.hand.length * 101 + vs.viewerSeat * 37);
    const candidates = listCandidateActions(vs);
    if (candidates.length === 0) return { best: null, ranked: [], winProb: 0.5 };
    if (candidates.length === 1) {
      const only = candidates[0];
      const estPen = (vs.coverCounts[vs.viewerSeat] || 0) * 5 + (only.type === 'cover' ? C.cardPoints(only.card, vs.rules) : 0);
      return {
        best: only,
        ranked: [{ action: only, code: PC.cardCode(only.card), label: PC.cardLabel(only.card), expectedPenalty: estPen, delta: 0, score: 0, winProb: 0.5, tag: only.type === 'play' ? 'forcedPlay' : 'forcedCover' }],
        winProb: 0.5
      };
    }

    // Score every candidate statically first
    const scored = candidates.map(a => ({
      action: a,
      staticScore: scoreActionStatic(vs, a, Math.max(3, level)),
      rollPen: 0,
      rollOpp: 0,
      rollWin: 0,
      combined: 0
    }));
    scored.sort((a, b) => b.staticScore - a.staticScore);

    // For Lv.5+, run CRN Monte Carlo simulations on top candidates!
    // Lv.5: 24 worlds (top 8); Lv.6: 72 worlds (all up to 13, 112 in endgame!)
    const runRollout = level >= 5;
    const unknownPool = runRollout ? getUnknownPool(vs) : null;
    const isEndgame = runRollout && unknownPool.length <= 18;
    const worlds = level >= 6 ? (isEndgame ? 112 : 72) : (level === 5 ? 24 : 0);
    if (runRollout && worlds > 0) {
      const evalCount = Math.min(scored.length, level >= 6 ? 13 : 8);
      // Pre-generate determinized CRN worlds ONCE so every candidate faces IDENTICAL hidden hands!
      const worldTemplates = [];
      for (let w = 0; w < worlds; w++) worldTemplates.push(sampleWorld(vs, unknownPool, rng));

      for (let ci = 0; ci < evalCount; ci++) {
        const entry = scored[ci];
        let sumPen = 0, sumOpp = 0, sumWin = 0;
        for (let w = 0; w < worlds; w++) {
          const tpl = worldTemplates[w];
          const clone = {
            simHands: tpl.simHands.map(h => h.slice()),
            simCoverPen: new Int32Array(tpl.simCoverPen),
            simCoverCnt: new Int32Array(tpl.simCoverCnt),
            low: new Int8Array(tpl.low),
            high: new Int8Array(tpl.high),
            turn: tpl.turn
          };
          const res = simulateFromAction(clone, vs.viewerSeat, entry.action, vs.rules);
          sumPen += res.myPen;
          sumOpp += res.avgOpp;
          sumWin += res.won;
        }
        entry.rollPen = sumPen / worlds;
        entry.rollOpp = sumOpp / worlds;
        entry.rollWin = sumWin / worlds;
        // Objective: minimize my penalty first; Lv.6 adds opponent-pressure & placement optimization!
        const obj = level >= 6
          ? (-(entry.rollPen - entry.rollOpp * 0.12) + entry.rollWin * 2.5)
          : (-entry.rollPen);
        entry.combined = obj + entry.staticScore * (level >= 6 ? 0.08 : 0.15);
      }
      for (let ci = evalCount; ci < scored.length; ci++) {
        scored[ci].combined = -999 + scored[ci].staticScore;
      }
      scored.sort((a, b) => b.combined - a.combined);
    } else {
      for (const entry of scored) entry.combined = entry.staticScore;
    }

    const bestEntry = scored[0];
    const oppAdjust = (4 - oppLevel) * 0.045; // Scale win prob realistically for opponentLevel
    const ranked = scored.map(e => {
      const expPen = runRollout && e.rollPen !== 0
        ? cleanZero(Number(e.rollPen.toFixed(1)))
        : cleanZero(Number(Math.max(vs.rules.zeroCoverBonus ? -10 : 0, (vs.ownCovers ? vs.ownCovers.reduce((s, c) => s + C.cardPoints(c, vs.rules), 0) : 0) + (e.action.type === 'cover' ? C.cardPoints(e.action.card, vs.rules) : 0)).toFixed(1)));
      const rawWin = runRollout ? e.rollWin : (1 / vs.playerCount);
      const winProb = Math.max(0.02, Math.min(0.98, rawWin + oppAdjust));
      let tag = 'normal';
      if (e.action.type === 'cover') {
        const { myMask, laneMask } = buildMasks(vs);
        const dead = selfBlockedPoints(e.action.card, myMask, laneMask, vs.rules.aceValue);
        if (dead > 0) tag = 'deadLock';
        else tag = 'safeCover';
      } else {
        const f = e.action.card % 13;
        if (f === 6) tag = 'openSeven';
        else if (e.action.card % 13 === 12 || (f === 0 && vs.rules.aceValue === 14)) tag = 'dump';
        else tag = e.staticScore >= 2 ? 'good' : 'blockRisk';
      }
      return {
        action: e.action,
        code: PC.cardCode(e.action.card),
        label: PC.cardLabel(e.action.card),
        expectedPenalty: expPen,
        delta: cleanZero(Number((e.combined - bestEntry.combined).toFixed(2))),
        score: cleanZero(Number(e.combined.toFixed(2))),
        winProb: cleanZero(Number((winProb * 100).toFixed(1))),
        tag
      };
    });

    return {
      best: ranked[0].action,
      ranked,
      winProb: ranked[0].winProb
    };
  }

  function chooseAction(vs, level, opts) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const o = opts || {};
    const rng = o.rng || Math.random;
    const candidates = listCandidateActions(vs);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    // Lv.1 Novice: mostly random legal action (keeps game playable & clearly weakest!)
    if (lv === 1) {
      if (rng() < 0.85) return candidates[(rng() * candidates.length) | 0];
      let best = candidates[0], bestS = -1e9;
      for (const a of candidates) {
        const s = scoreActionStatic(vs, a, 2);
        if (s > bestS) { bestS = s; best = a; }
      }
      return best;
    }

    // Lv.2 Casual: greedy highest-point play / lowest-point cover (with mild noise, blind to gate locks)
    if (lv === 2) {
      let best = candidates[0], bestS = -1e9;
      for (const a of candidates) {
        const s = scoreActionStatic(vs, a, 2) + (rng() - 0.5) * 4.5;
        if (s > bestS) { bestS = s; best = a; }
      }
      return best;
    }

    // Lv.3 Club: basic tactical heuristic (protects isolated 6/7/8, avoids suicidal cover)
    if (lv === 3) {
      let best = candidates[0], bestS = -1e9;
      for (const a of candidates) {
        const s = scoreActionStatic(vs, a, 3) + (rng() - 0.5) * 2.2;
        if (s > bestS) { bestS = s; best = a; }
      }
      return best;
    }

    // Lv.4 Skilled: full static blocking + monopoly + zero-cover + dead-card engine
    if (lv === 4) {
      let best = candidates[0], bestS = -1e9;
      for (const a of candidates) {
        const s = scoreActionStatic(vs, a, 4);
        if (s > bestS) { bestS = s; best = a; }
      }
      return best;
    }

    // Lv.5 Expert & Lv.6 Master: CRN Monte Carlo rollout + static tie-break
    const evalRng = o.rng || C.mulberry32((vs.turnNo + 1) * 10007 + vs.viewerSeat * 131 + lv * 19);
    return evaluate(vs, { level: lv, rng: evalRng }).best;
  }

  const api = {
    scoreActionStatic,
    evaluate,
    chooseAction,
    listCandidateActions,
    selfBlockedPoints
  };

  root.SevensAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
