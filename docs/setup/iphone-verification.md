# iPhone 實機驗證：逐步說明

依序完成 A 到 D。Google 和 GitHub 的畫面文字可能略有不同，以意思相近的選項為準。

> **不要把以下內容貼到聊天、程式或 GitHub**：密碼、Client Secret、筆記根資料夾 ID。只有 Client ID 可以公開。

## A. Google 設定（在電腦上，約 15 分鐘）

### A1. 建立筆記專用帳號

1. 建立一個新的 Google 帳號，只用於這個系統。
2. 為它開啟兩步驟驗證或 passkey。

建議為這個帳號另開一個瀏覽器設定檔，避免和主帳號混淆。

### A2. 分享筆記資料夾

1. 用**主帳號**在 Google Drive 建立一個測試資料夾，放入一兩個不重要的檔案。測試通過前先不要用真正的筆記。
2. 將它分享給筆記專用帳號，權限選**檢視者**。一般存取權維持「限制」。
3. 用**筆記專用帳號**開啟這個資料夾，確認看得到檔案。
4. 網址中 `/folders/` 後面、`?` 之前的文字就是資料夾 ID。先自行記下，稍後在 iPhone 輸入。

### A3. 建立 Client ID（Personal 模式）

以下全程使用**筆記專用帳號**。Personal 模式只允許建立者本人登入，用錯帳號就要重新建立。

1. 開啟 <https://console.cloud.google.com/auth/overview/personal>，確認右上角是筆記專用帳號。
2. 建立新專案。應用程式類型選 **Web application（網頁應用程式）**。
3. 閱讀並決定是否同意服務條款，再按 Continue。
4. 複製 **Client ID**，格式為 `….apps.googleusercontent.com`。**Client Secret 用不到**，不必下載或保存。
5. 開啟 <https://console.cloud.google.com/auth/clients>，點進剛才的用戶端。
6. 在 **Authorized JavaScript origins（已授權的 JavaScript 來源）** 加入下面這一行並儲存。結尾不要有 `/`，也不要加上 `/MyWebDBMS`：

   ```text
   https://muhand24.github.io
   ```

7. Authorized redirect URIs 留空。設定可能要等幾分鐘才生效。

### A4. 啟用 Drive API

1. 開啟 <https://console.cloud.google.com/apis/library/drive.googleapis.com>。
2. 確認上方選的是剛才的專案，按 **Enable（啟用）**。

如果畫面要求綁定信用卡或付費，先停下來，本系統不需要。

## B. 填入 Client ID

把 Client ID 填進 `js/config.js` 的 `clientId`，執行 `npm test`，再 commit。

## C. GitHub 設定（在電腦上，約 5 分鐘）

1. 確認 GitHub 帳號已啟用 passkey 或兩步驟驗證。能修改這個 repo 的人，就能修改你登入時執行的程式。
2. 在 GitHub 的 **Settings → Emails** 開啟隱藏信箱，以及阻擋會洩漏信箱的推送。
3. 將 `main` 推送到 GitHub。
4. 在 repo 的 **Settings → General → Danger Zone** 把可見性改為 **Public**。從這時起，所有檔案與 commit 歷史都能被任何人看到。
5. 在 repo 的 **Settings → Pages**，Source 選 **Deploy from a branch**，分支選 `main`、資料夾選 `/ (root)`，按 Save。
6. 幾分鐘後開啟 <https://muhand24.github.io/MyWebDBMS/>，應看到 App 畫面。

## D. iPhone 測試（約 10 分鐘）

### D1. 安裝

1. 用 **Safari** 開啟 <https://muhand24.github.io/MyWebDBMS/>。
2. 按「分享」→「加入主畫面」。若出現「以網頁 App 開啟」的選項，請保持開啟。
3. 之後都從**主畫面圖示**開啟。它和 Safari 的資料是分開的。

### D2. 測試清單

先在測試資料夾放入：一個含 `index.html`、第二頁、CSS 與圖片的資料夾（資料夾筆記，第一頁要有通往第二頁的連結，長度超過一個畫面），一個單一的 `.html` 檔，以及一個子資料夾（分類）。

| # | 操作 | 應看到的結果 |
| :-- | :--- | :--- |
| 1 | 從主畫面圖示開啟 | 全螢幕，沒有網址列。升級前用過的裝置仍記得資料夾與清單（若畫面還是舊版，滑掉 App 再開一次） |
| 2 | 首次使用：貼上資料夾連結，按「儲存並同步」，用筆記專用帳號登入 | 視窗自動關閉，列出分類與筆記，筆記標示「未下載」 |
| 3 | 點進分類，再按「返回上層」 | 能正常瀏覽 |
| 4 | 點資料夾筆記 | 需要時先登入；顯示已完成檔案數與大小，完成後自動開啟，CSS 與圖片正常 |
| 5 | 上下捲動、前往第二頁再回來，按「返回」 | 捲動與跳轉正常，清單顯示「已下載」 |
| 6 | 點單檔筆記 | 下載後開啟 |
| 7 | 滑掉 App 重新開啟，點已下載的筆記 | 立即開啟，沒有要求登入 |
| 8 | 滑掉 App，開啟飛航模式並關閉 Wi-Fi，再從圖示開啟 | App 能開啟，已下載的筆記與各頁都能閱讀 |
| 9 | 仍在飛航模式，點一份未下載的筆記 | 說明需要網路 |
| 10 | 關閉飛航模式，下載一份較大的筆記，途中按「取消下載」 | 回到清單，仍是「未下載」；再點一次可以重新下載 |
| 11 | 下次有新版部署後，開啟 App（或從背景切回） | 出現「有新版本」；按「重新載入」後換成新版，已下載的筆記仍在 |
| 12 | 開一份超過一個畫面的筆記，向下捲再向上捲；直向與橫向各試一次 | 工具列收起又出現，內容不跳動；「返回」與標題不被瀏海或動態島遮住，頁尾不被底部橫條遮住；頁首第一行在工具列下方 |
| 13 | 在頂端下拉、在底部上拉（回彈） | 工具列保持顯示，沒有閃動 |
| 14 | 在第二頁捲到中間，切到主畫面或滑掉 App，重開後點同一份筆記（飛航模式再做一次） | 回到同一頁、同一位置 |
| 15 | 回到上次位置的途中立刻自己捲動 | 跟著手指走，不會被拉回去 |
| 16 | 點筆記內的外部網站連結、`mailto:`、`tel:` 連結 | 外部網站開在另一個畫面，關閉後筆記停在原處；郵件與電話交給系統，回來後筆記仍在 |
| 17 | 點指向不存在頁面的連結 | 顯示缺少的路徑；「回到首頁」與「返回」都可用 |
| 18 | 在第二頁由螢幕左緣向右滑（若有反應） | 回到前一頁或沒有動作；之後仍可返回清單、再開啟筆記 |
| 19 | 清單捲到下方，點一份筆記再按「返回」 | 清單停在原本的位置 |

第 2 項登入若失敗，在 Safari 分頁中重試一次，並記下結果。這能分辨是主畫面模式的限制，還是設定問題。

### D3. 回報

提供 iOS 版本、每一項通過或失敗，以及失敗時畫面上的文字。截圖前先遮住資料夾 ID、信箱與檔名。

## 常見問題

| 狀況 | 可能原因 |
| :--- | :--- |
| `origin_mismatch` | A3 第 6 步的來源有誤，或設定還沒生效 |
| `client_user_mismatch` | 登入的帳號不是建立 Client ID 的筆記專用帳號 |
| 無法讀取資料夾 | 資料夾 ID 有誤、沒有分享，或 Drive API 尚未啟用 |
| 登入視窗被瀏覽器擋下 | 在 iPhone 的 Safari 設定中檢查「阻擋彈出式視窗」 |
| 清單是空的 | 資料夾沒有檔案，或登入的帳號沒有權限 |

## 參考資料

- [Google：Personal 模式設定](https://support.google.com/cloud/answer/15544987#personal-mode-onboarding)
- [Google：使用者類型的差異](https://support.google.com/cloud/answer/15549945#user-type-personal)
- [GitHub：設定 Pages 的發布來源](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
