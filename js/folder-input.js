// 由使用者貼上的文字取出資料夾 ID。貼上的網址只用來取 ID，絕不當作請求位址。
const ID = /^[A-Za-z0-9_-]+$/;
const FOLDER_PATH = /^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)\/?$/;
const FILE_PATH = /^\/(?:u\/\d+\/)?(?:file|document|spreadsheets|presentation|forms)\//;
const UNRECOGNIZED = '無法辨識。請貼上 Google Drive 的資料夾連結，或資料夾 ID。';

/** 回傳 { id } 或 { error }。 */
export function parseFolderInput(text) {
  const value = text.trim();
  if (!value) return { error: '請先輸入筆記根資料夾的連結或 ID。' };
  if (ID.test(value)) return { id: value };

  let url;
  try {
    url = new URL(value.startsWith('drive.google.com/') ? `https://${value}` : value);
  } catch {
    return { error: UNRECOGNIZED };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: UNRECOGNIZED };
  if (url.hostname === 'docs.google.com') return { error: '這是檔案連結。請改貼資料夾的連結。' };
  if (url.hostname !== 'drive.google.com') return { error: '只接受 drive.google.com 的資料夾連結，或資料夾 ID。' };
  if (FILE_PATH.test(url.pathname)) return { error: '這是檔案連結。請改貼資料夾的連結。' };

  const id = url.pathname === '/open' ? url.searchParams.get('id') : FOLDER_PATH.exec(url.pathname)?.[1];
  return id && ID.test(id) ? { id } : { error: UNRECOGNIZED };
}
