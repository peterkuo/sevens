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
- 網站與離線：`index.html`、`style.css`、`version.js`（`v001`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`、`manifest.webmanifest`、`history/index.json`（`[]`）。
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
- 正式站：`https://peterkuo.github.io/sevens/version.js`（預期 `const RELEASE = 'v001';`）
- 檢查部署：`gh api repos/peterkuo/sevens/pages/builds --jq '.[0] | {status, commit, updated_at, error}'`

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 正式站條件（`https://taione.goatcounter.com/count?p=/sevens/&t=sevens`），本機／離線不送請求。

## 已測項目與結果、實機待測項目
- 詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)：`verify.mjs` **17/17 PASS** 與 6 道品質驗收全數 **PASS**（2,000 局差分、200 局不變量＋40/40 視野隔離＋10/10 題庫對齊 L4/L6、1,500 局同桌 Duplicate 校準 L6 P95=4.97ms、12/12 突變體全殺、SRA 4P/3P 含蓋牌防互換驗收、無頭 Edge 雙視窗 E2E 0 error）。
- 待實機項目：iPhone Safari／Android Chrome 實機安裝與跨網路 WebRTC 對戰測試。

## 已知限制與下一步
- 公開清單一行介紹建議草稿（供總控窗口確認）：
  - 繁中：「經典 3～4 人排七（接龍 7）卡位蓋牌策略撲克，支援 4 軌道接龍、多種變體規則、Lv.1–6 電腦、4×13 記牌表、10 題殘局與加密連線。」
  - 英文：「Classic 3–4 player Sevens (Fan Tan) blocking & cover card game with 4 centered lanes, variants, Lv.1–6 AI, tracker, 10 puzzles, and encrypted P2P.」
