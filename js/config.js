// 部署設定。Google 服務位址固定在此，不接受網址參數或使用者輸入。
export const config = Object.freeze({
  // OAuth Client ID 可以公開；只有建立它的 Google 帳號能登入，且只允許正式網站來源。
  clientId: '26678477551-rdr1du2o636d5v1ml9m5035fngc6pijl.apps.googleusercontent.com',
  gisScriptUrl: 'https://accounts.google.com/gsi/client',
  driveApiBase: 'https://www.googleapis.com/drive/v3',
  scope: 'https://www.googleapis.com/auth/drive.readonly',
});
