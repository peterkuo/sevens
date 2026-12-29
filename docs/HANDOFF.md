# 排七 (`sevens`) 專案交接

## 目標與使用情境
- 撲克牌類家族第十三款作品，台灣與華人圈超人氣 3～4 人卡位蓋牌策略撲克（排七 / 接龍 7 / Fan Tan）。
- 完整支援 4 人（13×4）與 3 人（18/17/17＝52 張）動態座位、4 條以 7 為中心的接龍軌道、強制／主動蓋牌、多種變體選項（先手 7 花色、A=1/14、零蓋牌脫手獎勵 -10、有 7 必先出 7）、單人對電腦、同機傳玩（全螢幕防偷窺遮罩）、線上 P2P（4 碼房號＋QR＋最多 8 人唯讀觀戰）與離線單檔 `offline.html`（`Ctrl+S`／`⌘S`）。

## 使用者已確認的偏好、專案例外及原因
- 遵循 `POKER-GAME-SPEC.md` 全部 10 項憲法核對清單，無任何省略項。
- 依使用者本次授權：完成 6 道品質驗收與本機 Git 提交後，嘗試一次 `gh repo create peterkuo/sevens` 推送與啟用 GitHub Pages；若遇 HTTP 403 rate limit 則不重試並於本檔留下一鍵補發布指令。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`poker-cards.js`（標準 0..51 SVG 大角標與四色花色）、`mental-poker.js`（257-bit SRA）、`p2p-net.js`（前綴 `taione-svn-`，排除於 `offline.html`）、`qr.js`。
- 核心與 AI：`sevens-core.js`、`sevens-ai.js`、`app.js`、`locales.js`（18 語系）。
- 網站與離線：`index.html`、`style.css`、`version.js`（`v002`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`、`manifest.webmanifest`、`history/index.json`（`[]`）。
- 瀏覽器本地保存鍵：`sevens:v1:state`（偏好＋單／多人分離累計扣分）、`sevens:v1:lang`（手動語系偏好），全數包覆安全 `try/catch`。

## 單檔離線版產生與驗收、授權和素材來源
- 以 `node tools/prepare-preview.mjs`／`node tools/offline.mjs` 產生 `offline.html`，已排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，並保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟）。
- 全部程式、SVG 牌面與 PNG 圖示（`tools/gen-icons.mjs` 金邊數字 7＋接龍雙翼＋松綠絨布）皆為原創自製，採用 MIT License（`LICENSE`，© 2026 TaiOne）。

## 本次更新的通用偏好與範本同步狀態
- 已完整核對 `C:\projects\AGENTS.md`、`webapp-kit/AGENTS.md`、`design.md`、`publishing.md`、`languages.md`、`legal.md`、`POKER-GAME-SPEC.md`、`KNOWLEDGE-POKER.md`。
- 避坑項目全數通過：無 `location.reload`（含註解）、無 `重做`/`讓子`、無裸寫 `src=`/`href=` 變數名、`app.js` 無 `data-text="browserUpdates"`、`directory-names.json` 避開與 `sevens` 同名（`en: "Sevens Classic"`, `fr: "Dominos (7)"`, `tr: "Yedili Kart"`）、零 `-0`、無 BOM UTF-8。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- **待總控窗口同步**：首次收錄至 `webApps` 公開目錄與本機 `webApps.html` 清單尚未執行（留待總控窗口依發布流程統一處理）。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\sevens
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

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 目標儲存庫：`https://github.com/peterkuo/sevens`（公開，預設分支 `main`）
- 正式網址：`https://peterkuo.github.io/sevens/`
- 發布狀態：**本機已提交 (`6e3036882516403642552f05972ac46a28c8685b`)，單次 `gh repo create` 觸發 GitHub secondary rate limit（「You have created too many repositories, too quickly」），依規範未重試。**
- 一鍵補發布指令（待 GitHub 建倉速率限制冷卻後執行）：
```powershell
Set-Location C:\projects\webApp\sevens
gh repo create peterkuo/sevens --public --description "Classic 3-4 player Sevens (Fan Tan) card game with 4 centered suit lanes, variants, Lv.1-6 AI, card tracker, 10 puzzles, and zero-trust Mental Poker P2P." --homepage "https://peterkuo.github.io/sevens/" --source=. --remote=origin --push
gh api -X POST repos/peterkuo/sevens/pages -f 'source[branch]=main' -f 'source[path]=/'
git ls-remote origin refs/heads/main
```

## 如何查核線上版本與本機待發布內容
- 正式站：`https://peterkuo.github.io/sevens/version.js`（預期 `const RELEASE = 'v002';`）
- 檢查部署：`gh api repos/peterkuo/sevens/pages/builds --jq '.[0] | {status, commit, updated_at, error}'`

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 正式站條件（`https://taione.goatcounter.com/count?p=/sevens/&t=sevens`），本機／離線不送請求。

## 已測項目與結果、實機待測項目
- 詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)：`verify.mjs` **17/17 PASS** 與 6 道品質驗收全數 **PASS**（2,000 局差分、200 局不變量＋40/40 視野隔離＋10/10 題庫對齊 L4/L6、1,500 局同桌 Duplicate 校準 L6 P95=4.97ms、12/12 突變體全殺、SRA 4P/3P 含蓋牌防互換驗收、無頭 Edge 雙視窗 E2E 0 error）。
- **2026-12-26 七點式穩定性審查與千局無頭壓測（`tools/state-test.mjs`）**：
  - 最小局部 Diff 修復項目（`sevens-core.js`、`p2p-net.js`、`app.js`）：補齊 `seq`/`controllerEpoch`/`processedReqIds`（終局前冪等、舊序號與過期控制權版本防護）、`createVisibleState`（別名 `sanitizeStateForPlayer`）`Number.isInteger(viewerSeat)` 嚴格守衛與 `matchPenalties`/`START_PEN` 非有限值與小數防穿透、`filterSpectatorMessage` 內建機密黑名單與 `game_cover`/`state_sync` 完整剝除及 WS 關閉防護、`app.js` 集中式 `cleanup()`／`resetRemoteSeatsToAi()`／`scheduleAI()` epoch+turnNo 綁定／Undo+Redo 單調遞增 `seq`／`onPeerJoin` 動態空席分配防碰撞／`loadPuzzle` 與 `ioImportBtn` 清計時器與遮罩／客端遠端 `play` 佔位牌交換與 `showdown_reveal` 終局結算。
  - 驗證結果：`node tools/state-test.mjs` **PASS: [sevens] 1000 games, 0 errors**、`node tools/offline.mjs` 已重建、`node --test tools/verify.mjs` **17/17 PASS**、`stability-lint.mjs` **0 error(s), 0 warn(s)**、`test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-mutation.mjs` **12/12 KILLED**。
  - `[KNOWN_BUGS_CANDIDATE]` [P2P 客端假手牌誤擋他家合法出牌] 客端為維持牌數守恆填入他家佔位假牌時，收到房主權威出牌若仍直呼 `isActionLegal` 檢驗假牌歸屬會靜默丟棄合法遠端出牌導致脫鉤 -> 客端套用遠端出牌應先於他家佔位池交換或改吃權威快照同步，且 `showdown_reveal` 必同步推進 `phase='round_end'` 與結算。
- **2026-12-26 `docs/REVIEW.md` Top 3 與關鍵 Bug 自動化修繕（`v002`）**：
  - 手機首屏與介面重整：將 `.side-toolbar`（`↶ 悔棋 │ ↷ 前進`、`◎ 評估`、`↺ 新局`、`☰ 模式`）移出隱藏側欄至 `.workspace` 共用網格區，使 `<=959px` 主牌桌全程可見且符合 44px 熱區；將 `#language` 移入 `#helpDialog` 頂端使手機 `.topbar` 縮回單列；移除冗餘 `#clearSelBtn`、將 `#sortBtn` 移至 `#seat0` 膠囊列旁、移除 `#modeDialog` 重複 Appearance 區塊；以 10×13px 迷你 SVG 牌背取代 `🂠` Unicode 字元。
  - P2P 與復盤斷鏈修補：非房主最後一手 `cover` 觸發房主還原蓋牌、`finalizeRound` 結算與廣播 `showdown_reveal`；同步推論強制蓋牌 `knownAbsent` 並於攤牌呼叫 `C.verifyCoverIntegrity`；補齊觀戰者 `state_sync` 同步、P2P 雙向悔棋 `undo_accept`/`undo_decline` 與 AI 回合重排、修正 `#createRoomBtn` 與 `#applyModeBtn` 防自毀房號；新增 `?room=ABCD` 一鍵入房／觀戰卡片（`#roomInviteDialog`）。
  - 防誤觸與復盤體驗：`#resultReplayBtn` 實作 `◀ / ▶` 步進復盤與「返回結算」浮動條（`#replayBar`）；`#resetScoreBtn` 改為 3 秒雙擊二次確認；更新 `README.md` 誠實說明房主發牌＋SRA 密碼存證架構。
  - 驗證結果：`offline.html` 已重建（`v002`），`verify.mjs` **17/17 PASS**、`state-test.mjs` **1000 games 0 errors**、`stability-lint.mjs` **0 error / 0 warn**、`test-e2e-edge.mjs` **PASS（含手機工具列可見＋頂欄單列＋`?room=` 邀請卡）**、`stability-smoke.mjs` **5/5 PASS**。
- **2026-12-27 `v004` Wave 2 撲克家族對齊（R163＋側欄調寬＋連線大廳＋R168）**：
  - **`R163` 綠絨桌校準護眼主題**：6 組色票＋自訂 `<input type="color">`（含亮度自動推導表層與 ≥7:1 文字對比）、深色模式記牌器/已出牌/蓋牌/評估/結算全面 token 化（`--suit-red: #ff8c82`、`--suit-black: var(--ink)`、四色花色深色提亮）。
  - **桌機可調寬側欄與容器響應縮放**：新增 `#paneResizer`（`300px–50%` 上限 `640px`、雙擊重設 `344px`、鍵盤可調、記憶持久化）及 `@container sidepane` 階梯放大記牌器與數字。
  - **P2P 連線大廳與規範拉齊**：`#p2pLobbyBox` 補「連線大廳」標題（收斂於 `☰ 模式`、單機首屏純淨）；`#helpDialog` 移至首個 `<dialog>`（`R168`）；`.board-wrap` 改 `flex: 1 1 auto` 清零 `css-flex-zero-basis-board`；對齊 `R105`/`R115`/`R154` 並更新 `version.js`、`index.html`、`offline.html`（`v004`）。
  - **驗收全過**：`verify.mjs` 17/17、`stability-lint` 0 error/0 warn、`differential`/`properties`/`crypto-p2p`/`state-test` (1000 games, 0 errors)、`test-e2e-edge.mjs` (0 errors)、`stability-smoke` 8/8。
- **2026-12-27 `POKER-GAME-SPEC.md` UI/Layout 規範對齊（桌機全滿屏大牌桌＋方位標籤＋偽按鈕消除＋結算關閉鍵）**：
  - 桌機 `>= 960px` 全滿屏大牌桌：`style.css` 採 CSS Grid + `.workspace { display: contents }`（將 `@media (min-width: 960px)` 置於元件基礎樣式之後避免層疊覆蓋），把 `.topbar` 與 `.side-toolbar` 收進右側欄（`308px–344px`）最上方，左側牌桌頂到底 100% 滿屏（實測 `1280×800`：`tableTop=10`、`tableH=782`、`sideW=344`、`0px` 溢出），依寬高放大牌道格與手牌（3 人 17–18 張 `.hand-dense` 防溢出）；手機 `390×844` 維持單列頂列＋工具列＋4 分頁、`0px` 溢出。
  - 18 語系方位一致標示：`locales.js` 補齊 `seatSouth`／`seatWest`／`seatNorth`／`seatEast`／`seatYou`（例：`南家（你）`、`South (You)`）／`seatYouFmt`；`app.js` 統一 `seatLabel()` 同步於牌桌、計分板、記牌表、對局紀錄、結算明細、模式座位設定（含 P2P `mySeat` 與單人／同機／觀戰區分），並放寬 `.seat-name` 防截字。
  - 指標隔離與防偽按鈕：非可出牌道格／內層元素與 `.pcard-svg` 設 `pointer-events: none`；評估面板 `#evalStatusTag` 由 `<span>` 改實作為可點擊 `<button aria-pressed>`（與 `#evalToggleBtn` 共用 `toggleEval()`，開啟時自動切至評估分頁）；結算覆蓋彈窗 `#roundResult` 新增低調 `#resultCloseBtn`（`×`）並以 `resultDismissed` 防止重繪自動復現。
  - 驗證結果：`node tools/offline.mjs` 已重建、`verify.mjs` **17/17 PASS**、`stability-lint.mjs` **0 error(s), 0 warn(s)**、`test-e2e-edge.mjs` **PASS**（`desktop(1280x800)=0px tableTop=10 tableH=782 sideW=344`、`mobile(390x844)=0px`、`seat=南家（你）`、`evalPillToggle=OK`、`resultClose=OK`、`handHitOk=true`、`errors=0`）。
- 待實機項目：iPhone Safari／Android Chrome 實機安裝與跨網路 WebRTC 對戰測試。

## 已知限制與下一步
- 公開清單一行介紹建議草稿（供總控窗口確認）：
  - 繁中：「經典 3～4 人排七（接龍 7）卡位蓋牌策略撲克，支援 4 軌道接龍、多種變體規則、Lv.1–6 電腦、4×13 記牌表、10 題殘局與加密連線。」
  - 英文：「Classic 3–4 player Sevens (Fan Tan) blocking & cover card game with 4 centered lanes, variants, Lv.1–6 AI, tracker, 10 puzzles, and encrypted P2P.」

## v005 回歸檢查

切桌時撤銷單人 AI，防止舊局干預新局。R252 檢查局面與控制權，保留正常單人回合。
