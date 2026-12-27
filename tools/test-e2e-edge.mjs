// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const require = createRequire(import.meta.url);

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'svn-edge-'));
const debugPort = 9300 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch { /* ignore */ }
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  }

  // ---- 1. Desktop 1280x800 single-page dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(800);

  const dInfo = await desk.client.eval(`(() => {
    const tbl = document.querySelector('.pane-table').getBoundingClientRect();
    const top = document.querySelector('.topbar').getBoundingClientRect();
    const side = document.querySelector('.pane-side').getBoundingClientRect();
    const handCards = document.querySelectorAll('#playerHand .card-btn');
    const midCard = handCards[Math.floor(handCards.length / 2)];
    const cr = midCard ? midCard.getBoundingClientRect() : null;
    const hitEl = cr ? document.elementFromPoint(cr.left + cr.width * 0.5, cr.top + cr.height * 0.6) : null;
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      tableTop: Math.round(tbl.top),
      tableHeight: Math.round(tbl.height),
      tableWidth: Math.round(tbl.width),
      tableRight: Math.round(tbl.right),
      topbarLeft: Math.round(top.left),
      topbarBottom: Math.round(top.bottom),
      sideWidth: Math.round(side.width),
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      laneSlots: document.querySelectorAll('#sevensBoard .lane-slot').length,
      handSvgCount: document.querySelectorAll('#playerHand svg.pcard-svg').length,
      handHitOk: !!hitEl && (hitEl === midCard || midCard.contains(hitEl)),
      seat0Name: document.getElementById('seat0Name')?.textContent,
      scoreboardText: document.getElementById('scoreboardGrid')?.textContent || '',
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
      trackerCells: document.querySelectorAll('#deckMatrix .dm-cell').length
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.ok(dInfo.tableTop <= 24, `Desktop left table must start at top (got ${dInfo.tableTop}px)`);
  assert.ok(dInfo.tableHeight >= 750, `Desktop left table must span full height (got ${dInfo.tableHeight}px)`);
  assert.ok(dInfo.topbarLeft >= dInfo.tableRight - 2, `Desktop topbar must be tucked inside right column (topbar.left=${dInfo.topbarLeft}, table.right=${dInfo.tableRight})`);
  assert.ok(dInfo.sideWidth >= 300 && dInfo.sideWidth <= 350, `Desktop right sidebar width out of range (${dInfo.sideWidth}px)`);
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.laneSlots, 52);
  assert.equal(dInfo.handSvgCount, 13);
  assert.equal(dInfo.handHitOk, true, 'Hand card center must be hit-testable');
  assert.equal(dInfo.trackerCells, 52);
  assert.equal(dInfo.seat0Name, '南家（你）', `Expected 南家（你） on seat0, got ${dInfo.seat0Name}`);
  assert.match(dInfo.scoreboardText, /南家（你）/, 'Scoreboard must display 南家（你）');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // R163 shell themes, R168 dialog order, R100 language in Help, resizable sidebar check
  assert.equal(await desk.client.eval(`!document.querySelector('header .lang-select')`), true, 'R100: #language must not be in header');
  assert.equal(await desk.client.eval(`document.querySelector('dialog')?.id`), 'helpDialog', 'R168: helpDialog must be first <dialog>');
  const rzCheck = await desk.client.eval(`(() => {
    const rz = document.getElementById('paneResizer');
    const before = document.querySelector('.topbar').getBoundingClientRect().width;
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    const after = document.querySelector('.topbar').getBoundingClientRect().width;
    const dmH = document.querySelector('#deckMatrix .dm-cell')?.getBoundingClientRect().height || 0;
    rz.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const reset = document.querySelector('.topbar').getBoundingClientRect().width;
    return { before, after, dmH, reset };
  })()`);
  assert.ok(rzCheck.after >= rzCheck.before + 50, 'Sidebar resizer must widen sidebar: ' + JSON.stringify(rzCheck));
  assert.ok(rzCheck.dmH >= 25, 'Tracker matrix cells must scale up when widened: ' + JSON.stringify(rzCheck));
  assert.ok(Math.abs(rzCheck.reset - 344) <= 2, 'Double-click resizer must reset to 344px: ' + JSON.stringify(rzCheck));
  const shCheck = await desk.client.eval(`(() => {
    document.getElementById('help').click();
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="moss"]').click();
    const moss = document.documentElement.dataset.shell + ':' + document.documentElement.dataset.themeTone;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]').click();
    const dark = document.documentElement.dataset.shell + ':' + document.documentElement.dataset.themeTone;
    const inp = document.getElementById('helpShellColor');
    inp.value = '#182430'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    const custom = document.documentElement.dataset.shell + ':' + document.documentElement.dataset.themeTone;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    document.getElementById('helpDialog').close();
    document.getElementById('modeBtn').click();
    document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();
    const lobbyTitle = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent;
    document.getElementById('modeDialog').close();
    return { moss, dark, custom, lobbyTitle };
  })()`);
  assert.equal(shCheck.moss, 'moss:light');
  assert.equal(shCheck.dark, 'pineDark:dark');
  assert.equal(shCheck.custom, 'custom:dark');
  assert.equal(shCheck.lobbyTitle, '連線大廳', 'P2P lobby title must be localized in Mode menu');

  // Switch preset to 3-player and verify 2 opponent slots + 17/18 hand
  await desk.client.eval(`window.SevensApp.setRulesPreset('three')`);
  await wait(250);
  const p3 = await desk.client.eval(`({
    preset: window.SevensApp.getState().preset,
    seat3Hidden: document.getElementById('seat3').hidden,
    handCnt: window.SevensApp.getState().handCount
  })`);
  assert.equal(p3.preset, 'three');
  assert.equal(p3.seat3Hidden, true);
  assert.ok(p3.handCnt === 17 || p3.handCnt === 18);

  // Switch to Tactical Cover preset, load p1-block-spade8, open Eval & verify #evalStatusTag real toggle button + Share QR
  await desk.client.eval(`window.SevensApp.loadPuzzle('p1-block-spade8')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('sideTabEval').click(); document.getElementById('evalToggleBtn').click()`);
  await wait(250);
  const evalCheck1 = await desk.client.eval(`(() => {
    const pill = document.getElementById('evalStatusTag');
    return {
      tag: pill?.tagName,
      pressed: pill?.getAttribute('aria-pressed'),
      text: pill?.textContent?.trim(),
      bodyLen: document.getElementById('evalBody')?.textContent?.length || 0,
      evalOn: window.SevensApp.getState().evalOn
    };
  })()`);
  assert.equal(evalCheck1.tag, 'BUTTON', '#evalStatusTag must be a real <button>');
  assert.equal(evalCheck1.evalOn, true);
  assert.equal(evalCheck1.pressed, 'true');
  assert.equal(evalCheck1.text, '開');
  assert.ok(evalCheck1.bodyLen > 5);

  // Click #evalStatusTag itself to toggle OFF, then back ON
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  const evalCheckOff = await desk.client.eval(`({
    evalOn: window.SevensApp.getState().evalOn,
    pressed: document.getElementById('evalStatusTag')?.getAttribute('aria-pressed'),
    text: document.getElementById('evalStatusTag')?.textContent?.trim()
  })`);
  assert.equal(evalCheckOff.evalOn, false, '#evalStatusTag click must toggle eval OFF');
  assert.equal(evalCheckOff.pressed, 'false');
  assert.equal(evalCheckOff.text, '關');

  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`window.SevensApp.getState().evalOn`), true);

  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(250);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Verify #ioDialog SEVENS-RECORD v1 restore + round result × close button
  const C = require('../sevens-core.js');
  const AI = require('../sevens-ai.js');
  const finState = C.createRound({ rules: C.RULE_PRESETS.classic, dealer: 3 });
  while (finState.phase === 'playing') {
    const vs = C.createVisibleState(finState, finState.turn);
    C.applyAction(finState, finState.turn, AI.chooseAction(vs, 1));
  }
  const finRec = C.exportRecord(finState);

  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^SEVENS-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`window.SevensApp.getState().phase`), 'playing');

  // Import completed round record and verify compass labels + × close button on #roundResult
  await desk.client.eval(`document.getElementById('ioBtn').click(); document.getElementById('ioTextarea').value = ${JSON.stringify(finRec)}; document.getElementById('ioImportBtn').click()`);
  await wait(450);
  const resInfo = await desk.client.eval(`(() => {
    const ov = document.getElementById('roundResult');
    const closeBtn = document.getElementById('resultCloseBtn');
    return {
      phase: window.SevensApp.getState().phase,
      overlayVisible: !!ov && !ov.hidden,
      hasClose: !!closeBtn && closeBtn.tagName === 'BUTTON',
      scoresText: document.getElementById('resultScores')?.textContent || '',
      showdownText: document.getElementById('showdownDetails')?.textContent || ''
    };
  })()`);
  assert.equal(resInfo.phase, 'round_end');
  assert.equal(resInfo.overlayVisible, true, 'Finished round must show #roundResult overlay');
  assert.equal(resInfo.hasClose, true, '#roundResult must have × close <button>');
  assert.match(resInfo.scoresText, /南家（你）/, 'Result scores must label 南家（你）');
  assert.match(resInfo.showdownText, /南家（你）/, 'Showdown details must label 南家（你）');

  await desk.client.eval(`document.getElementById('resultCloseBtn').click(); document.getElementById('sortBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, '× close button must dismiss #roundResult and stay hidden after re-render');

  // ---- 2. Mobile 390x844 + 4 lightweight tabs preserve selection + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(650);
  await mob.client.eval(`window.SevensApp.loadPuzzle('p1-block-spade8')`);
  await wait(200);

  const mOverflow0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOverflow0 <= 0, `Mobile table overflow: ${mOverflow0}px`);

  // Verify core toolbar (Undo / Eval / New / Mode) is visible on mobile table view (>= 40px tap height)
  const mTool = await mob.client.eval(`(() => {
    const bar = document.querySelector('.side-toolbar');
    const modeR = document.getElementById('modeBtn')?.getBoundingClientRect();
    const evalR = document.getElementById('evalToggleBtn')?.getBoundingClientRect();
    const topR = document.querySelector('.topbar')?.getBoundingClientRect();
    return {
      barVisible: !!bar && getComputedStyle(bar).display !== 'none',
      modeH: modeR ? modeR.height : 0,
      evalW: evalR ? evalR.width : 0,
      topH: topR ? topR.height : 999
    };
  })()`);
  assert.equal(mTool.barVisible, true, 'Mobile table must show core toolbar');
  assert.ok(mTool.modeH >= 40 && mTool.evalW > 30, 'Mobile toolbar buttons must be visible & tappable');
  assert.ok(mTool.topH <= 56, `Mobile topbar should stay single-row (got ${mTool.topH}px)`);

  // Select H9 (id = 2*13 + 8 = 34)
  await mob.client.eval(`document.querySelector('#playerHand .card-btn[data-card="34"]').click()`);
  await wait(100);
  const selBefore = await mob.client.eval(`window.SevensApp.getState().selected`);
  assert.equal(selBefore, 34);

  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  const selAfter = await mob.client.eval(`window.SevensApp.getState().selected`);
  assert.equal(selAfter, selBefore, 'Switching 4 mobile tabs must preserve selected card!');

  // ---- 3. Dual-window same-browser P2P (4-player SRA 13-card deal!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(450);
  await host.client.eval(`window.SevensApp.setRulesPreset('classic'); window.SevensApp.startLocalP2P({ isHost: true, roomCode: 'SV77', role: 'player' })`);
  await wait(600);
  await guest.client.eval(`window.SevensApp.startLocalP2P({ isHost: false, roomCode: 'SV77', role: 'player' })`);
  await wait(600);
  const hs = await host.client.eval(`window.SevensApp.getState()`);
  const gs = await guest.client.eval(`window.SevensApp.getState()`);
  assert.equal(hs.room, 'SV77');
  assert.equal(gs.room, 'SV77');
  assert.equal(hs.cryptoVerified, true, 'Host SRA proof must verify');
  assert.equal(gs.handCount, 13, 'Guest must receive 13 private cards');

  // ---- 4. ?room=AB12 quick-join invite dialog ----
  const inv = await openTab(url + '?lang=zh-TW&room=AB12');
  watchErrors(inv.client, 'invite');
  await wait(500);
  const invOpen = await inv.client.eval(`({
    open: !!document.getElementById('roomInviteDialog')?.open,
    title: document.getElementById('roomInviteTitle')?.textContent || ''
  })`);
  assert.equal(invOpen.open, true, '?room= must auto-open quick-join invite dialog');
  assert.match(invOpen.title, /AB12/);
  inv.client.close();

  // ---- 5. Standalone offline.html (file://) smoke ----
  const off = await openTab('file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/'));
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#sevensBoard .lane-slot').length`), 52);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px tableTop=${dInfo.tableTop} tableH=${dInfo.tableHeight} sideW=${dInfo.sideWidth}, mobile(390x844)=${mOverflow0}px, seat=南家（你）, evalPillToggle=OK, resultClose=OK, 4-tabs-keep-sel=OK, 4-lanes=52, 3P=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, io=OK, p2p-sra=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
