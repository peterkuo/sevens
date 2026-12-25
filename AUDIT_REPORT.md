# 排七 (`sevens`) v001 品質驗收報告 (`AUDIT_REPORT.md`)

- 驗收日期：2026-12-25
- 版本：`v001`
- 驗收環境：Node.js v24.20.0 + Microsoft Edge Headless CDP（Windows PowerShell 5.1）

## 1. `webapp-kit` 靜態驗證（`node --test tools/verify.mjs`）
- 結果：**17 / 17 PASS**（164ms）
- 涵蓋：18 語系完整翻譯與語言優先序（`hant`/`hans` 先於地區）、無重複 `id`、撲克憲法與避坑守衛（無 `重做` / `讓子` / `location.reload` / `browserUpdates` / 外部 CDN）、`offline.html` 單檔完整授權與排除 `p2p-net.js`、`Ctrl+S`/`⌘S` 下載快捷鍵、Service Worker 本地快取完整性、`directory-names.json` 驗名、GoatCounter `/sevens/` 隱私隔離、`history/index.json`（`[]`）、`preview.mjs` 放行清單、`QrEncode` 直接呼叫、全部 JS 語法與 52 張 `PokerCards` 雙向唯一編解碼。

## 2. 6 道撲克品質驗收

| Gate | 腳本 | 結果 | 關鍵數據 |
| --- | --- | --- | --- |
| Gate 1 獨立 Reference Model 差分 | `tools/test-differential.mjs` | **PASS** | 2,000 局 × 5 組變體（classic / tactical / 3P / H7+A=14+0-cover / C7+voluntary+A=14+7-first），46,434 次蓋牌、274 次零蓋牌獎勵、`SEVENS-RECORD v1`（含 `START_PEN` 與 `ROUNDS`）還原全一致 |
| Gate 2 不變量、視野隔離與題庫 | `tools/test-properties.mjs` | **PASS** | 200 局 52 張守恆、零 `-0`、`knownAbsent` 雙向正確性、40/40 AI 視野零洩漏（洗亂他家手牌＋他家蓋牌決策完全相同）、觀戰隱藏所有蓋牌與暗牌、**10/10 題庫皆同時對齊 Lv.4 與 Lv.6**、`verifyConservation` 攔截缺牌、匯入拒絕重複牌與錯誤標頭 |
| Gate 3 同桌複式輪換校準 | `tools/calibrate-levels.mjs` | **PASS** | 1,500 局同桌 2v2 交換座位 Duplicate 校準，0% 非法出牌；平均扣分與勝率全線單調遞增（下表） |
| Gate 4 隔離定向 Mutation | `tools/test-mutation.mjs` | **PASS** | **12 / 12 KILLED (100%)** |
| Gate 5 SRA 加密與 P2P 對抗 | `tools/test-crypto-p2p.mjs` | **PASS** | 4P（13×4）＋3P（18/17/17）SRA 加解密往返、終局蓋牌完整性反互換驗證、5/5 竄改全攔截（洗牌／金鑰／換鎖／質數／蓋牌偷換）、離線交接金鑰、`taione-svn-` 前綴、`filterSpectatorMessage` 嚴格剝除蓋牌牌面與槽位 |
| Gate 6 實機瀏覽器雙視窗 E2E | `tools/test-e2e-edge.mjs` | **PASS** | 桌機 `1280×800` 0px 溢出、手機 `390×844` 0px 溢出、4 輕分頁切換保留選牌、4 條以 7 為中心軌道 52 格、3 人模式隱藏多餘座位、QR `<svg>` 184×184 可見、`SEVENS-RECORD v1` 貼上還原、雙分頁 P2P SRA 13 張發牌、離線 `file://` 單檔正常，**0 console error / 0 pageerror** |

### Gate 3 分級校準明細（同桌 Duplicate 2v2 交換座位，1,500 局）
| 對決 | 平均扣分（低者勝） | 差值 Δ | 勝率 |
| --- | --- | --- | --- |
| Lv.2 vs Lv.1 | 8.38 vs 12.36 | -3.98 | 54.8% vs 45.2% |
| Lv.3 vs Lv.2 | 6.94 vs 11.77 | -4.83 | 65.4% vs 34.6% |
| Lv.4 vs Lv.3 | 14.04 vs 15.06 | -1.02 | 51.3% vs 48.7% |
| Lv.5 vs Lv.4 | 12.28 vs 12.56 | -0.28 | 52.0% vs 48.0% |
| Lv.6 vs Lv.5 | 12.41 vs 12.69 | -0.28 | 51.5% vs 48.5% |

- 思考時間 P95（ms）：`L1=0`、`L2=0`、`L3=0`、`L4=0.01`、`L5=1.77`、`L6=4.97`（遠低於 L1–L5 ≤ 400ms、L6 ≤ 1000ms 上限）。

## 3. 待實機驗收項目
- iPhone Safari / Android Chrome 實機觸控、加入主畫面與跨網路 WebRTC 對戰測試。
