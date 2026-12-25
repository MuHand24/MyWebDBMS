// 介面：串接設定、授權、同步與瀏覽。
import { loadAuth } from './auth.js';
import { initBrowse, refreshBrowse, showCatalog } from './browse.js';
import { RootError, scanCatalog } from './catalog.js';
import { config } from './config.js';
import { parseFolderInput } from './folder-input.js';
import { leaveDownload, loadRecords, noteState, openEntry, setupDownloads } from './downloads.js';
import { getSetting, onStorageBlocked, openStorage, setSetting } from './store.js';
import { watchForUpdates } from './update.js';

const element = (id) => document.getElementById(id);
const folderInput = element('folder-input');
const saveButton = element('save-folder');
const syncButton = element('sync');
const reauthButton = element('reauth');
const show = (id, message) => { element(id).textContent = message; };

let auth = null;
let loadingAuth = false;
let folderId = ''; // 設定的筆記根資料夾
let catalog = null; // 上次完整掃描成功的目錄
let token = null; // { value, expiresAt }，只放在記憶體
const afterSignIn = new Set(); // 登入成功後要接著做的事
let running = null; // 進行中掃描的 AbortController

function updateButtons() {
  saveButton.disabled = !auth;
  reauthButton.disabled = !auth;
  syncButton.disabled = !auth || Boolean(running);
}

function renderLibrary() {
  show('synced-at', catalog
    ? `上次同步：${new Date(catalog.syncedAt).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}`
    : '尚未同步。按「同步」登入並讀取目錄。');
  const notices = [];
  if (catalog && catalog.rootId !== folderId) {
    notices.push('資料夾設定已變更。下方仍是先前資料夾的目錄，新資料夾同步成功後才會取代。');
  } else if (catalog?.rootHasIndex) {
    notices.push('這個資料夾直接含有 index.html，看起來就是一份筆記。建議到「設定」改填它的上一層資料夾。');
  }
  show('notice', notices.join(''));
  showCatalog(catalog);
}

function showLibrary() {
  leaveDownload();
  element('setup').hidden = true;
  element('library').hidden = false;
  renderLibrary();
}

function showSetup() {
  element('setup-title').textContent = folderId ? '設定' : '首次設定';
  element('cancel-setup').hidden = !folderId;
  if (folderId) folderInput.value = folderId;
  show('input-error', '');
  leaveDownload();
  element('library').hidden = true;
  element('setup').hidden = false;
}

function errorMessage(error) {
  if (error instanceof RootError) {
    return error.kind === 'trashed'
      ? '這個資料夾在垃圾桶中。請先在 Drive 還原，或改用其他資料夾。'
      : '這個連結或 ID 指向的是檔案，不是資料夾。';
  }
  const { status, reason = '' } = error;
  if (status === 0) {
    return reason === 'timeout'
      ? 'Google Drive 太久沒有回應，請稍後再試。'
      : '無法連線到 Google Drive，請檢查網路後再試。';
  }
  if (status === 404) return '找不到這個資料夾。請確認連結或 ID 正確，且已分享給登入的帳號。';
  if (status === 429 || /rateLimit/i.test(reason)) return 'Google Drive 的請求太頻繁，請稍後再試。';
  if (status === 403) {
    return 'Google Drive 拒絕讀取。請確認已啟用 Google Drive API、登入時已同意唯讀權限，且帳號有權限讀取這個資料夾。';
  }
  return `同步失敗（HTTP ${status}），請稍後再試。`;
}

async function runScan() {
  const controller = new AbortController();
  running = controller;
  let scanned = 0;
  reauthButton.hidden = true;
  show('auth-status', '');
  show('sync-status', '正在同步…');
  updateButtons();
  try {
    const next = await scanCatalog({
      apiBase: config.driveApiBase,
      token: token.value,
      rootId: folderId,
      signal: controller.signal,
      onProgress: (count) => {
        scanned = count;
        if (running === controller) show('sync-status', `正在同步…已掃描 ${count} 個資料夾`);
      },
    });
    if (running !== controller) return;
    next.syncedAt = Date.now();
    let message = '同步完成。';
    try {
      await setSetting('catalog', next);
      catalog = next;
    } catch {
      message = '無法把目錄保存到裝置，離線時看不到這次的結果。';
      catalog ??= next;
    }
    if (running !== controller) return;
    show('sync-status', message);
    renderLibrary();
  } catch (error) {
    if (running !== controller) return; // 已改用其他資料夾
    if (error.status === 401) {
      token = null;
      reauthButton.hidden = false;
      show('sync-status', `授權已失效，同步暫停（已掃描 ${scanned} 個資料夾）。按「重新授權」後會重新同步。`);
    } else {
      // 登入時沒有勾選唯讀權限：丟掉 token，下次同步才能重新同意。
      if (error.reason === 'insufficientPermissions') token = null;
      show('sync-status', errorMessage(error) + (catalog ? '原有的目錄保持不變。' : ''));
    }
  } finally {
    if (running === controller) running = null;
    updateButtons();
  }
}

const validToken = () => (token && Date.now() < token.expiresAt ? token.value : null);

/** 必須由點擊事件直接呼叫，中途不得 await，否則 iOS 會擋下登入彈窗。 */
function signIn(then) {
  show('auth-status', '');
  token = null;
  afterSignIn.add(then);
  auth.signIn();
}

function requestSync() {
  if (running) return;
  show('auth-status', '');
  if (!navigator.onLine) {
    show('sync-status', '目前離線，請連上網路後再同步。');
    return;
  }
  if (validToken()) runScan();
  else signIn(scanAfterSignIn);
}

function scanAfterSignIn() {
  if (!running) runScan();
}

function onToken(value, expiresIn) {
  // 提早一分鐘視為過期，避免掃描途中失效。
  token = { value, expiresAt: Date.now() + (expiresIn - 60) * 1000 };
  show('auth-status', '');
  const tasks = [...afterSignIn];
  afterSignIn.clear();
  for (const task of tasks) task(value);
}

function onSignInError(message) {
  afterSignIn.clear();
  show('auth-status', message);
}

async function startAuth() {
  if (!config.clientId) {
    show('auth-status', '尚未設定 Client ID。請在 js/config.js 的 clientId 填入 Google Cloud 的 OAuth Client ID。');
  }
  if (auth || loadingAuth) return;
  loadingAuth = true;
  show('gis-status', '正在載入 Google 登入…');
  try {
    auth = await loadAuth(config, { onToken, onError: onSignInError });
    show('gis-status', '');
    updateButtons();
  } catch {
    show('gis-status', '無法載入 Google 登入（可能處於離線狀態）。已保存的目錄與已下載的筆記仍可使用。');
  } finally {
    loadingAuth = false;
  }
}

saveButton.addEventListener('click', () => {
  const { id, error } = parseFolderInput(folderInput.value);
  if (error) {
    show('input-error', error);
    return;
  }
  folderId = id;
  setSetting('folderId', id).catch(() => {}); // 只是記不住設定，不影響同步
  running?.abort();
  running = null;
  reauthButton.hidden = true;
  show('sync-status', '');
  updateButtons();
  showLibrary();
  requestSync();
});

syncButton.addEventListener('click', requestSync);
reauthButton.addEventListener('click', requestSync);
element('open-settings').addEventListener('click', showSetup);
element('cancel-setup').addEventListener('click', showLibrary);
setupDownloads({
  onChange: refreshBrowse,
  session: {
    token: validToken,
    expire: (value) => { if (token?.value === value) token = null; },
    ready: () => Boolean(auth),
    load: startAuth,
    signIn,
  },
});
initBrowse({ onOpen: openEntry, stateOf: noteState });

// 只讀裝置上的資料就顯示目錄，不等待網路或登入。
// 裝置儲存不回應時，仍要能設定與同步。
const fallback = setTimeout(showSetup, 1000);
onStorageBlocked((blocked) => {
  if (blocked) clearTimeout(fallback);
  show('storage-status', blocked ? '請關閉其他開啟中的 MyWebDBMS 分頁或視窗，才能完成資料更新。' : '');
});
openStorage()
  .then(() => Promise.all([getSetting('folderId'), getSetting('catalog'), loadRecords()]))
  .then(([savedId, savedCatalog]) => {
    clearTimeout(fallback);
    if (folderId) return; // 使用者已經另外設定
    folderId = savedId ?? '';
    catalog = savedCatalog ?? null;
    if (folderId) showLibrary();
    else showSetup();
  })
  .catch(() => {
    clearTimeout(fallback);
    if (!folderId) showSetup();
  });

window.addEventListener('online', startAuth);
watchForUpdates().catch(() => {}); // 無法安裝時下次開啟再試
startAuth();
