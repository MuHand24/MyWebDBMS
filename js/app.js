// 介面：串接授權、Drive 清單與範例筆記。
import { loadAuth } from './auth.js';
import { config } from './config.js';
import { isFolderId, listFolder } from './drive.js';
import { openNote } from './reader.js';
import { prepareSampleNote, sampleNote } from './sample-note.js';
import { getSetting, setSetting } from './store.js';

const element = (id) => document.getElementById(id);
const folderInput = element('folder-id');
const signInButton = element('sign-in');
const show = (id, message) => { element(id).textContent = message; };

let auth = null;
let loadingAuth = false;

function driveErrorMessage(error) {
  if (!error.status) return '無法連線到 Google Drive，請檢查網路後再試。';
  if (error.status === 403 || error.status === 404) return '無法讀取這個資料夾。請確認 ID 正確、已分享給登入的帳號，且已啟用 Google Drive API。';
  return `讀取清單失敗（HTTP ${error.status}），請稍後再試。`;
}

async function showList(token) {
  show('auth-status', '');
  show('drive-status', '正在讀取清單…');
  element('drive-list').replaceChildren();
  try {
    const files = await listFolder(config.driveApiBase, token, folderInput.value.trim());
    element('drive-list').replaceChildren(...files.map((file) => {
      const item = document.createElement('li');
      const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
      item.textContent = isFolder ? `📁 ${file.name}` : file.name;
      return item;
    }));
    show('drive-status', files.length ? `共 ${files.length} 個項目` : '清單是空的，或這個帳號沒有讀取權限。');
  } catch (error) {
    show('drive-status', '');
    // 原型不保留 token，重新登入即取得新的。
    if (error.status === 401) show('auth-status', '授權已失效，請再按一次登入。');
    else show('drive-status', driveErrorMessage(error));
  }
}

async function startAuth() {
  if (!config.clientId) {
    show('auth-status', '尚未設定 Client ID。請在 js/config.js 的 clientId 填入 Google Cloud 的 OAuth Client ID。');
  }
  if (auth || loadingAuth) return;
  loadingAuth = true;
  show('gis-status', '正在載入 Google 登入…');
  try {
    auth = await loadAuth(config, {
      onToken: showList,
      onError: (message) => show('auth-status', message),
    });
    show('gis-status', '');
    signInButton.disabled = !auth;
  } catch {
    show('gis-status', '無法載入 Google 登入（可能處於離線狀態）。範例筆記仍可閱讀。');
  } finally {
    loadingAuth = false;
  }
}

signInButton.addEventListener('click', () => {
  const folderId = folderInput.value.trim();
  show('auth-status', '');
  if (!isFolderId(folderId)) {
    show('drive-status', folderId ? '資料夾 ID 格式不正確。' : '請先輸入筆記根資料夾 ID。');
    return;
  }
  show('drive-status', '');
  setSetting('folderId', folderId).catch(() => {}); // 只是記不住 ID，不影響登入
  auth.signIn();
});

element('open-sample').addEventListener('click', () => openNote(sampleNote));

async function startNote() {
  try {
    await prepareSampleNote();
    element('open-sample').disabled = false;
    show('note-status', '可離線閱讀');
  } catch {
    show('note-status', '無法準備離線內容。請連上網路後重新開啟。');
  }
}

// 不等待裝置儲存：IndexedDB 不回應時，筆記與登入仍須可用。
getSetting('folderId').then((saved) => {
  if (saved && !folderInput.value) folderInput.value = saved;
}).catch(() => {});

window.addEventListener('online', startAuth);
startNote();
startAuth();
