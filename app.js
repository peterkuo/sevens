/*
 * Sevens Classic (排七) — Main Application Controller
 * Features: 3–4P dynamic seats, Human+AI mix, Pass & Play anti-peek curtain,
 * Mental Poker SRA P2P with hidden-cover count-only broadcast & showdown integrity check,
 * 4x13 Tracker centered on 7, Real-time "◎ Eval", 10 Tactical Puzzles, SEVENS-RECORD v1 I/O,
 * Standalone Share+QR, 18 languages, Safe browser storage wrapper, and fatal escape hatch.
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const C = window.SevensCore;
  const AI = window.SevensAI;
  const PC = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.SevensP2P;
  const { LANG_NAMES, messages, detectLanguage } = window.SevensLocales;

  const STORE_KEY = 'sevens:v1:state';
  const LANG_KEY = 'sevens:v1:lang';
  const SCHEMA_VER = 1;
  const SUIT_ORDER = [3, 2, 1, 0]; // ♠ ♥ ♦ ♣ top-to-bottom on board & tracker

  // ---- Safe browser storage wrapper ----
  function readStore(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }
  function writeStore(key, val) {
    try { window.localStorage.setItem(key, val); } catch { /* quota or private mode */ }
  }
  function removeStore(key) {
    try { window.localStorage.removeItem(key); } catch { /* ignore */ }
  }

  function loadPrefs() {
    const def = {
      schemaVersion: SCHEMA_VER,
      level: 4,
      felt: 'pine',
      shellTheme: 'warm',
      shellCustomColor: '#e6dfd3',
      sideWidth: 344,
      fourColor: false,
      sortMode: 'suit',
      rules: Object.assign({}, C.DEFAULT_RULES),
      soloStats: { rounds: 0, penalties: [0, 0, 0, 0] },
      multiStats: { rounds: 0, penalties: [0, 0, 0, 0] }
    };
    const raw = readStore(STORE_KEY);
    if (!raw) return def;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return def;
      return {
        schemaVersion: SCHEMA_VER,
        level: Math.max(1, Math.min(6, Number(parsed.level) || 4)),
        felt: ['pine', 'linen', 'navy', 'dark'].includes(parsed.felt) ? parsed.felt : 'pine',
        shellTheme: ['warm', 'parchment', 'moss', 'stone', 'pineDark', 'walnut', 'custom'].includes(parsed.shellTheme) ? parsed.shellTheme : 'warm',
        shellCustomColor: typeof parsed.shellCustomColor === 'string' ? parsed.shellCustomColor : '#e6dfd3',
        sideWidth: Math.max(300, Math.min(640, Math.round(Number(parsed.sideWidth) || 344))),
        fourColor: Boolean(parsed.fourColor),
        sortMode: parsed.sortMode === 'rank' ? 'rank' : 'suit',
        rules: C.normalizeRules(parsed.rules),
        soloStats: {
          rounds: Number(parsed.soloStats?.rounds) || 0,
          penalties: Array.isArray(parsed.soloStats?.penalties) ? [0, 1, 2, 3].map(i => Number(parsed.soloStats.penalties[i]) || 0) : [0, 0, 0, 0]
        },
        multiStats: {
          rounds: Number(parsed.multiStats?.rounds) || 0,
          penalties: Array.isArray(parsed.multiStats?.penalties) ? [0, 1, 2, 3].map(i => Number(parsed.multiStats.penalties[i]) || 0) : [0, 0, 0, 0]
        }
      };
    } catch {
      return def;
    }
  }

  const prefs = loadPrefs();
  function savePrefs() { writeStore(STORE_KEY, JSON.stringify(prefs)); }

  // ---- Language ----
  function resolveLang() {
    const qLang = new URLSearchParams(location.search).get('lang');
    if (qLang && messages[qLang]) return qLang;
    const saved = readStore(LANG_KEY);
    if (saved && messages[saved]) return saved;
    const list = (navigator.languages && navigator.languages.length) ? [navigator.languages[0]] : [];
    return detectLanguage(list, navigator.language);
  }

  let currentLang = resolveLang();
  const T = key => (messages[currentLang] && messages[currentLang][key]) || messages.en[key] || key;
  const fmt = (key, vars) => {
    let s = T(key);
    for (const [k, v] of Object.entries(vars || {})) s = s.replaceAll('{' + k + '}', String(v));
    return s;
  };

  // ---- Global Game State ----
  let mode = 'solo'; // 'solo' | 'local' | 'p2p' | 'spectate' | 'puzzle'
  let seatTypes = ['human', 'ai', 'ai', 'ai']; // 'human' | 'ai' | 'remote'
  let seatLevels = [4, 4, 4, 4];
  let assistPolicy = 'off'; // 'off' | 'all' | 'seat0'
  let evalOn = false;
  let state = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCard = null;
  let hintedCard = null;
  let aiTimer = null;
  let curtainPending = false;
  let lastRevealedSeat = -1;
  let activePuzzle = null;
  let cryptoVerified = false;
  let currentRoom = '';
  let transport = null;
  let mySeat = 0;
  let isHostP2P = false;
  let localP2PProto = null;
  let remotePeers = new Map(); // peerId -> { seat, role }
  let pendingUndoReq = null;
  let replayActive = false;
  let replayFullState = null;
  let replayIndex = 0;
  let resultDismissed = false;
  let lastEvalCache = null;
  let controllerEpoch = 0;
  let localReqSeq = 0;
  let resetConfirmTimer = null;
  let resetConfirmArmed = false;
  let pendingInviteRoom = '';

  function createMiniCoverIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 12 16');
    svg.setAttribute('class', 'mini-cover-svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<rect x="0.75" y="0.75" width="10.5" height="14.5" rx="2" fill="#3e6858" stroke="#f4f1e8" stroke-width="1.2"/><path d="M6 4.2L8.8 8L6 11.8L3.2 8Z" fill="none" stroke="#e8dfc8" stroke-width="1"/>';
    return svg;
  }

  function setCoverBadge(el, text) {
    if (!el) return;
    el.replaceChildren(createMiniCoverIcon(), document.createTextNode(text));
  }

  function resetRemoteSeatsToAi() {
    for (let s = 0; s < seatTypes.length; s++) {
      if (seatTypes[s] === 'remote') seatTypes[s] = 'ai';
    }
  }

  function cleanup(opts) {
    const o = opts || {};
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    if (o.clearToast && toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    pendingUndoReq = null;
    curtainPending = false;
    const curtain = $('passCurtain');
    if (curtain) curtain.hidden = true;
    const rBar = $('replayBar');
    if (rBar) rBar.hidden = true;
    replayActive = false;
    replayFullState = null;
    controllerEpoch += 1;
    if (state) state.controllerEpoch = controllerEpoch;
    if (o.teardownP2P) {
      teardownP2P();
      resetRemoteSeatsToAi();
    }
  }

  const $ = id => document.getElementById(id);

  // ---- Toast (Top-layer popover="manual") ----
  let toastTimer = null;
  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try { el.showPopover(); } catch { el.hidden = false; }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { el.hidePopover(); } catch { el.hidden = true; }
    }, 1900);
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger', '--suit-red'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) {
    return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r];
  }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#284a3b');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f4ec');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      root.style.setProperty('--suit-red', tone === 'dark' ? '#ff8c82' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === (SHELL_PRESETS[theme] ? theme : (theme === 'custom' ? '' : 'warm'));
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', theme === 'custom');
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 344)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const rz = $('paneResizer');
    if (rz) {
      rz.setAttribute('aria-valuenow', String(clamped));
      rz.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)))));
    }
    return clamped;
  }
  function initPaneResizer() {
    applySideWidth(prefs.sideWidth || 344);
    const rz = $('paneResizer');
    if (!rz) return;
    let dragging = false, startX = 0, startW = 344;
    rz.addEventListener('pointerdown', ev => {
      if (window.innerWidth < 960) return;
      dragging = true; startX = ev.clientX; startW = clampSideWidth(prefs.sideWidth || 344);
      rz.classList.add('dragging'); rz.setPointerCapture?.(ev.pointerId); ev.preventDefault();
    });
    rz.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const isRtl = document.documentElement.dir === 'rtl';
      prefs.sideWidth = applySideWidth(startW + (isRtl ? (ev.clientX - startX) : (startX - ev.clientX)));
    });
    const endDrag = () => { if (!dragging) return; dragging = false; rz.classList.remove('dragging'); savePrefs(); };
    rz.addEventListener('pointerup', endDrag);
    rz.addEventListener('pointercancel', endDrag);
    rz.addEventListener('dblclick', () => { prefs.sideWidth = applySideWidth(344); savePrefs(); });
    rz.addEventListener('keydown', ev => {
      const step = ev.shiftKey ? 32 : 16;
      const isRtl = document.documentElement.dir === 'rtl';
      let next = null;
      if (ev.key === 'ArrowLeft') next = (prefs.sideWidth || 344) + (isRtl ? -step : step);
      else if (ev.key === 'ArrowRight') next = (prefs.sideWidth || 344) + (isRtl ? step : -step);
      else if (ev.key === 'Home') next = 344;
      if (next != null) { ev.preventDefault(); prefs.sideWidth = applySideWidth(next); savePrefs(); }
    });
    window.addEventListener('resize', () => { if (window.innerWidth >= 960) applySideWidth(prefs.sideWidth || 344); });
  }

  function applyTheme() {
    document.documentElement.dataset.felt = prefs.felt;
    if ($('helpFeltSelect')) $('helpFeltSelect').value = prefs.felt;
    if ($('helpFourColor')) $('helpFourColor').checked = prefs.fourColor;
    applyShellTheme();
  }

  function applyTranslations() {
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = T('appTitle');
    for (const el of document.querySelectorAll('[data-text]')) {
      const key = el.dataset.text;
      if (key.startsWith('help') && el.tagName === 'P') el.innerHTML = T(key);
      else el.textContent = T(key);
    }
    const verEl = $('version');
    if (verEl && typeof RELEASE !== 'undefined') verEl.textContent = RELEASE + ' by TaiOne';
    const actVer = $('activeVersion');
    if (actVer && typeof RELEASE !== 'undefined') actVer.textContent = RELEASE;
    const swatchKeys = {
      warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss',
      stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = T(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    $('helpShellSwatches')?.setAttribute('aria-label', T('shellTheme'));
    $('helpShellColor')?.setAttribute('aria-label', T('shellCustom'));
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.title = T('shellCustom');
    refreshLevelSelect();
    updateModeBadge();
    renderAll();
  }

  function initLanguageSelect() {
    const sel = $('language');
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = LANG_NAMES.auto;
    sel.appendChild(autoOpt);
    for (const code of Object.keys(messages)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = LANG_NAMES[code] || code;
      sel.appendChild(opt);
    }
    sel.value = readStore(LANG_KEY) || 'auto';
    sel.addEventListener('change', () => {
      if (sel.value === 'auto') removeStore(LANG_KEY);
      else writeStore(LANG_KEY, sel.value);
      currentLang = resolveLang();
      applyTranslations();
    });
  }

  function refreshLevelSelect() {
    const sel = $('levelSelect');
    if (!sel) return;
    sel.replaceChildren();
    for (let lv = 1; lv <= 6; lv++) {
      const opt = document.createElement('option');
      opt.value = String(lv);
      opt.textContent = 'Lv.' + lv;
      sel.appendChild(opt);
    }
    sel.value = String(prefs.level);
  }

  function compassLabel(seat, countOverride) {
    const n = countOverride || (state ? state.playerCount : prefs.rules.playerCount);
    const names = n === 3
      ? [T('seatSouth'), T('seatWest'), T('seatEast')]
      : [T('seatSouth'), T('seatWest'), T('seatNorth'), T('seatEast')];
    return names[seat] || ('P' + (seat + 1));
  }

  function seatLabel(seat, countOverride) {
    const compass = compassLabel(seat, countOverride);
    if (mode === 'spectate') return compass;
    if (mode === 'p2p') {
      return seat === mySeat ? fmt('seatYouFmt', { seat: compass }) : compass;
    }
    if (mode === 'local') {
      const n = countOverride || (state ? state.playerCount : prefs.rules.playerCount);
      const humans = seatTypes.slice(0, n).filter(t => t === 'human').length;
      if (humans === 1 && seatTypes[seat] === 'human') return fmt('seatYouFmt', { seat: compass });
      return compass;
    }
    return seat === 0 ? T('seatYou') : compass;
  }

  function seatRoleLabel(seat) {
    if (mode === 'p2p' || mode === 'spectate') {
      if (seat === mySeat && mode === 'p2p') return T('roleHuman');
      if (seatTypes[seat] === 'remote') return T('roleRemote');
      return T('roleAI') + ' Lv.' + seatLevels[seat];
    }
    if (seatTypes[seat] === 'human') return T('roleHuman');
    return T('roleAI') + ' Lv.' + seatLevels[seat];
  }

  function updateModeBadge() {
    const badge = $('modeBadge');
    if (!badge) return;
    const key = mode === 'solo' ? 'modeSolo'
      : mode === 'local' ? 'modeLocal'
        : mode === 'p2p' ? 'modeP2P'
          : mode === 'spectate' ? 'modeSpectate'
            : 'modePuzzle';
    badge.textContent = currentRoom && (mode === 'p2p' || mode === 'spectate')
      ? `${T(key)} · ${currentRoom}`
      : T(key);
  }

  function getStatsBucket() {
    return (mode === 'solo' || mode === 'puzzle') ? prefs.soloStats : prefs.multiStats;
  }

  function activeViewerSeat() {
    if (replayActive || (state && state.phase === 'round_end')) return mode === 'spectate' ? -1 : mySeat;
    if (mode === 'spectate') return -1;
    if (mode === 'p2p') return mySeat;
    if (mode === 'local') {
      if (curtainPending) return -1;
      if (state && state.turn >= 0 && seatTypes[state.turn] === 'human') return state.turn;
      const firstHuman = seatTypes.slice(0, state ? state.playerCount : 4).indexOf('human');
      return firstHuman >= 0 ? firstHuman : 0;
    }
    return 0;
  }

  // ---- Start / New Round ----
  function startNewRound(opts) {
    cleanup();
    const o = opts || {};
    const rules = C.normalizeRules(o.rules || prefs.rules);
    const bucket = getStatsBucket();
    const keepPen = o.preservePenalties !== false && mode !== 'puzzle';
    const initPen = keepPen ? bucket.penalties.slice(0, rules.playerCount) : new Array(rules.playerCount).fill(0);
    const initRounds = keepPen ? bucket.rounds : 0;

    state = C.createRound({
      rules,
      dealer: o.dealer !== undefined ? o.dealer : (state ? (state.dealer + 1) % rules.playerCount : rules.playerCount - 1),
      hands: o.hands,
      matchPenalties: initPen,
      roundsPlayed: initRounds,
      puzzleId: o.puzzleId || null
    });
    state.controllerEpoch = controllerEpoch;
    undoStack = [];
    redoStack = [];
    selectedCard = null;
    hintedCard = null;
    cryptoVerified = Boolean(o.cryptoVerified);
    replayActive = false;
    replayFullState = null;
    resultDismissed = false;
    lastEvalCache = null;
    curtainPending = false;
    lastRevealedSeat = -1;

    if (mode === 'local' && state.turn >= 0 && seatTypes[state.turn] === 'human') {
      showCurtain(state.turn);
    }
    updateModeBadge();
    renderAll();
    scheduleAI();
  }

  function showCurtain(seat) {
    curtainPending = true;
    $('curtainTitle').textContent = T('passCurtainTitle');
    $('curtainDesc').textContent = fmt('passCurtainDesc', { name: seatLabel(seat) });
    $('passCurtain').hidden = false;
  }

  function hideCurtain() {
    curtainPending = false;
    if (state && state.turn >= 0) lastRevealedSeat = state.turn;
    $('passCurtain').hidden = true;
    renderAll();
  }

  // ---- Action Execution ----
  function commitAction(seat, action, opts) {
    if (!state || state.phase !== 'playing') return false;
    const o = opts || {};
    if (!C.isActionLegal(state, seat, action)) return false;

    // Puzzle grading
    if (mode === 'puzzle' && activePuzzle && seat === 0 && !o.fromAI) {
      const target = activePuzzle.goal;
      const code = PC.cardCode(action.card);
      const ok = action.type === target.type && target.cards.includes(code);
      if (ok) {
        showToast(T('pzCorrect'));
      } else {
        showToast(T('pzTryAgain'));
        return false;
      }
    }

    undoStack.push(C.cloneState(state));
    redoStack = [];
    const reqAction = o.fromNetwork ? action : Object.assign({}, action, {
      reqId: action.reqId || ('loc_' + (++localReqSeq) + '_' + state.turnNo),
      controllerEpoch: state.controllerEpoch || 0
    });
    const prevSeq = state.seq || 0;
    C.applyAction(state, seat, reqAction);
    if ((state.seq || 0) === prevSeq) return false;
    selectedCard = null;
    hintedCard = null;
    lastEvalCache = null;

    // P2P broadcast: COVER actions transmit ONLY count/index, NEVER card ID or slot!
    if (mode === 'p2p' && transport && !o.fromNetwork) {
      if (action.type === 'play') {
        transport.broadcast({ type: 'game_action', seat, action: 'play', card: action.card, turnNo: state.turnNo - 1, seq: state.seq, reqId: reqAction.reqId });
      } else {
        transport.broadcast({ type: 'game_action', seat, action: 'cover', coverIndex: state.covered[seat].length - 1, count: state.covered[seat].length, turnNo: state.turnNo - 1, seq: state.seq, reqId: reqAction.reqId });
      }
    }

    // Update persistent cumulative stats on round finish
    if (state.phase === 'round_end') {
      resultDismissed = false;
      if (mode !== 'puzzle') {
        const bucket = getStatsBucket();
        bucket.rounds += 1;
        for (let s = 0; s < state.playerCount; s++) {
          bucket.penalties[s] = C.cleanZero((bucket.penalties[s] || 0) + state.lastRoundScore[s].totalPenalty);
        }
        savePrefs();
      }
      if (mode === 'p2p' && transport && isHostP2P) {
        broadcastHostShowdown({ skipStatsUpdate: true });
      }
    }

    // Pass & Play curtain before next distinct human turn
    if (mode === 'local' && state.phase === 'playing' && seatTypes[state.turn] === 'human' && state.turn !== lastRevealedSeat) {
      showCurtain(state.turn);
    }

    renderAll();
    scheduleAI();
    return true;
  }

  function scheduleAI() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    if (!state || state.phase !== 'playing' || replayActive) return;
    if (mode === 'spectate') return;
    if (mode === 'p2p' && !isHostP2P) return;
    const seat = state.turn;
    if (seatTypes[seat] !== 'ai') return;
    if (mode === 'puzzle' && seat === 0) return;
    const expectedEpoch = controllerEpoch;
    const expectedTurnNo = state.turnNo;
    const expectedState = state;

    const timer = aiTimer = setTimeout(() => {
      if (aiTimer !== timer || replayActive || mode === 'spectate' || (mode === 'p2p' && !isHostP2P)) return;
      aiTimer = null;
      if (state !== expectedState || controllerEpoch !== expectedEpoch) return;
      if (!state || state.phase !== 'playing' || state.turn !== seat || state.turnNo !== expectedTurnNo || seatTypes[seat] !== 'ai') return;
      const vs = C.createVisibleState(state, seat);
      const lv = seatLevels[seat] || prefs.level;
      const act = AI.chooseAction(vs, lv);
      if (act) commitAction(seat, act, { fromAI: true });
    }, mode === 'p2p' ? 280 : 340);
  }

  // ---- Undo / Forward ----
  function isHumanVsHuman() {
    if (mode === 'p2p') return true;
    if (mode === 'local') {
      const humans = seatTypes.slice(0, state ? state.playerCount : 4).filter(t => t === 'human').length;
      return humans >= 2;
    }
    return false;
  }

  function requestUndo() {
    if (!undoStack.length || replayActive) return;
    if (mode === 'spectate') return;
    if (isHumanVsHuman()) {
      pendingUndoReq = { requester: activeViewerSeat() };
      if (mode === 'p2p' && transport) {
        transport.broadcast({ type: 'undo_request', fromSeat: mySeat });
        showToast(T('undoRequestTitle'));
      } else {
        $('undoReqDesc').textContent = fmt('undoRequestDesc', { name: seatLabel(Math.max(0, activeViewerSeat())) });
        $('undoReqDialog').showModal();
      }
      return;
    }
    performUndo(true);
  }

  function performUndo(stepToHuman) {
    if (!undoStack.length) return;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    const prevSeq = state ? (state.seq || 0) : 0;
    if (stepToHuman && mode === 'solo') {
      do {
        redoStack.push(C.cloneState(state));
        state = undoStack.pop();
      } while (undoStack.length && state.turn !== 0);
    } else {
      redoStack.push(C.cloneState(state));
      state = undoStack.pop();
    }
    controllerEpoch += 1;
    state.seq = Math.max(prevSeq, state.seq || 0) + 1;
    state.controllerEpoch = controllerEpoch;
    selectedCard = null;
    hintedCard = null;
    resultDismissed = false;
    lastEvalCache = null;
    renderAll();
    if (state.phase === 'playing' && seatTypes[state.turn] === 'ai') scheduleAI();
  }

  function performRedo() {
    if (!redoStack.length || replayActive) return;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    const prevSeq = state ? (state.seq || 0) : 0;
    undoStack.push(C.cloneState(state));
    state = redoStack.pop();
    controllerEpoch += 1;
    state.seq = Math.max(prevSeq, state.seq || 0) + 1;
    state.controllerEpoch = controllerEpoch;
    selectedCard = null;
    hintedCard = null;
    resultDismissed = false;
    lastEvalCache = null;
    renderAll();
  }

  // ---- Card Helper Rendering ----
  function suitSymbolColor(suit) {
    return PC.suitColor(suit, prefs.fourColor);
  }

  function renderCompactCardPill(cid, cls) {
    const suit = PC.suitOf(cid);
    const span = document.createElement('span');
    span.className = cls + ' suit-' + suit + (prefs.fourColor ? ' four-color' : '');
    span.textContent = PC.cardLabel(cid);
    return span;
  }

  // ---- Rendering ----
  function renderAll() {
    if (!state) return;
    const viewer = activeViewerSeat();
    const vs = C.createVisibleState(state, viewer);
    renderMetaBar(vs);
    renderOpponents(vs);
    renderBoard(vs);
    renderSelfZone(vs);
    renderScoreboard();
    renderTracker(vs);
    renderMoveLog(vs);
    renderEvalPanel(vs);
    renderRoundResult(vs);
    renderToolbar();
  }

  function renderMetaBar(vs) {
    const r = vs.rules;
    const parts = [
      r.playerCount + 'P',
      (r.startSuit === 'S' ? '♠7' : r.startSuit === 'H' ? '♥7' : '♣7'),
      'A=' + r.aceValue
    ];
    if (r.allowVoluntaryCover) parts.push(T('cover'));
    if (r.zeroCoverBonus) parts.push(T('zeroBonusTag'));
    if (r.playSevenFirst) parts.push('7-First');
    $('ruleTag').textContent = parts.join(' · ');
    $('turnCountTag').textContent = `${vs.turnNo} / 52`;

    const cBadge = $('cryptoBadge');
    cBadge.hidden = !cryptoVerified;
    cBadge.textContent = cryptoVerified ? T('cryptoVerified') : '';

    const hBadge = $('hostAiBadge');
    const hasAi = seatTypes.slice(0, vs.playerCount).includes('ai');
    hBadge.hidden = !(mode === 'p2p' && hasAi);
    hBadge.textContent = T('hostAiNote');

    const pBanner = $('puzzleBanner');
    pBanner.hidden = !(mode === 'puzzle' && activePuzzle);
    if (!pBanner.hidden) {
      $('puzzleTitle').textContent = T(activePuzzle.titleKey) + ' — ' + T(activePuzzle.descKey);
    }
  }

  function renderOpponents(vs) {
    const bar = $('opponentsBar');
    bar.classList.toggle('three-p', vs.playerCount === 3);
    const activeSlots = vs.playerCount === 3 ? [1, 2] : [1, 2, 3];
    const domIds = [1, 2, 3];
    for (let i = 0; i < domIds.length; i++) {
      const domSeat = domIds[i];
      const el = $('seat' + domSeat);
      if (!el) continue;
      if (vs.playerCount === 3 && domSeat === 3) {
        el.hidden = true;
        continue;
      }
      el.hidden = false;
      const logicalSeat = activeSlots[i];
      el.classList.toggle('active-turn', vs.phase === 'playing' && vs.turn === logicalSeat);
      $('seat' + domSeat + 'Name').textContent = seatLabel(logicalSeat);
      $('seat' + domSeat + 'Role').textContent = seatRoleLabel(logicalSeat);
      $('seat' + domSeat + 'Count').textContent = String(vs.handCounts[logicalSeat] || 0);
      setCoverBadge($('seat' + domSeat + 'Cover'), String(vs.coverCounts[logicalSeat] || 0));

      const backs = $('seat' + domSeat + 'Backs');
      backs.replaceChildren();
      const cnt = Math.min(13, vs.handCounts[logicalSeat] || 0);
      for (let k = 0; k < cnt; k++) {
        const b = document.createElement('span');
        b.className = 'pcard-mini-back';
        backs.appendChild(b);
      }
    }
  }

  function renderBoard(vs) {
    const board = $('sevensBoard');
    board.replaceChildren();
    const sc = C.startCardId(vs.rules);
    const openSet = new Set(C.getOpenSlots(vs.lanes, sc));
    const myPlayableSet = new Set(vs.legal.playable);

    for (const suit of SUIT_ORDER) {
      const suitEl = document.createElement('div');
      suitEl.className = 'lane-suit';
      suitEl.textContent = PC.SUIT_SYMBOLS[suit];
      suitEl.style.color = suitSymbolColor(suit);
      board.appendChild(suitEl);

      const lane = vs.lanes[suit];
      for (let f = 0; f < 13; f++) {
        const cid = suit * 13 + f;
        const placed = lane.low !== null && f >= lane.low && f <= lane.high;
        const isOpen = !placed && openSet.has(cid);
        const isMyPlay = !placed && myPlayableSet.has(cid);
        const isTarget = selectedCard === cid && isMyPlay;

        const slot = document.createElement(isMyPlay ? 'button' : 'div');
        if (isMyPlay) slot.type = 'button';
        slot.className = 'lane-slot' +
          (f === 6 ? ' col-seven' : '') +
          (placed ? ' placed' : '') +
          (isOpen ? ' playable-slot' : '') +
          (isMyPlay ? ' my-playable' : '') +
          (isTarget ? ' target-preview' : '');
        slot.dataset.card = String(cid);
        slot.setAttribute('aria-label', PC.cardLabel(cid));

        const inner = document.createElement('div');
        inner.className = 'lane-slot-inner';
        const rank = document.createElement('span');
        rank.className = 'lane-slot-rank';
        rank.textContent = PC.FACE_LABELS[f];
        inner.appendChild(rank);
        if (placed) {
          const sy = document.createElement('span');
          sy.className = 'lane-slot-suit';
          sy.textContent = PC.SUIT_SYMBOLS[suit];
          inner.style.color = suitSymbolColor(suit);
          inner.appendChild(sy);
        }
        slot.appendChild(inner);

        if (isMyPlay) {
          slot.addEventListener('click', () => {
            commitAction(vs.viewerSeat, { type: 'play', card: cid });
          });
        }
        board.appendChild(slot);
      }
    }

    // Turn banner text
    const banner = $('turnBanner');
    banner.classList.remove('cover-alert');
    if (vs.phase === 'round_end') {
      banner.textContent = T('roundComplete');
    } else if (vs.viewerSeat === vs.turn && vs.turn >= 0) {
      if (vs.isFirstMove) banner.textContent = T('turnYourStart');
      else if (vs.legal.forcedCover) {
        banner.textContent = T('turnYourCover');
        banner.classList.add('cover-alert');
      } else if (vs.legal.forcedSeven) {
        banner.textContent = T('turnSevenFirst');
      } else {
        banner.textContent = T('turnYourPlay');
      }
    } else {
      banner.textContent = fmt('turnWaitSeat', { name: seatLabel(vs.turn) });
    }
  }

  function renderSelfZone(vs) {
    const selfSeat = Math.max(0, vs.viewerSeat);
    const isMyTurn = vs.phase === 'playing' && vs.viewerSeat === vs.turn;
    $('seat0').classList.toggle('active-turn', isMyTurn);
    $('seat0Name').textContent = mode === 'spectate' ? T('modeSpectate') : seatLabel(selfSeat);
    $('seat0Role').textContent = mode === 'spectate' ? '' : seatRoleLabel(selfSeat);
    $('seat0Count').textContent = mode === 'spectate' ? '-' : String(vs.hand.length);
    const ownCov = vs.ownCovers || [];
    const ownPts = ownCov.reduce((s, c) => s + C.cardPoints(c, vs.rules), 0);
    setCoverBadge($('seat0Cover'), mode === 'spectate' ? '-' : `${ownCov.length} · ${ownPts}${T('ptsUnit')}`);

    const strip = $('myCoversStrip');
    strip.replaceChildren();
    if (mode !== 'spectate') {
      for (const cid of ownCov) strip.appendChild(renderCompactCardPill(cid, 'my-cover-pill'));
    }

    // Hint text
    const ph = $('phaseHint');
    if (selectedCard !== null) {
      ph.textContent = `${PC.cardLabel(selectedCard)} · ${C.cardPoints(selectedCard, vs.rules)} ${T('ptsUnit')}`;
    } else {
      ph.textContent = '';
    }

    // Hand rendering
    const handEl = $('playerHand');
    handEl.replaceChildren();
    const sorted = prefs.sortMode === 'rank' ? C.sortCardsByRank(vs.hand) : C.sortCardsBySuit(vs.hand);
    handEl.classList.toggle('hand-dense', sorted.length > 13);
    const playableSet = new Set(vs.legal.playable);
    const coverOnly = isMyTurn && vs.legal.forcedCover;

    for (const cid of sorted) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isPlayable = isMyTurn && playableSet.has(cid);
      const isSel = selectedCard === cid;
      const isHint = hintedCard === cid;
      btn.className = 'card-btn' +
        (isSel ? ' selected' : '') +
        (isPlayable ? ' playable' : '') +
        (isHint ? ' hinted' : '') +
        (isMyTurn && !coverOnly && !isPlayable && !vs.rules.allowVoluntaryCover ? ' dimmed' : '');
      btn.dataset.card = String(cid);
      btn.setAttribute('aria-label', `${PC.cardLabel(cid)} (${C.cardPoints(cid, vs.rules)} ${T('ptsUnit')})`);
      btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      btn.innerHTML = PC.renderCardSVG(cid, { fourColor: prefs.fourColor, selected: isSel, hinted: isHint });

      // Show penalty badge when covering is forced or voluntary cover is enabled
      if (coverOnly || (isMyTurn && vs.rules.allowVoluntaryCover && !isPlayable)) {
        const pip = document.createElement('span');
        pip.className = 'pts-pip';
        pip.textContent = String(C.cardPoints(cid, vs.rules));
        btn.appendChild(pip);
      }

      btn.addEventListener('click', () => {
        if (!isMyTurn) return;
        selectedCard = selectedCard === cid ? null : cid;
        renderAll();
      });
      handEl.appendChild(btn);
    }

    // Action buttons
    const actBtn = $('actionBtn');
    const volBtn = $('volCoverBtn');
    const isSelPlayable = selectedCard !== null && playableSet.has(selectedCard);
    const isSelCoverable = selectedCard !== null && vs.legal.coverable.includes(selectedCard);

    if (coverOnly) {
      actBtn.textContent = T('cover');
      actBtn.classList.add('warn');
      actBtn.classList.remove('primary');
      actBtn.disabled = !(isMyTurn && isSelCoverable);
      volBtn.hidden = true;
    } else {
      actBtn.textContent = T('play');
      actBtn.classList.remove('warn');
      actBtn.classList.add('primary');
      actBtn.disabled = !(isMyTurn && isSelPlayable);
      volBtn.hidden = !(isMyTurn && vs.rules.allowVoluntaryCover && !vs.legal.forcedSeven);
      volBtn.disabled = !(isMyTurn && isSelCoverable);
    }

    $('hintBtn').disabled = !isMyTurn || (!vs.legal.playable.length && !vs.legal.coverable.length);
    $('sortBtn').textContent = prefs.sortMode === 'suit' ? T('sortRank') : T('sortSuit');
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    grid.replaceChildren();
    const bucket = getStatsBucket();
    const n = state.playerCount;
    const minP = Math.min(...Array.from({ length: n }, (_, s) => bucket.penalties[s] || 0));
    for (let s = 0; s < n; s++) {
      const cell = document.createElement('div');
      const p = C.cleanZero(bucket.penalties[s] || 0);
      cell.className = 'sb-cell' + (bucket.rounds > 0 && p === minP ? ' best' : '');
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = seatLabel(s);
      const pts = document.createElement('span');
      pts.className = 'sb-pts';
      pts.dir = 'ltr';
      pts.textContent = String(p);
      cell.append(nm, pts);
      grid.appendChild(cell);
    }
    const scope = (mode === 'solo' || mode === 'puzzle') ? T('scoreScopeSolo') : T('scoreScopeMulti');
    $('scoreScopeNote').textContent = `${scope} · ${bucket.rounds}`;
  }

  function renderTracker(vs) {
    const matrix = $('deckMatrix');
    matrix.replaceChildren();
    const mySet = new Set(vs.hand);
    const covSet = new Set(vs.ownCovers || []);
    let placedCount = 0;
    let unknownCount = 0;

    // Header row A..6 [7] 8..K
    const corner = document.createElement('div');
    corner.className = 'dm-head';
    matrix.appendChild(corner);
    for (let f = 0; f < 13; f++) {
      const hd = document.createElement('div');
      hd.className = 'dm-head' + (f === 6 ? ' col-seven' : '');
      hd.textContent = PC.FACE_LABELS[f];
      matrix.appendChild(hd);
    }

    for (const suit of SUIT_ORDER) {
      const stEl = document.createElement('div');
      stEl.className = 'dm-suit suit-' + suit + (prefs.fourColor ? ' four-color' : '');
      stEl.textContent = PC.SUIT_SYMBOLS[suit];
      matrix.appendChild(stEl);

      const lane = vs.lanes[suit];
      for (let f = 0; f < 13; f++) {
        const cid = suit * 13 + f;
        const cell = document.createElement('div');
        const isPlaced = lane.low !== null && f >= lane.low && f <= lane.high;
        const isMine = mySet.has(cid);
        const isCov = covSet.has(cid);
        if (isPlaced) placedCount++;
        else if (!isMine && !isCov) unknownCount++;

        cell.className = 'dm-cell' +
          (f === 6 ? ' col-seven' : '') +
          (isPlaced ? ' played' : isMine ? ' mine' : isCov ? ' mycover' : '') +
          ((isMine || isCov) ? (' suit-' + suit + (prefs.fourColor ? ' four-color' : '')) : '');
        cell.textContent = PC.FACE_LABELS[f];
        matrix.appendChild(cell);
      }
    }

    $('trackerSummary').textContent = `${placedCount}/52 · ?${unknownCount}`;

    const list = $('seatTrackerList');
    list.replaceChildren();
    for (let s = 0; s < vs.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'st-row';
      const top = document.createElement('div');
      top.className = 'st-top';
      const nm = document.createElement('span');
      nm.textContent = seatLabel(s);
      const st = document.createElement('span');
      st.dir = 'ltr';
      st.append(document.createTextNode(`${vs.handCounts[s]} | `), createMiniCoverIcon(), document.createTextNode(String(vs.coverCounts[s])));
      top.append(nm, st);
      row.appendChild(top);

      const absList = [];
      if (vs.knownAbsent && vs.knownAbsent[s]) {
        for (let c = 0; c < 52; c++) {
          if (vs.knownAbsent[s][c] && !C.isCardOnLanes(vs.lanes, c)) absList.push(PC.cardLabel(c));
        }
      }
      const absEl = document.createElement('div');
      absEl.className = 'st-absent';
      absEl.textContent = T('trackerAbsentLabel') + ' ' + (absList.length ? absList.slice(0, 8).join(' ') + (absList.length > 8 ? '…' : '') : T('trackerNone'));
      row.appendChild(absEl);
      list.appendChild(row);
    }
  }

  function renderMoveLog(vs) {
    const ol = $('moveLog');
    ol.replaceChildren();
    for (const m of vs.publicMoves) {
      const li = document.createElement('li');
      const seatSpan = document.createElement('span');
      seatSpan.className = 'log-seat';
      seatSpan.textContent = seatLabel(m.seat);
      li.appendChild(seatSpan);
      if (m.type === 'play') {
        li.append(T('logPlay') + ' ');
        li.appendChild(renderCompactCardPill(m.card, ''));
      } else if (m.card !== undefined) {
        const cov = document.createElement('span');
        cov.className = 'log-cover';
        cov.textContent = T('logCover') + ' ';
        li.append(cov);
        li.appendChild(renderCompactCardPill(m.card, ''));
      } else {
        const hid = document.createElement('span');
        hid.className = 'log-cover';
        hid.append(createMiniCoverIcon(), document.createTextNode(' ' + T('logCoverHidden')));
        li.appendChild(hid);
      }
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function evalTagText(tag) {
    const map = {
      openSeven: ['evalTagOpenSeven', ''],
      dump: ['evalTagDump', 'good'],
      good: ['evalTagGood', 'good'],
      blockRisk: ['evalTagBlockRisk', 'bad'],
      safeCover: ['evalTagSafeCover', 'good'],
      deadLock: ['evalTagDeadLock', 'bad'],
      forcedPlay: ['evalTagForcedPlay', ''],
      forcedCover: ['evalTagForcedCover', ''],
      normal: ['evalTagNormal', '']
    };
    const pair = map[tag] || ['evalTagNormal', ''];
    return { text: T(pair[0]), cls: pair[1] };
  }

  function canUseEval() {
    if (mode === 'solo' || mode === 'puzzle' || mode === 'local') return true;
    if (assistPolicy === 'all') return true;
    if (assistPolicy === 'seat0' && mySeat === 0) return true;
    return false;
  }

  function renderEvalPanel(vs) {
    const tag = $('evalStatusTag');
    const body = $('evalBody');
    const mobBar = $('mobileEvalBar');
    $('evalToggleBtn').setAttribute('aria-pressed', evalOn ? 'true' : 'false');
    tag.setAttribute('aria-pressed', evalOn ? 'true' : 'false');
    tag.textContent = evalOn ? T('evalOn') : T('evalOff');
    tag.classList.toggle('on', evalOn);
    body.replaceChildren();

    if (!evalOn || !canUseEval() || vs.phase !== 'playing' || vs.viewerSeat !== vs.turn) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = T('evalPrompt');
      body.appendChild(p);
      mobBar.hidden = true;
      return;
    }

    const res = lastEvalCache && lastEvalCache.turnNo === vs.turnNo
      ? lastEvalCache.res
      : AI.evaluate(vs, { level: 5, opponentLevel: prefs.level });
    lastEvalCache = { turnNo: vs.turnNo, res };

    if (!res.best) { mobBar.hidden = true; return; }

    // Mobile corner single-line tip
    mobBar.hidden = false;
    const bestLabel = `${res.best.type === 'cover' ? T('cover') : T('play')} ${PC.cardLabel(res.best.card)}`;
    mobBar.textContent = `◎ ${bestLabel}`;

    const sum = document.createElement('div');
    sum.className = 'eval-summary';
    sum.innerHTML = `<span>${T('evalEstWin')}</span><span class="eval-rate" dir="ltr">${res.winProb}%</span>`;
    body.appendChild(sum);

    const ul = document.createElement('ul');
    ul.className = 'eval-move-list';
    for (const item of res.ranked.slice(0, 6)) {
      const li = document.createElement('li');
      li.className = 'eval-move-item';
      const left = document.createElement('span');
      left.className = 'eval-cards-txt';
      if (item.action.type === 'cover') left.append(createMiniCoverIcon(), document.createTextNode(' ' + item.label));
      else left.textContent = item.label;
      left.style.color = suitSymbolColor(PC.suitOf(item.action.card));

      const tInfo = evalTagText(item.tag);
      const badge = document.createElement('span');
      badge.className = 'eval-tag ' + tInfo.cls;
      badge.textContent = tInfo.text;

      const meta = document.createElement('span');
      meta.className = 'eval-meta';
      meta.dir = 'ltr';
      meta.textContent = `${item.expectedPenalty}${T('ptsUnit')} (${item.delta >= 0 ? '+' : ''}${item.delta})`;

      li.append(left, badge, meta);
      li.addEventListener('click', () => {
        selectedCard = item.action.card;
        renderAll();
      });
      ul.appendChild(li);
    }
    body.appendChild(ul);
  }

  function renderRoundResult(vs) {
    const overlay = $('roundResult');
    if (vs.phase !== 'round_end' || replayActive || resultDismissed || !Array.isArray(vs.lastRoundScore)) {
      overlay.hidden = true;
      return;
    }
    overlay.hidden = false;
    $('resultHeadline').textContent = T('roundComplete');
    const winNames = (vs.winners || []).map(seatLabel).join(', ');
    $('resultSub').textContent = (vs.winners && vs.winners.length > 1)
      ? fmt('tieLabel', { names: winNames })
      : fmt('winnerLabel', { names: winNames });

    const rCrypto = $('resultCrypto');
    rCrypto.hidden = !cryptoVerified;
    rCrypto.textContent = T('cryptoVerified');

    const scGrid = $('resultScores');
    scGrid.replaceChildren();
    for (let s = 0; s < vs.playerCount; s++) {
      const sc = vs.lastRoundScore[s];
      const box = document.createElement('div');
      box.className = 'rs-row' + (vs.winners.includes(s) ? ' winner' : '');
      const bonusTxt = sc.zeroBonus < 0 ? ` (${T('zeroBonusTag')})` : '';
      box.innerHTML = `<strong>${seatLabel(s)}</strong><span dir="ltr">${sc.totalPenalty} ${T('ptsUnit')}${bonusTxt}</span>`;
      scGrid.appendChild(box);
    }

    const sd = $('showdownDetails');
    sd.replaceChildren();
    const covers = vs.showdownCovers || state.covered;
    for (let s = 0; s < vs.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const lbl = document.createElement('strong');
      lbl.textContent = seatLabel(s) + ':';
      row.appendChild(lbl);
      if (!covers[s] || covers[s].length === 0) {
        const none = document.createElement('span');
        none.textContent = T('noCovers');
        row.appendChild(none);
      } else {
        for (const cid of covers[s]) row.appendChild(renderCompactCardPill(cid, 'sd-chip'));
      }
      sd.appendChild(row);
    }
  }

  function renderToolbar() {
    $('undoBtn').disabled = undoStack.length === 0 || mode === 'spectate' || replayActive;
    $('redoBtn').disabled = redoStack.length === 0 || mode === 'spectate' || replayActive;
  }

  // ---- Step-by-Step Post-Round Replay ----
  function enterReplay() {
    if (!state || state.phase !== 'round_end') return;
    replayFullState = C.cloneState(state);
    replayActive = true;
    replayIndex = replayFullState.moves.length;
    $('roundResult').hidden = true;
    $('replayBar').hidden = false;
    applyReplayStep(replayIndex);
  }

  function applyReplayStep(idx) {
    if (!replayActive || !replayFullState) return;
    const total = replayFullState.moves.length;
    replayIndex = Math.max(0, Math.min(total, idx));
    const built = C.createRound({
      rules: replayFullState.rules,
      dealer: replayFullState.dealer,
      hands: replayFullState.initialHands.map(h => h.slice()),
      matchPenalties: replayFullState.initialMatchPenalties.slice(),
      roundsPlayed: replayFullState.initialRoundsPlayed,
      puzzleId: replayFullState.puzzleId
    });
    for (let i = 0; i < replayIndex; i++) {
      const m = replayFullState.moves[i];
      if (m && typeof m.card === 'number' && m.card >= 0 && C.isActionLegal(built, m.seat, { type: m.type, card: m.card })) {
        C.applyAction(built, m.seat, { type: m.type, card: m.card });
      }
    }
    state = built;
    $('replayStepTag').textContent = fmt('replayStepLabel', { cur: replayIndex, total });
    $('replayPrevBtn').disabled = replayIndex <= 0;
    $('replayNextBtn').disabled = replayIndex >= total;
    renderAll();
  }

  function exitReplay() {
    if (!replayActive || !replayFullState) return;
    state = replayFullState;
    replayFullState = null;
    replayActive = false;
    resultDismissed = false;
    $('replayBar').hidden = true;
    renderAll();
  }

  // ---- Mode / Seats / P2P Dialog ----
  function syncModeDialog() {
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    }
    const r = prefs.rules;
    $('rPlayerCount').value = String(r.playerCount);
    $('rStartSuit').value = r.startSuit;
    $('rAceValue').value = String(r.aceValue);
    $('rVoluntaryCover').checked = r.allowVoluntaryCover;
    $('rZeroCoverBonus').checked = r.zeroCoverBonus;
    $('rPlaySevenFirst').checked = r.playSevenFirst;
    $('assistPolicySelect').value = assistPolicy;
    $('p2pLobbyBox').hidden = mode !== 'p2p' && mode !== 'spectate';
    updatePresetButtons();
    renderSeatConfig();
  }

  function readDraftRules() {
    return C.normalizeRules({
      playerCount: Number($('rPlayerCount').value),
      startSuit: $('rStartSuit').value,
      aceValue: Number($('rAceValue').value),
      allowVoluntaryCover: $('rVoluntaryCover').checked,
      zeroCoverBonus: $('rZeroCoverBonus').checked,
      playSevenFirst: $('rPlaySevenFirst').checked
    });
  }

  function updatePresetButtons() {
    const preset = C.detectPreset(readDraftRules());
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    }
  }

  function renderSeatConfig() {
    const box = $('seatConfigBox');
    box.replaceChildren();
    const n = Number($('rPlayerCount').value) === 3 ? 3 : 4;
    for (let s = 0; s < n; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = seatLabel(s, n);
      lbl.style.fontWeight = '700';
      const typeSel = document.createElement('select');
      typeSel.className = 'ctrl-select';
      typeSel.innerHTML = `<option value="human">${T('roleHuman')}</option><option value="ai">${T('roleAI')}</option>`;
      typeSel.value = seatTypes[s] === 'ai' ? 'ai' : 'human';
      typeSel.addEventListener('change', () => { seatTypes[s] = typeSel.value; });

      const lvSel = document.createElement('select');
      lvSel.className = 'ctrl-select';
      for (let lv = 1; lv <= 6; lv++) lvSel.innerHTML += `<option value="${lv}">Lv.${lv}</option>`;
      lvSel.value = String(seatLevels[s] || prefs.level);
      lvSel.addEventListener('change', () => { seatLevels[s] = Number(lvSel.value); });

      row.append(lbl, typeSel, lvSel);
      box.appendChild(row);
    }
  }

  // ---- P2P + Mental Poker SRA Flow ----
  function teardownP2P() {
    clearTimeout(aiTimer);
    aiTimer = null;
    if (transport) { transport.close(); transport = null; }
    remotePeers.clear();
    localP2PProto = null;
    currentRoom = '';
    isHostP2P = false;
    $('p2pLeaveRow').hidden = true;
    $('p2pRoomInfo').hidden = true;
  }

  function startP2PSession(opts) {
    teardownP2P();
    const o = opts || {};
    const transportMode = o.transportMode || $('p2pTransportSelect').value || 'webrtc';
    isHostP2P = Boolean(o.isHost);
    const role = o.role || 'player';
    currentRoom = P2P.normalizeRoomCode(o.roomCode) || P2P.genRoomCode();
    mode = role === 'spectator' ? 'spectate' : 'p2p';
    mySeat = isHostP2P ? 0 : (role === 'spectator' ? -1 : 1);

    transport = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: currentRoom,
      isHost: isHostP2P,
      role,
      onStatus: (st, info) => {
        if (st === 'ready') {
          $('p2pRoomInfo').hidden = false;
          $('p2pRoomInfo').textContent = `${T('modeP2P')} · ${currentRoom} (${transportMode})`;
          $('p2pLeaveRow').hidden = false;
        } else if (st === 'rejected') {
          showToast('Room full: ' + info);
        }
        updateModeBadge();
      },
      onPeerJoin: (peerId, peerRole) => {
        if (!isHostP2P) return;
        if (peerRole === 'spectator') {
          remotePeers.set(peerId, { seat: -1, role: 'spectator' });
          const pub = C.createVisibleState(state, -1);
          transport.sendTo(peerId, {
            type: 'state_sync',
            publicOnly: true,
            rules: state.rules,
            lanes: state.lanes.map(l => ({ low: l.low, high: l.high })),
            handCounts: state.hands.map(h => h.length),
            coverCounts: state.covered.map(c => c.length),
            turn: state.turn,
            turnNo: state.turnNo,
            phase: state.phase,
            publicMoves: pub.publicMoves
          });
          return;
        }
        // Dynamically assign first empty seat 1..(playerCount-1) to avoid collisions with spectators or departed peers
        const taken = new Set();
        for (const info of remotePeers.values()) {
          if (info.role === 'player' && Number.isInteger(info.seat) && info.seat >= 0) taken.add(info.seat);
        }
        let assignedSeat = -1;
        for (let s = 1; s < state.playerCount; s++) {
          if (!taken.has(s)) { assignedSeat = s; break; }
        }
        if (assignedSeat < 0) {
          transport.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
          return;
        }
        remotePeers.set(peerId, { seat: assignedSeat, role: 'player' });
        seatTypes[assignedSeat] = 'remote';
        // Execute full SRA shuffle/relock and send private hand ONLY to assigned peer!
        startP2PRound();
      },
      onPeerLeave: (peerId, reason) => {
        const entry = remotePeers.get(peerId);
        remotePeers.delete(peerId);
        if (entry && entry.seat >= 0) {
          controllerEpoch += 1;
          if (state) state.controllerEpoch = controllerEpoch;
          seatTypes[entry.seat] = 'ai';
          showToast(`${seatLabel(entry.seat)} (${reason}) → AI`);
          scheduleAI();
        }
      },
      onMessage: (msg, fromPeer) => handleP2PMessage(msg, fromPeer)
    });
    transport.start();
    updateModeBadge();
  }

  function startP2PRound() {
    const n = prefs.rules.playerCount;
    const pids = Array.from({ length: n }, (_, i) => 'S' + i);
    const proto = MP.runFullProtocol(pids, { deckSize: 52, handSize: Math.floor(52 / n) });
    const rawHands = proto.dealHands();
    const hands = pids.map(pid => rawHands[pid].slice());
    let extraIdx = 0;
    let extra = proto.flipNextPublicCard();
    while (extra) {
      hands[extraIdx % n].push(extra.card);
      extraIdx++;
      extra = proto.flipNextPublicCard();
    }
    localP2PProto = proto;
    const proof = proto.buildProofBundle();
    const verified = MP.verifyProofBundle(proof).ok;

    // Note: startNewRound clears cryptoVerified unless passed explicitly!
    startNewRound({ hands, rules: prefs.rules, cryptoVerified: verified });

    for (const [peerId, info] of remotePeers) {
      if (info.role === 'player' && info.seat >= 0) {
        transport.sendTo(peerId, {
          type: 'private_hand',
          seat: info.seat,
          rules: state.rules,
          dealer: state.dealer,
          hand: state.hands[info.seat].slice(),
          handCounts: state.hands.map(h => h.length),
          coverCounts: state.covered.map(c => c.length),
          turn: state.turn,
          cryptoVerified: verified
        });
      }
    }
  }

  function broadcastHostShowdown(opts) {
    if (!state || !isHostP2P) return;
    const o = opts || {};
    const playedBySeat = Array.from({ length: state.playerCount }, () => []);
    for (const m of state.moves) {
      if (m.type === 'play' && typeof m.card === 'number' && m.card >= 0) playedBySeat[m.seat].push(m.card);
    }
    // Reconstruct authoritative covered cards from host initialHands minus played cards for remote seats
    for (let s = 0; s < state.playerCount; s++) {
      if (state.covered[s].some(c => c < 0)) {
        const playedSet = new Set(playedBySeat[s]);
        state.covered[s] = state.initialHands[s].filter(c => !playedSet.has(c));
      }
    }
    state.phase = 'round_end';
    state.turn = -1;
    if (!Array.isArray(state.lastRoundScore)) {
      let bestPen = Infinity;
      const scores = [];
      for (let s = 0; s < state.playerCount; s++) {
        const sc = C.scoreSeat(state.covered[s], state.rules);
        scores.push(Object.assign({ seat: s }, sc));
        if (sc.totalPenalty < bestPen) bestPen = sc.totalPenalty;
      }
      state.lastRoundScore = scores;
      state.winners = scores.filter(x => x.totalPenalty === bestPen).map(x => x.seat);
      if (!o.skipStatsUpdate && mode !== 'puzzle') {
        const bucket = getStatsBucket();
        bucket.rounds += 1;
        for (let s = 0; s < state.playerCount; s++) {
          bucket.penalties[s] = C.cleanZero((bucket.penalties[s] || 0) + scores[s].totalPenalty);
        }
        savePrefs();
      }
    }
    if (transport && localP2PProto) {
      const proof = localP2PProto.buildProofBundle();
      const sraOk = MP.verifyProofBundle(proof).ok;
      const covOk = C.verifyCoverIntegrity(state.initialHands, playedBySeat, state.covered).ok;
      cryptoVerified = sraOk && covOk;
      transport.broadcast({
        type: 'showdown_reveal',
        dealtHands: state.initialHands.map(h => h.slice()),
        covered: state.covered.map(c => c.slice()),
        proof
      });
    }
  }

  function handleP2PMessage(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'state_sync' && msg.rules) {
      const n = msg.rules.playerCount;
      const synth = C.createRound({ rules: msg.rules });
      if (Array.isArray(msg.lanes)) {
        synth.lanes = msg.lanes.map(l => ({ low: l.low, high: l.high }));
      }
      const used = new Set(C.getLaneCards(synth.lanes));
      const pool = [];
      for (let c = 0; c < 52; c++) if (!used.has(c)) pool.push(c);
      let ptr = 0;
      for (let s = 0; s < n; s++) {
        const hCnt = Array.isArray(msg.handCounts) ? (msg.handCounts[s] || 0) : 0;
        const cCnt = Array.isArray(msg.coverCounts) ? (msg.coverCounts[s] || 0) : 0;
        synth.hands[s] = pool.slice(ptr, ptr + hCnt);
        ptr += hCnt;
        synth.covered[s] = new Array(cCnt).fill(-1);
      }
      synth.turn = typeof msg.turn === 'number' ? msg.turn : synth.turn;
      synth.turnNo = typeof msg.turnNo === 'number' ? msg.turnNo : 0;
      synth.phase = msg.phase || 'playing';
      if (Array.isArray(msg.publicMoves)) {
        synth.moves = msg.publicMoves.map(m => Object.assign({}, m));
      }
      synth.controllerEpoch = controllerEpoch;
      state = synth;
      undoStack = [];
      redoStack = [];
      selectedCard = null;
      hintedCard = null;
      lastEvalCache = null;
      renderAll();
      return;
    }
    if (msg.type === 'private_hand') {
      if (!Array.isArray(msg.hand) || !Array.isArray(msg.handCounts)) return;
      mySeat = Number.isInteger(msg.seat) ? msg.seat : 1;
      const n = msg.rules.playerCount;
      // Local mirror state holds ONLY my own cards; unknown placeholders fill conservation visually until showdown!
      const synth = C.createRound({ rules: msg.rules, dealer: msg.dealer });
      const used = new Set(msg.hand);
      const pool = [];
      for (let c = 0; c < 52; c++) if (!used.has(c)) pool.push(c);
      synth.hands[mySeat] = msg.hand.slice();
      let ptr = 0;
      for (let s = 0; s < n; s++) {
        if (s === mySeat) continue;
        synth.hands[s] = pool.slice(ptr, ptr + (msg.handCounts[s] || 0));
        ptr += (msg.handCounts[s] || 0);
      }
      synth.turn = msg.turn;
      synth.starter = msg.turn;
      synth.controllerEpoch = controllerEpoch;
      state = synth;
      undoStack = [];
      redoStack = [];
      selectedCard = null;
      hintedCard = null;
      lastEvalCache = null;
      cryptoVerified = Boolean(msg.cryptoVerified);
      renderAll();
      return;
    }
    if (msg.type === 'game_action' && state) {
      if (typeof msg.seq === 'number' && msg.seq <= (state.seq || 0)) return;
      if (msg.action === 'play') {
        if (!isHostP2P && msg.seat !== mySeat && !state.hands[msg.seat].includes(msg.card)) {
          // Guest placeholder hands don't match real opponent cards; swap card into msg.seat before applying authoritative play.
          const oldCard = state.hands[msg.seat][0];
          for (let s = 0; s < state.playerCount; s++) {
            if (s === mySeat || s === msg.seat) continue;
            const pos = state.hands[s].indexOf(msg.card);
            if (pos !== -1 && oldCard !== undefined) {
              state.hands[s][pos] = oldCard;
              state.hands[msg.seat][0] = msg.card;
              break;
            }
          }
        }
        commitAction(msg.seat, { type: 'play', card: msg.card, reqId: msg.reqId }, { fromNetwork: true });
      } else if (msg.action === 'cover' && msg.seat !== mySeat) {
        // Never leak cover card ID over P2P! Mark count visually & deduce forced-cover gaps on mirror state.
        const openBefore = C.getOpenSlots(state.lanes, C.startCardId(state.rules));
        if (!state.rules.allowVoluntaryCover && state.knownAbsent && state.knownAbsent[msg.seat]) {
          for (let i = 0; i < openBefore.length; i++) state.knownAbsent[msg.seat][openBefore[i]] = true;
        }
        if (state.hands[msg.seat].length > 0) state.hands[msg.seat].pop();
        state.covered[msg.seat].push(-1);
        state.moves.push({ turnNo: state.turnNo, seat: msg.seat, type: 'cover', coverIndex: state.covered[msg.seat].length - 1 });
        state.turnNo += 1;
        state.seq = typeof msg.seq === 'number' ? Math.max((state.seq || 0) + 1, msg.seq) : (state.seq || 0) + 1;
        let next = (msg.seat + 1) % state.playerCount;
        let foundNext = false;
        for (let i = 0; i < state.playerCount; i++) {
          if (state.hands[next].length > 0) { state.turn = next; foundNext = true; break; }
          next = (next + 1) % state.playerCount;
        }
        if (!foundNext) {
          state.phase = 'round_end';
          state.turn = -1;
          if (isHostP2P) broadcastHostShowdown();
        } else {
          scheduleAI();
        }
        renderAll();
      }
      return;
    }
    if (msg.type === 'showdown_reveal' && msg.proof) {
      const check = MP.verifyProofBundle(msg.proof);
      let covOk = true;
      if (state && Array.isArray(msg.covered)) {
        if (Array.isArray(msg.dealtHands)) {
          const playedBySeat = Array.from({ length: state.playerCount }, () => []);
          for (const m of state.moves) {
            if (m.type === 'play' && typeof m.card === 'number' && m.card >= 0) playedBySeat[m.seat].push(m.card);
          }
          covOk = C.verifyCoverIntegrity(msg.dealtHands, playedBySeat, msg.covered).ok;
        }
        state.covered = msg.covered.map(c => c.slice());
        state.phase = 'round_end';
        state.turn = -1;
        resultDismissed = false;
        if (!Array.isArray(state.lastRoundScore)) {
          let bestPen = Infinity;
          const scores = [];
          for (let s = 0; s < state.playerCount; s++) {
            const sc = C.scoreSeat(state.covered[s], state.rules);
            scores.push(Object.assign({ seat: s }, sc));
            if (sc.totalPenalty < bestPen) bestPen = sc.totalPenalty;
          }
          state.lastRoundScore = scores;
          state.winners = scores.filter(x => x.totalPenalty === bestPen).map(x => x.seat);
        }
      }
      cryptoVerified = check.ok && covOk;
      if (!cryptoVerified) showToast(T('cryptoMismatch'));
      renderAll();
      return;
    }
    if (msg.type === 'undo_request' && mode === 'p2p') {
      $('undoReqDesc').textContent = fmt('undoRequestDesc', { name: seatLabel(msg.fromSeat) });
      $('undoReqDialog').showModal();
      return;
    }
    if (msg.type === 'undo_accept' && mode === 'p2p') {
      performUndo(false);
      showToast(T('undoAccepted'));
      return;
    }
    if (msg.type === 'undo_decline' && mode === 'p2p') {
      showToast(T('undoDenied'));
    }
  }

  // ---- Share + QR ----
  function buildShareUrl() {
    const base = location.origin === 'null' || location.protocol === 'file:'
      ? 'https://peterkuo.github.io/sevens/'
      : (location.origin + location.pathname);
    const params = new URLSearchParams();
    params.set('lang', currentLang);
    if (currentRoom && (mode === 'p2p' || mode === 'spectate')) params.set('room', currentRoom);
    const hash = activePuzzle && mode === 'puzzle'
      ? '#puzzle=' + encodeURIComponent(activePuzzle.id)
      : '#rules=' + encodeURIComponent(C.encodeRules(prefs.rules));
    return `${base}?${params.toString()}${hash}`;
  }

  function openShareDialog() {
    const shareUrl = buildShareUrl();
    $('shareUrlInput').value = shareUrl;
    $('shareDesc').textContent = currentRoom && (mode === 'p2p' || mode === 'spectate')
      ? fmt('shareDescRoom', { code: currentRoom })
      : (mode === 'puzzle' ? T('shareDescPuzzle') : T('shareDescDefault'));
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      const qr = window.QrEncode(shareUrl, 'M');
      qrBox.innerHTML = qr.toSvg({ margin: 2, size: 184 });
    }
    $('shareNativeBtn').hidden = !navigator.share;
    $('shareDialog').showModal();
  }

  // ---- Puzzles ----
  function openPuzzleDialog() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of C.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'puzzle-item';
      const h = document.createElement('h3');
      h.textContent = T(pz.titleKey);
      const p = document.createElement('p');
      p.textContent = T(pz.descKey);
      const row = document.createElement('div');
      row.className = 'puzzle-item-actions';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-btn';
      btn.textContent = T('play');
      btn.addEventListener('click', () => {
        loadPuzzle(pz.id);
        $('puzzleDialog').close();
      });
      row.appendChild(btn);
      card.append(h, p, row);
      list.appendChild(card);
    }
    $('puzzleDialog').showModal();
  }

  function loadPuzzle(id) {
    const pz = C.PUZZLES.find(p => p.id === id);
    if (!pz) return false;
    cleanup({ teardownP2P: mode === 'p2p' || mode === 'spectate' });
    activePuzzle = pz;
    mode = 'puzzle';
    seatTypes = ['human', 'ai', 'ai', 'ai'];
    state = pz.build();
    state.controllerEpoch = controllerEpoch;
    undoStack = [];
    redoStack = [];
    selectedCard = null;
    hintedCard = null;
    replayActive = false;
    resultDismissed = false;
    lastEvalCache = null;
    updateModeBadge();
    renderAll();
    return true;
  }

  // ---- IO Record Dialog ----
  function openIODialog() {
    $('ioTextarea').value = C.exportRecord(state);
    $('ioStatus').textContent = '';
    $('ioDialog').showModal();
  }

  async function copyText(txt) {
    try {
      await navigator.clipboard.writeText(txt);
      showToast(T('copied'));
      return true;
    } catch {
      showToast('Copy failed');
      return false;
    }
  }

  // ---- Bind Events ----
  function bindEvents() {
    // Dialog close buttons
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', () => $(btn.dataset.close).close());
    }

    // Mobile 4-tab switching (preserves selectedCard & state!)
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tabTarget;
        document.querySelector('.workspace').dataset.tab = target;
        for (const b of document.querySelectorAll('.mobile-tabs .tab-btn')) b.classList.toggle('active', b === btn);
      });
    }

    // Desktop side tabs
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.sideTarget;
        $('paneSide').dataset.sideTab = target;
        for (const b of document.querySelectorAll('.side-tab-btn')) {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        }
      });
    }

    $('levelSelect').addEventListener('change', () => {
      prefs.level = Number($('levelSelect').value);
      seatLevels = [prefs.level, prefs.level, prefs.level, prefs.level];
      savePrefs();
      renderAll();
    });

    $('actionBtn').addEventListener('click', () => {
      if (selectedCard === null) return;
      const viewer = activeViewerSeat();
      const vs = C.createVisibleState(state, viewer);
      const act = vs.legal.forcedCover ? { type: 'cover', card: selectedCard } : { type: 'play', card: selectedCard };
      commitAction(viewer, act);
    });

    $('volCoverBtn').addEventListener('click', () => {
      if (selectedCard === null) return;
      commitAction(activeViewerSeat(), { type: 'cover', card: selectedCard });
    });

    $('hintBtn').addEventListener('click', () => {
      const viewer = activeViewerSeat();
      const vs = C.createVisibleState(state, viewer);
      const res = AI.evaluate(vs, { level: 5 });
      if (res.best) {
        hintedCard = res.best.card;
        selectedCard = res.best.card;
        showToast(`★ ${res.best.type === 'cover' ? T('cover') : T('play')} ${PC.cardLabel(res.best.card)}`);
        renderAll();
      }
    });
    $('puzzleHintBtn').addEventListener('click', () => $('hintBtn').click());

    $('sortBtn').addEventListener('click', () => {
      prefs.sortMode = prefs.sortMode === 'suit' ? 'rank' : 'suit';
      savePrefs();
      renderAll();
    });

    function toggleEval(opts) {
      evalOn = !evalOn;
      if (evalOn && opts && opts.focusPanel) {
        const pane = $('paneSide');
        if (pane) pane.dataset.sideTab = 'eval';
        for (const b of document.querySelectorAll('.side-tab-btn')) {
          const on = b.dataset.sideTarget === 'eval';
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        }
        if (window.matchMedia && window.matchMedia('(max-width: 959px)').matches) {
          const ws = document.querySelector('.workspace');
          if (ws) ws.dataset.tab = 'eval';
          for (const b of document.querySelectorAll('.mobile-tabs .tab-btn')) {
            b.classList.toggle('active', b.dataset.tabTarget === 'eval');
          }
        }
      }
      renderAll();
    }

    $('undoBtn').addEventListener('click', requestUndo);
    $('redoBtn').addEventListener('click', performRedo);
    $('evalToggleBtn').addEventListener('click', () => toggleEval({ focusPanel: true }));
    $('evalStatusTag').addEventListener('click', () => toggleEval({ focusPanel: false }));
    $('newRoundBtn').addEventListener('click', () => { activePuzzle = null; if (mode === 'puzzle') mode = 'solo'; startNewRound(); });
    $('resultCloseBtn').addEventListener('click', () => { resultDismissed = true; $('roundResult').hidden = true; });
    $('resultNextBtn').addEventListener('click', () => { activePuzzle = null; if (mode === 'puzzle') mode = 'solo'; startNewRound(); });
    $('resultReplayBtn').addEventListener('click', enterReplay);
    $('replayPrevBtn').addEventListener('click', () => applyReplayStep(replayIndex - 1));
    $('replayNextBtn').addEventListener('click', () => applyReplayStep(replayIndex + 1));
    $('replayBackBtn').addEventListener('click', exitReplay);
    $('resultShareBtn').addEventListener('click', openShareDialog);
    $('shareBtn').addEventListener('click', openShareDialog);
    $('help').addEventListener('click', () => $('helpDialog').showModal());
    $('ioBtn').addEventListener('click', openIODialog);
    $('puzzleBtn').addEventListener('click', openPuzzleDialog);
    $('curtainRevealBtn').addEventListener('click', hideCurtain);

    $('resetScoreBtn').addEventListener('click', () => {
      const btn = $('resetScoreBtn');
      if (!resetConfirmArmed) {
        resetConfirmArmed = true;
        btn.textContent = T('confirmReset');
        btn.classList.add('confirm-danger');
        clearTimeout(resetConfirmTimer);
        resetConfirmTimer = setTimeout(() => {
          resetConfirmArmed = false;
          btn.textContent = T('resetScores');
          btn.classList.remove('confirm-danger');
        }, 3000);
        return;
      }
      clearTimeout(resetConfirmTimer);
      resetConfirmArmed = false;
      btn.textContent = T('resetScores');
      btn.classList.remove('confirm-danger');
      const bucket = getStatsBucket();
      bucket.rounds = 0;
      bucket.penalties = [0, 0, 0, 0];
      savePrefs();
      renderScoreboard();
      showToast(T('scoresReset'));
    });

    // Mode dialog wiring
    $('modeBtn').addEventListener('click', () => { syncModeDialog(); $('modeDialog').showModal(); });
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        const m = btn.dataset.mode;
        $('p2pLobbyBox').hidden = m !== 'p2p';
        if (m === 'solo') seatTypes = ['human', 'ai', 'ai', 'ai'];
        else if (m === 'local') seatTypes = ['human', 'human', 'human', 'human'];
        renderSeatConfig();
      });
    }
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        const p = C.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        $('rPlayerCount').value = String(p.playerCount);
        $('rStartSuit').value = p.startSuit;
        $('rAceValue').value = String(p.aceValue);
        $('rVoluntaryCover').checked = p.allowVoluntaryCover;
        $('rZeroCoverBonus').checked = p.zeroCoverBonus;
        $('rPlaySevenFirst').checked = p.playSevenFirst;
        updatePresetButtons();
        renderSeatConfig();
      });
    }
    for (const id of ['rPlayerCount', 'rStartSuit', 'rAceValue', 'rVoluntaryCover', 'rZeroCoverBonus', 'rPlaySevenFirst']) {
      $(id).addEventListener('change', () => { updatePresetButtons(); if (id === 'rPlayerCount') renderSeatConfig(); });
    }
    $('applyModeBtn').addEventListener('click', () => {
      const activeModeBtn = document.querySelector('#modeSegRow .seg-btn.active');
      const nextMode = activeModeBtn ? activeModeBtn.dataset.mode : 'solo';
      assistPolicy = $('assistPolicySelect').value;
      prefs.rules = readDraftRules();
      savePrefs();
      activePuzzle = null;
      $('modeDialog').close();
      if (nextMode === 'p2p') {
        // Keep existing hosted room if already created via #createRoomBtn
        if (mode === 'p2p' && transport && currentRoom && isHostP2P) {
          updateModeBadge();
          renderAll();
          return;
        }
        mode = 'p2p';
        startP2PSession({ isHost: true });
      } else {
        mode = nextMode;
        cleanup({ teardownP2P: true });
        startNewRound();
      }
    });

    $('createRoomBtn').addEventListener('click', () => {
      prefs.rules = readDraftRules();
      savePrefs();
      startP2PSession({ isHost: true, roomCode: P2P.genRoomCode() });
      showToast(fmt('roomCreatedToast', { code: currentRoom }));
    });
    $('joinRoomBtn').addEventListener('click', () => {
      const code = P2P.normalizeRoomCode($('joinRoomInput').value);
      if (code.length < 4) return;
      $('modeDialog').close();
      startP2PSession({ isHost: false, roomCode: code, role: 'player' });
    });
    $('spectateBtn').addEventListener('click', () => {
      const code = P2P.normalizeRoomCode($('joinRoomInput').value);
      if (code.length < 4) return;
      $('modeDialog').close();
      startP2PSession({ isHost: false, roomCode: code, role: 'spectator' });
    });
    $('inviteJoinBtn').addEventListener('click', () => {
      const code = pendingInviteRoom || P2P.normalizeRoomCode($('joinRoomInput').value);
      $('roomInviteDialog').close();
      if (code.length >= 4) startP2PSession({ isHost: false, roomCode: code, role: 'player' });
    });
    $('inviteSpectateBtn').addEventListener('click', () => {
      const code = pendingInviteRoom || P2P.normalizeRoomCode($('joinRoomInput').value);
      $('roomInviteDialog').close();
      if (code.length >= 4) startP2PSession({ isHost: false, roomCode: code, role: 'spectator' });
    });
    $('leaveToAiBtn').addEventListener('click', () => {
      if (transport) transport.leaveVoluntarily();
      cleanup({ teardownP2P: true });
      mode = 'solo';
      seatTypes = ['human', 'ai', 'ai', 'ai'];
      updateModeBadge();
      renderAll();
    });
    $('disconnectBtn').addEventListener('click', () => {
      cleanup({ teardownP2P: true });
      mode = 'solo';
      seatTypes = ['human', 'ai', 'ai', 'ai'];
      startNewRound();
    });

    // Undo request dialog
    $('undoAcceptBtn').addEventListener('click', () => {
      $('undoReqDialog').close();
      if (mode === 'p2p' && transport) transport.broadcast({ type: 'undo_accept', fromSeat: mySeat });
      performUndo(false);
      showToast(T('undoAccepted'));
    });
    $('undoDeclineBtn').addEventListener('click', () => {
      $('undoReqDialog').close();
      if (mode === 'p2p' && transport) transport.broadcast({ type: 'undo_decline', fromSeat: mySeat });
      showToast(T('undoDenied'));
    });

    // Help theme sync
    for (const [id, fn] of [
      ['helpFeltSelect', v => { prefs.felt = v; savePrefs(); applyTheme(); renderAll(); }],
      ['helpFourColor', v => { prefs.fourColor = v; savePrefs(); applyTheme(); renderAll(); }]
    ]) {
      const el = $(id);
      if (el) el.addEventListener('change', e => fn(e.target.type === 'checkbox' ? e.target.checked : e.target.value));
    }
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => { prefs.shellTheme = btn.dataset.swatch || 'warm'; savePrefs(); applyShellTheme(); });
    });
    if ($('helpShellColor')) {
      $('helpShellColor').addEventListener('input', e => { prefs.shellCustomColor = e.target.value; prefs.shellTheme = 'custom'; savePrefs(); applyShellTheme(); });
    }

    // IO Dialog
    $('ioCopyBtn').addEventListener('click', () => copyText($('ioTextarea').value));
    $('ioDownloadBtn').addEventListener('click', () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const urlObj = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', urlObj);
      a.download = 'sevens-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(urlObj), 1000);
    });
    $('ioImportBtn').addEventListener('click', () => {
      try {
        const parsed = C.importRecord($('ioTextarea').value);
        cleanup({ teardownP2P: mode === 'p2p' || mode === 'spectate' });
        state = parsed;
        state.controllerEpoch = controllerEpoch;
        prefs.rules = Object.assign({}, parsed.rules);
        undoStack = [];
        redoStack = [];
        selectedCard = null;
        hintedCard = null;
        activePuzzle = null;
        cryptoVerified = false;
        replayActive = false;
        resultDismissed = false;
        lastEvalCache = null;
        mode = 'solo';
        seatTypes = ['human', 'ai', 'ai', 'ai'];
        $('ioStatus').textContent = T('ioLoaded');
        updateModeBadge();
        renderAll();
        scheduleAI();
        setTimeout(() => $('ioDialog').close(), 350);
      } catch (err) {
        $('ioStatus').textContent = T('ioError') + (err && err.message ? err.message : String(err));
      }
    });

    // Share dialog buttons
    $('shareCopyLinkBtn').addEventListener('click', () => copyText($('shareUrlInput').value));
    $('shareCopyRecordBtn').addEventListener('click', () => copyText(C.exportRecord(state)));
    $('shareNativeBtn').addEventListener('click', async () => {
      try { await navigator.share({ title: T('appTitle'), url: $('shareUrlInput').value }); } catch { /* cancelled */ }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', e => {
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'INPUT') {
        if (!$('helpDialog').open) $('helpDialog').showModal();
      }
    });

    // Fatal error escape hatch (safe full-page replace)
    window.addEventListener('error', ev => showFatal(ev.message));
    window.addEventListener('unhandledrejection', ev => showFatal(ev.reason?.message || String(ev.reason)));
    $('fatalResetBtn').addEventListener('click', () => {
      removeStore(STORE_KEY);
      removeStore(LANG_KEY);
      location.replace(location.href);
    });
    $('fatalReloadBtn').addEventListener('click', () => location.replace(location.href));
  }

  function showFatal(msg) {
    $('fatalMsg').textContent = msg || 'Unknown error';
    $('fatalOverlay').hidden = false;
  }

  // ---- URL Hydration (rules / puzzle / room) ----
  function hydrateFromUrl() {
    const hash = location.hash ? location.hash.slice(1) : '';
    const hp = new URLSearchParams(hash);
    if (hp.get('rules')) {
      try { prefs.rules = C.decodeRules(hp.get('rules')); } catch { /* ignore invalid */ }
    }
    const pzId = hp.get('puzzle');
    if (pzId && loadPuzzle(pzId)) return true;
    const room = new URLSearchParams(location.search).get('room');
    if (room) {
      const code = P2P.normalizeRoomCode(room);
      if (code.length >= 4) {
        $('joinRoomInput').value = code;
        pendingInviteRoom = code;
      }
    }
    return false;
  }

  // ---- Exposed Debug/E2E & Update Hook ----
  window.sevensCanRefresh = () => !state || state.phase === 'round_end' || state.turnNo === 0;
  window.SevensApp = {
    getState: () => ({
      mode,
      preset: C.detectPreset(state.rules),
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      turn: state.turn,
      turnNo: state.turnNo,
      selected: selectedCard,
      handCount: state.hands[activeViewerSeat()] ? state.hands[activeViewerSeat()].length : 0,
      room: currentRoom,
      cryptoVerified,
      evalOn
    }),
    setRulesPreset: key => {
      const p = C.RULE_PRESETS[key];
      if (!p) return false;
      prefs.rules = Object.assign({}, p);
      savePrefs();
      activePuzzle = null;
      mode = 'solo';
      seatTypes = ['human', 'ai', 'ai', 'ai'];
      startNewRound({ rules: prefs.rules });
      return true;
    },
    loadPuzzle,
    startLocalP2P: opts => startP2PSession(Object.assign({ transportMode: 'local' }, opts)),
    exportRecord: () => C.exportRecord(state)
  };

  // ---- Boot ----
  initLanguageSelect();
  applyTheme();
  initPaneResizer();
  bindEvents();
  if (!hydrateFromUrl()) {
    startNewRound({ rules: prefs.rules });
  }
  applyTranslations();
  if (pendingInviteRoom && $('roomInviteDialog')) {
    $('roomInviteTitle').textContent = fmt('roomInviteTitle', { code: pendingInviteRoom });
    $('roomInviteDesc').textContent = fmt('roomInviteDesc', { code: pendingInviteRoom });
    $('roomInviteDialog').showModal();
  }
})();
