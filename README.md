# Sevens Classic (`sevens`)

Play online: [https://peterkuo.github.io/sevens/](https://peterkuo.github.io/sevens/)  
Explore all apps: [https://peterkuo.github.io/webApps/](https://peterkuo.github.io/webApps/)

A classic 3–4 player **Sevens (Fan Tan / 排七)** card game built as a pure static web app with zero external runtime dependencies.

## Features

- **3–4 Player Dynamic Seats**: Solo vs AI, Pass & Play (with fullscreen anti-peek handoff curtain), or Online P2P mixed with AI seats.
- **Full Sevens Rules & Variants**:
  - 4 horizontal suit lanes extending outward from 7 (`A ← 6 [7] 8 → K`).
  - Starting 7 suit (`♠7` default, optional `♥7` / `♣7`).
  - Face-down **Cover** when blocked (only cover count visible to others until showdown; lowest penalty wins).
  - Optional variants inside `☰ Mode`: **Allow voluntary cover**, **Ace = 14 penalty**, **0-cover bonus (-10 pts)**, and **Must play 7s first**.
  - All rule parameters sync into `SEVENS-RECORD v1`, share links, puzzles, and P2P rooms.
- **Human-Ceiling AI (Lv.1–Lv.6)**: Strictly zero peeking — uses only public lanes, cover counts, deduced impossible cards, and own hand. Powered by blocking/monopoly heuristics and zero-allocation CRN Monte Carlo rollouts.
- **Card Tracker & Real-Time Evaluation (`◎ Eval`)**: 4×13 tracker matrix centered on `7` showing lane/hand/own-cover/unknown cards and deduced seat gaps; live ranked play/cover evaluator.
- **10 Tactical Puzzles & Record I/O**: Built-in blocking, buffer preservation, stop-loss cover, and endgame puzzles; copy/download/paste-restore `SEVENS-RECORD v1`.
- **Encrypted P2P with SRA Showdown Proof**: Host-dealt 257-bit SRA cryptographic proof over WebRTC (4-char room code, QR share, up to 8 read-only spectators). Covered cards broadcast only counts during play and are verified against the original deal (`verifyCoverIntegrity`) at showdown.
- **Offline Ready & 18 Languages**: Works offline via Service Worker or downloadable standalone `offline.html` (`Ctrl+S` / `⌘S`).

## Install to Home Screen

- **iPhone / iPad (Safari)**: Open the site → Share → Add to Home Screen → enable Open as Web App.
- **Android (Chrome)**: Open the site → Menu → Install app / Add to Home screen.

## Privacy & License

- Pure casual entertainment using virtual penalty points only (no real money or gambling).
- Public page views only are counted via GoatCounter on `https://peterkuo.github.io/sevens/` (no URL fragments, room codes, or local records).
- Local preferences and cumulative scores stay inside browser storage.
- MIT License — © 2026 TaiOne. *I write under the pen name TaiOne, which sounds like Taiwan.*

## Development & Verification

```bash
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```
