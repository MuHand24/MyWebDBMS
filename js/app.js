// 介面：串接設定、授權、同步與瀏覽。
import { loadAuth } from './auth.js';
import { initBrowse, refreshBrowse, showCatalog } from './browse.js';
import { RootError, scanCatalog } from './catalog.js';
import { config } from './config.js';
import { revision } from './download.js';
import { parseFolderInput } from './folder-input.js';
import {
  announce, errorMessage as noteError, leaveDownload, loadRecords, noteState, openEntry, records, recordsChanged,
  redownload, removeLocal, setupDownloads, size,
} from './downloads.js';
import { coveredNotes, keeps, loadKeeps, setKeep } from './keep.js';
import { openMenu, setupNoteMenu } from './note-menu.js';
import { getNotes, getSetting, onStorageBlocked, openStorage, setSetting } from './store.js';
import { adoptRoots, createNoteSync, needsSignIn } from './sync.js';
import { watchForUpdates } from './update.js';

const element = (id) => document.getElementById(id);
const folderInput = element('folder-input');
const saveButton = element('save-folder');
const syncButton = element('sync');
const reauthButton = element('reauth');
const cancelButton = element('sync-cancel');
const retryButton = element('sync-retry');
const show = (id, message) => { element(id).textContent = message; };

let auth = null;
let loadingAuth = false;
let folderId = ''; // 設定的筆記根資料夾
let catalog = null; // 上次完整掃描成功的目錄
let token = null; // { value, expiresAt }，只放在記憶體
const afterSignIn = new Map(); // 登入成功後要接著做的事 -> 登入失敗時要做的事
let running = null; // 進行中同步的 AbortController
let paused = null; // 因授權暫停的筆記更新
let current = null; // 正在處理筆記的同步工作
let leftover = null; // 上一次沒有完成的筆記，可以只重試它們

function updateButtons() {
  saveButton.disabled = !auth;
  reauthButton.disabled = !auth;
  syncButton.disabled = !auth || Boolean(running);
  retryButton.disabled = !auth;
  cancelButton.hidden = !running && !paused;
  if (!running) element('sync-overall').hidden = true;
  renderFailures();
}

/** 之後在別處完成（或刪除）的筆記，紀錄版本會和同步開始時不同。 */
const stillPending = ([id, before]) => (revision(records.get(id)) ?? null) === before;

/** 失敗清單與「重試失敗項目」。已經單獨完成的不再列出。 */
function renderFailures() {
  const failed = (leftover?.failures ?? []).filter(({ id }) => stillPending([id, leftover.before.get(id)]));
  element('sync-failures').replaceChildren(...failed.map(({ name, message }) => {
    const item = document.createElement('li');
    item.textContent = `${name}：${message}`;
    return item;
  }));
  retryButton.hidden = Boolean(running || paused) || ![...(leftover?.before ?? [])].some(stillPending);
}

/** 上次同步時間代表目錄與筆記兩者；筆記沒有全部更新時要說明。 */
function syncedAt() {
  const time = new Date(catalog.syncedAt).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' });
  const { notes } = catalog;
  let detail = '';
  if (notes && !notes.complete) detail = '（目錄已更新，筆記尚未全部更新）';
  else {
    // 舊版只記了份數。
    const failed = typeof notes?.failed === 'object'
      ? Object.entries(notes.failed).filter(stillPending).length
      : notes?.failed;
    if (failed) detail = `（目錄已更新，${failed} 份筆記沒有更新成功）`;
  }
  return `上次同步：${time}${detail}`;
}

function renderSyncedAt() {
  show('synced-at', catalog ? syncedAt() : '尚未同步。按「同步」登入並讀取目錄。');
}

function renderLibrary() {
  renderSyncedAt();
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

function begin() {
  const controller = new AbortController();
  running = controller;
  reauthButton.hidden = true;
  show('auth-status', '');
  leftover = null;
  element('sync-overall').hidden = true;
  updateButtons();
  return controller;
}

/** 保存目錄；失敗時回傳 false。 */
async function saveCatalog(next) {
  try {
    await setSetting('catalog', next);
    catalog = next;
    announce();
    return true;
  } catch {
    catalog ??= next;
    return false;
  }
}

function renderOverall({ done, total, name, bytes }) {
  element('sync-overall').hidden = total === 0;
  show('sync-progress', `已完成 ${done} / ${total} 份，已下載 ${size(bytes)}${name ? `。目前：${name}` : ''}`);
  element('sync-bar').max = total || 1;
  element('sync-bar').value = done;
}

/** 依目錄、裝置上的紀錄與離線保留建立筆記同步工作。 */
function noteTask(controller, next, notes, only) {
  const live = () => running === controller;
  return createNoteSync({
    apiBase: config.driveApiBase,
    catalog: next,
    records: notes,
    keeps: keeps(),
    only,
    // 同步途中取消標記的，還沒開始下載就略過。
    wanted: async (id) => {
      await loadKeeps().catch(() => {});
      return coveredNotes(next, keeps()).has(id);
    },
    describe: noteError,
    onProgress: (message) => { if (live()) show('sync-status', message); },
    onOverall: (progress) => { if (live()) renderOverall(progress); },
    onRecords: recordsChanged,
  });
}

async function runScan() {
  const controller = begin();
  let scanned = 0;
  show('sync-status', '正在同步…');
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
    // 目錄掃描成功後才更新筆記。換掉舊目錄前，先記下本機筆記屬於哪個根資料夾（舊版沒有記）。
    await adoptRoots(catalog).catch(() => {});
    // 標記讀不到時沿用已載入的，不因此放棄更新。
    const [records] = await Promise.all([getNotes().catch(() => null), loadKeeps().catch(() => {})]);
    if (running !== controller) return;
    const notes = noteTask(controller, next, records ?? []);
    if (!records || notes.total) next.notes = { complete: false, failed: {} };
    const task = { notes, catalog: next, saved: false };
    if (records) current = task;
    task.saved = await saveCatalog(next);
    // 沒存成功的目錄不拿來改紀錄。
    if (task.saved && records?.length) {
      await adoptRoots(next).then(recordsChanged).catch(() => {});
      if (running !== controller) return;
    }
    renderLibrary();
    if (!records) show('sync-status', '目錄已更新，但讀不到裝置上的筆記紀錄，筆記沒有更新。請關閉 App 重新開啟後再同步。');
    else await updateNotes(controller, task);
  } catch (error) {
    if (running !== controller) return; // 已取消或改用其他資料夾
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
    finish(controller);
  }
}

function finish(controller) {
  if (running === controller) {
    running = null;
    current = null;
  }
  updateButtons();
}

/** 記下沒有完成的筆記：上次同步狀態、失敗清單與重試都以它為準。 */
async function keepLeftover(task, complete) {
  const { notes } = task;
  const before = notes.unfinished();
  const failures = notes.failures();
  leftover = before.size ? { catalog: task.catalog, before, failures } : null;
  task.catalog.notes = {
    complete,
    failed: Object.fromEntries(failures.map(({ id }) => [id, before.get(id)])),
  };
  await saveCatalog(task.catalog);
}

/** 更新與下載筆記。授權失效時暫停，重新授權後從這裡接續。 */
async function updateNotes(controller, task) {
  const { notes, saved } = task;
  current = task;
  controller.signal.addEventListener('abort', () => notes.discard(), { once: true });
  let result;
  try {
    result = await notes.run(token.value);
  } catch (error) {
    if (running !== controller) return;
    if (!needsSignIn(error)) throw error;
    token = null;
    paused = task;
    reauthButton.hidden = false;
    show('sync-status', '授權已失效，同步暫停，筆記尚未全部更新。按「重新授權」後接續，已下載的檔案不必重抓。');
    return;
  }
  if (running !== controller) return;
  if (notes.total || task.catalog.notes) {
    await keepLeftover(task, true);
    if (running !== controller) return;
    navigator.storage?.persist?.().catch(() => {});
  }
  const failures = notes.failures();
  const done = (result.updated ? `已更新 ${result.updated} 份筆記。` : '')
    + (result.downloaded ? `已下載 ${result.downloaded} 份筆記。` : '');
  if (result.stopped) {
    show('sync-status', `裝置空間不足，已停止下載新筆記，有 ${failures.length} 份筆記沒有完成。已下載的筆記不受影響；清出空間後按「重試失敗項目」。${done}`);
  } else if (failures.length) {
    show('sync-status', failures.every(({ known }) => known)
      ? `目錄已更新，但有 ${failures.length} 份筆記更新失敗，仍可閱讀原本的版本。${done}`
      : `目錄已更新，但有 ${failures.length} 份筆記沒有下載或更新成功。${done}`);
  } else if (saved) {
    show('sync-status', `同步完成。${done}`);
  } else {
    show('sync-status', `無法把目錄保存到裝置，離線時看不到這次的結果。${done}`);
  }
  renderLibrary();
}

/** 重新授權後接續，或重試失敗項目時共用。 */
async function continueNotes(makeTask) {
  const controller = begin();
  try {
    const task = await makeTask(controller);
    if (running === controller) await updateNotes(controller, task);
  } catch (error) {
    if (running === controller) show('sync-status', noteError(error));
  } finally {
    finish(controller);
  }
}

function resumeNotes() {
  const task = paused;
  paused = null;
  continueNotes(() => task);
}

/** 只處理失敗與未完成的筆記。 */
function retryNotes() {
  if (running || !leftover) return;
  const retry = leftover;
  continueNotes(async (controller) => {
    await loadKeeps().catch(() => {});
    const notes = await getNotes();
    await recordsChanged();
    const only = new Set([...retry.before].filter(stillPending).map(([id]) => id));
    return { notes: noteTask(controller, retry.catalog, notes, only), catalog: retry.catalog, saved: true };
  });
}

async function cancelSync() {
  const task = current ?? paused;
  const controller = running;
  running = null;
  current = null;
  paused = null;
  controller?.abort();
  reauthButton.hidden = true;
  updateButtons();
  if (!task) {
    show('sync-status', '已取消同步，原有的目錄保持不變。');
    return;
  }
  show('sync-status', '正在取消同步…');
  await task.notes.discard();
  await recordsChanged();
  if (running) return; // 已經開始新的同步
  const { total } = task.notes;
  const rest = [...task.notes.unfinished()].filter(stillPending).length;
  if (total) await keepLeftover(task, rest === 0);
  if (running) return;
  show('sync-status', rest
    ? `已取消同步。已完成 ${total - rest} / ${total} 份筆記，其餘 ${rest} 份尚未更新或下載。`
    : '已取消同步。');
  updateButtons();
  renderLibrary();
}

const validToken = () => (token && Date.now() < token.expiresAt ? token.value : null);

/** 必須由點擊事件直接呼叫，中途不得 await，否則 iOS 會擋下登入彈窗。 */
function signIn(then, failed = () => {}) {
  show('auth-status', '');
  token = null;
  afterSignIn.set(then, failed);
  auth.signIn();
}

/** 必須由點擊事件直接呼叫。 */
function withToken(task) {
  if (running) return;
  show('auth-status', '');
  if (!navigator.onLine) {
    show('sync-status', '目前離線，請連上網路後再同步。');
    return;
  }
  if (validToken()) task();
  else signIn(task);
}

const requestSync = () => withToken(syncAfterSignIn);

function syncAfterSignIn() {
  if (running) return;
  if (paused) resumeNotes();
  else runScan();
}

function onToken(value, expiresIn) {
  // 提早一分鐘視為過期，避免掃描途中失效。
  token = { value, expiresAt: Date.now() + (expiresIn - 60) * 1000 };
  show('auth-status', '');
  const tasks = [...afterSignIn.keys()];
  afterSignIn.clear();
  for (const task of tasks) task(value);
}

function onSignInError(message) {
  const failures = [...afterSignIn.values()];
  afterSignIn.clear();
  show('auth-status', message);
  for (const failed of failures) failed(message);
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
  current = null;
  paused?.notes.discard();
  paused = null;
  leftover = null;
  reauthButton.hidden = true;
  show('sync-status', '');
  updateButtons();
  showLibrary();
  requestSync();
});

/** 標記只寫在裝置上：離線可用，不下載也不登入。 */
async function toggleKeep(id, on, name) {
  const saving = setKeep(id, on);
  refreshBrowse();
  try {
    await saving;
  } catch {
    refreshBrowse();
    show('note-message', '無法把離線保留保存到裝置，請關閉 App 重新開啟後再試。');
    return;
  }
  announce();
  if (!on) {
    show('note-message', `已取消「${name}」的離線保留。已下載的筆記仍保留在這台裝置。`);
    return;
  }
  const missing = [...coveredNotes(catalog, new Set([id]))].filter((note) => !records.has(note)).length;
  show('note-message', `已將「${name}」設為離線保留。${missing
    ? `尚未下載的 ${missing} 份筆記會在下次同步時下載。`
    : '之後新增或有變動的筆記會在同步時下載。'}`);
}

/** 另一個分頁可能換了目錄。 */
async function reloadCatalog() {
  const [savedId, saved] = await Promise.all([getSetting('folderId'), getSetting('catalog')]).catch(() => []);
  if (!running && savedId) folderId = savedId;
  if (running || !saved || (saved.syncedAt === catalog?.syncedAt && saved.rootId === catalog?.rootId
    && JSON.stringify(saved.notes) === JSON.stringify(catalog?.notes))) return;
  catalog = saved;
  renderLibrary();
}

syncButton.addEventListener('click', requestSync);
reauthButton.addEventListener('click', requestSync);
cancelButton.addEventListener('click', cancelSync);
retryButton.addEventListener('click', () => withToken(retryNotes));
element('open-settings').addEventListener('click', showSetup);
element('cancel-setup').addEventListener('click', showLibrary);
setupDownloads({
  onChange: () => {
    refreshBrowse();
    if (catalog) renderSyncedAt();
    renderFailures();
  },
  onRemote: reloadCatalog,
  syncing: () => current?.notes.activeId(),
  session: {
    token: validToken,
    expire: (value) => { if (token?.value === value) token = null; },
    ready: () => Boolean(auth),
    load: startAuth,
    signIn,
  },
});
setupNoteMenu({
  redownload,
  remove: async (id, title) => {
    try {
      await removeLocal(id);
      show('note-message', `已刪除「${title}」的本機副本。`);
    } catch {
      show('note-message', `無法刪除「${title}」的本機副本，請關閉 App 重新開啟後再試。`);
    }
  },
});
initBrowse({
  onOpen: openEntry,
  stateOf: noteState,
  records: () => records,
  keeps,
  onKeep: toggleKeep,
  onMore: openMenu,
});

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
