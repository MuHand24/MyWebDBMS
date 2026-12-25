# 02: iPhone 實機驗證

**規格：** `docs/specs/mywebdbms-v1.md`

**What to build:** 使用者依照逐步說明完成 Google 與 GitHub 設定，從 iPhone 主畫面圖示登入真實 Google 帳號、讀到 Drive 清單，並在飛航模式閱讀假筆記。結果決定正式版的登入方式。這是關卡，未通過前不開始後續工作單。

**Blocked by:** 01（本機原型）

**Status:** 已通過（使用者於 2026-12-26 回報 iPhone 主畫面測試全部通過）；剩餘未勾選項目待使用者確認

- [x] 提供逐步說明（`docs/setup/iphone-verification.md`）：筆記專用帳號、檢視者分享、Drive API、Personal 模式的 Client ID、GitHub Pages
- [x] 公開前檢查所有檔案與 commit 歷史，且 commit 使用 GitHub noreply 信箱
- [x] commit、push 與公開 repo 都先取得使用者同意
- [ ] GitHub 帳號已啟用 passkey 或 2FA，且沒有其他 Pages 網站
- [x] 從 iPhone 主畫面圖示可登入並讀取真實 Drive 清單
- [x] token 過期或重新啟動 App 後可再次授權
- [x] iPhone 上兩頁筆記可跳轉，CSP 確實封鎖外部資源
- [x] 飛航模式下，從主畫面重新啟動後仍可閱讀
- [x] 彈窗登入在主畫面模式可用，因此不需驗證整頁跳轉與 Safari 分頁備案
- [ ] 將 iOS 版本、測試結果與採用的登入方式記錄到規格
