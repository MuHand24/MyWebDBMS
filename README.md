# MyWebDBMS

在手機、平板與電腦上離線閱讀放在 Google Drive 的 HTML 筆記。目前可以設定筆記根資料夾、同步目錄並離線瀏覽分類；筆記的下載與閱讀尚未支援，只能閱讀附帶的範例筆記。規格見 `docs/specs/mywebdbms-v1.md`。

上線網站是純靜態檔案（`index.html`、`app.css`、`sw.js`、`manifest.webmanifest`、`js/`、`icons/`、`sample-note/`），不需建置，可由 GitHub Pages 從 repo 根目錄直接提供。`tests/`、`package.json` 與 `playwright.config.js` 只供開發使用。

## 安裝開發環境

需要 Node.js 26 以上。開發工具只供本機使用，上線網站沒有任何相依套件。

```sh
npm ci
npm run setup
```

`npm run setup` 把測試用的 Chromium 與 WebKit 安裝在專案內的 `.playwright/`，不需設定環境變數。

## 本機啟動

```sh
npm run start:fake   # 假的 Google 服務，埠 8001
npm start            # 正式設定，連到 Google，埠 8000
```

開啟終端機顯示的網址。首次開啟時貼上筆記根資料夾的連結或 ID；假服務模式會顯示可輸入的假資料夾 ID。埠號被占用時可改用 `npm start -- --port 8080`。

使用真實 Google 帳號時，在 `js/config.js` 的 `clientId` 填入 OAuth Client ID；本機與正式網站使用不同的 Client ID。

## 測試

```sh
npm test
```

同一指令在 Chromium 與 WebKit 執行。只跑一種瀏覽器時用 `npm test -- --project=webkit`。
