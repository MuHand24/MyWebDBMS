# MyWebDBMS

在手機、平板與電腦上離線閱讀放在 Google Drive 的 HTML 筆記。目前可以設定筆記根資料夾、同步目錄、離線瀏覽分類、下載並閱讀筆記，以及只下載有變動的檔案來更新已下載的筆記；已下載的筆記不需登入或網路。規格見 `docs/specs/mywebdbms-v1.md`。

上線網站是純靜態檔案（`index.html`、`app.css`、`sw.js`、`manifest.webmanifest`、`js/`、`icons/`），不需建置，可由 GitHub Pages 從 repo 根目錄直接提供。`tests/`、`package.json` 與 `playwright.config.js` 只供開發使用。

## 同步

- 清單的「同步」先完整掃描目錄，成功後再更新所有已下載的筆記；只下載內容有變動的檔案（比對 MD5，沒有時比對修改時間與大小）。閱讀器工具列的「同步」只更新目前這一份。
- 新版全部下載並核對後才切換。中斷、空間不足、授權過期或 App 被關閉時，舊版仍可完整閱讀；清單標示「有更新」，下次同步再補上。
- 閱讀中的筆記被更新時不會打斷，按「重新載入」才換新版。換下的舊版在沒有分頁使用後刪除；瀏覽器不支援 Web Locks 時保留一天。
- 雲端已不存在的筆記，本機副本保留不動。

## 閱讀

- 向下捲動時工具列收起，向上捲動、接近頁面頂端或底部時出現。
- 每份筆記會記住上次的頁面與捲動位置，只保存在這台裝置；頁面已不存在時回到首頁頂端。
- 外部網站連結開在新視窗；指向筆記以外的本站位置不會開啟，並顯示提示。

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

開啟終端機顯示的網址。首次開啟時貼上筆記根資料夾的連結或 ID；假服務模式會顯示可輸入的假資料夾 ID，裡面附有一份範例筆記（`tests/fake_note/`）。埠號被占用時可改用 `npm start -- --port 8080`。

使用真實 Google 帳號時，在 `js/config.js` 的 `clientId` 填入 OAuth Client ID；本機與正式網站使用不同的 Client ID。

## 修改主程式之後

主程式（`sw.js` 的 `SHELL_FILES` 與 `sw.js` 本身）以整組版本快取。任何一個檔案有變動，commit 前都要更新版本：

```sh
npm run shell:update
```

忘記時 `npm test` 會失敗。新增主程式檔案時，也要加入 `SHELL_FILES`。部署後，使用者開啟 App 或回到前景時會看到「有新版本」，按「重新載入」才換新版。

## 測試

```sh
npm test
```

同一指令在 Chromium 與 WebKit 執行。只跑一種瀏覽器時用 `npm test -- --project=webkit`。
