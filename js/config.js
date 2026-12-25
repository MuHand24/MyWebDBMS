// 部署設定。Google 服務位址固定在此，不接受網址參數或使用者輸入。
export const config = Object.freeze({
  // OAuth Client ID 可以公開。尚未建立時留空。
  clientId: '',
  gisScriptUrl: 'https://accounts.google.com/gsi/client',
  driveApiBase: 'https://www.googleapis.com/drive/v3',
  scope: 'https://www.googleapis.com/auth/drive.readonly',
});
