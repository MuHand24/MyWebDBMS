# 01: 本機原型

**規格：** `docs/specs/mywebdbms-v1.md`

**What to build:** 使用者在電腦上開啟原型，登入假的 Google 服務、看到 Drive 清單、開啟一份兩頁的假筆記並互相跳轉；離線重新開啟後仍能閱讀。這張工作單同時建立後續共用的測試接縫：在真實瀏覽器操作完整 App，只替換外部的 Google 授權與 Drive API。

**Blocked by:** None (can start immediately)

**Status:** done

- [x] 點擊登入後能取得 token 並顯示清單；GIS 在點擊前已載入，登入由點擊直接觸發
- [x] 假筆記含外部 CSS、JS 與兩個 HTML 頁面，可正常顯示與跳轉
- [x] 主程式與假筆記都已快取，離線重新啟動後仍可使用
- [x] 部署於網站子路徑時仍能運作
- [x] 筆記回應帶有規格所定的 CSP；本機 CSS 與 JS 正常，外部資源被封鎖
- [x] 可加入主畫面，具備 manifest、圖示與 iOS 所需設定
- [x] Google 服務位址不能由網址參數或使用者輸入變更
- [x] 自動測試可用單一指令在 Chromium 與 WebKit 執行；測試工具不屬於上線程式
- [x] 原型不含真實筆記、token、資料夾 ID 或個人信箱
