# MyWebDBMS

在手機、平板與電腦上離線閱讀放在 Google Drive 的 HTML 筆記。目前是第一階段原型，只附範例筆記。規格見 `docs/specs/mywebdbms-v1.md`。

上線網站是純靜態檔案（`index.html`、`app.css`、`sw.js`、`manifest.webmanifest`、`js/`、`icons/`、`sample-note/`），不需建置，可由 GitHub Pages 從 repo 根目錄直接提供。`tests/` 只供開發使用。

## 安裝開發環境

需要 Python 3.14。以下為 Windows 指令（macOS、Linux 請把 `.venv/Scripts/` 換成 `.venv/bin/`）。

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt
```

瀏覽器安裝在專案內的 `.playwright/`：

```sh
# Git Bash、macOS、Linux
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright" .venv/Scripts/python -m playwright install chromium webkit
```

```powershell
# PowerShell
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD\.playwright"; .venv\Scripts\python -m playwright install chromium webkit
```

## 本機啟動

```sh
.venv/Scripts/python tests/server.py --fake   # 假的 Google 服務
.venv/Scripts/python tests/server.py          # 正式設定，連到 Google
```

開啟終端機顯示的網址。假服務模式另會顯示可輸入的假資料夾 ID。

使用真實 Google 帳號時，在 `js/config.js` 的 `clientId` 填入 OAuth Client ID；本機與正式網站使用不同的 Client ID。

## 測試

```sh
.venv/Scripts/python -m pytest
```

同一指令在 Chromium 與 WebKit 執行。只跑一種瀏覽器時加上 `-o addopts="" --browser webkit`。
