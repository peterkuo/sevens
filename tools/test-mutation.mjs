// Gate 4: Targeted P0/P1 Mutation Testing in isolated temp directory (target: 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const FILES = ['poker-cards.js', 'mental-poker.js', 'p2p-net.js', 'sevens-core.js', 'sevens-ai.js'];
const TESTS = ['tools/test-differential.mjs', 'tools/test-properties.mjs', 'tools/test-crypto-p2p.mjs'];

const MUTANTS = [
  { id: 'M01_first_move_start_card', file: 'sevens-core.js', from: 'return cardId === openingCard;', to: 'return true;' },
  { id: 'M02_lane_edge_check', file: 'sevens-core.js', from: 'return f === lane.low - 1 || f === lane.high + 1;', to: 'return f !== 6;' },
  { id: 'M03_unopened_seven_only', file: 'sevens-core.js', from: 'if (lane.low === null) return f === 6;', to: 'if (lane.low === null) return true;' },
  { id: 'M04_play_seven_first', file: 'sevens-core.js', from: 'const sevens = r.playSevenFirst ? rawPlayable.filter(c => c % 13 === 6) : [];', to: 'const sevens = [];' },
  { id: 'M05_voluntary_cover_off', file: 'sevens-core.js', from: 'const coverable = (forcedCover || (r.allowVoluntaryCover && !forcedSeven)) ? hand.slice() : [];', to: 'const coverable = forcedCover ? hand.slice() : [];' },
  { id: 'M06_ace_14_value', file: 'sevens-core.js', from: 'if (f === 0) return normalizeRules(rules).aceValue === 14 ? 14 : 1;', to: 'if (f === 0) return 1;' },
  { id: 'M07_zero_cover_bonus', file: 'sevens-core.js', from: 'const bonus = (rules.zeroCoverBonus && coveredCards.length === 0) ? -10 : 0;', to: 'const bonus = 0;' },
  { id: 'M08_known_absent_guard', file: 'sevens-core.js', from: 'const wasForcedCover = action.type === \'cover\' && !state.rules.allowVoluntaryCover;', to: 'const wasForcedCover = false;' },
  { id: 'M09_conservation_check', file: 'sevens-core.js', from: 'if (seen.size !== 52) return false;', to: 'if (seen.size < 0) return false;' },
  { id: 'M10_ai_vision_isolation', file: 'sevens-core.js', from: 'return { turnNo: m.turnNo, seat: m.seat, type: \'cover\', coverIndex: m.coverIndex };', to: 'return { turnNo: m.turnNo, seat: m.seat, type: \'cover\', card: m.card, coverIndex: m.coverIndex };' },
  { id: 'M11_cover_integrity_swap', file: 'sevens-core.js', from: 'if (dealt[i] !== combined[i]) {', to: 'if (false && dealt[i] !== combined[i]) {' },
  { id: 'M12_spec_cover_strip', file: 'p2p-net.js', from: "if ((msg.type === 'game_action' || msg.type === 'game_cover') && msg.action === 'cover') {", to: 'if (false) {' }
];

let killed = 0;
const survived = [];

for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), 'svn-mut-'));
  try {
    for (const f of FILES) copyFileSync(join(root, f), join(dir, f));
    mkdirSync(join(dir, 'tools'), { recursive: true });
    for (const t of TESTS) copyFileSync(join(root, t), join(dir, t));
    const target = join(dir, m.file);
    const orig = readFileSync(target, 'utf8');
    assert.ok(orig.includes(m.from), `Mutant anchor not found: ${m.id}`);
    writeFileSync(target, orig.replace(m.from, m.to));

    let failed = false;
    for (const t of TESTS) {
      try {
        execFileSync(process.execPath, [t], { cwd: dir, stdio: 'pipe', timeout: 25000 });
      } catch {
        failed = true;
        break;
      }
    }
    if (failed) killed++;
    else survived.push(m.id);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

assert.equal(survived.length, 0, 'Mutants survived: ' + survived.join(', '));
console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
