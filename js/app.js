// 介面：串接設定、授權、同步與瀏覽。
import { loadAuth } from './auth.js';
import {
  clearSearch, currentTab, initBrowse, noteMenuInfo, refreshBrowse, refreshContent, refreshKeepingPlace, showCatalog,
  showTab,
} from './browse.js';
import { RootError, scanCatalog } from './catalog.js';
import { config } from './config.js';
import { ask } from './confirm.js';
import { revision } from './download.js';
import { checkExport, closeExport, openExport } from './export.js';
import { favorites, setFavorite } from './favorite.js';
import { parseFolderInput } from './folder-input.js';
import {
  announce, errorMessage as noteError, forgetRecords, leaveDownload, loadRecords, noteState, openEntry, records,
  recordsChanged, redownload, removeLocal, setupDownloads, size, stopDownloads, downloadShown,
} from './downloads.js';
import { coveredNotes, keeps, loadKeeps, setKeep } from './keep.js';
import { openMenu, setupNoteMenu } from './note-menu.js';
import { removeAllData } from './library.js';
import { resumePreviews, suspendPreviews } from './preview.js';
import { closeReader, leaveReader, readingNote, showFavorite, showUpdate } from './reader.js';
import { clearRecent } from './recent.js';
import { resumeIndex, setupIndex, suspendIndex, updateIndex } from './search-index.js';
import { lossSummary, renderSpace, setupSpace } from './space.js';
import {
  clearStorage, getNotes, getSetting, onStorageBlocked, openStorage, setSetting, writesSettled,
} from './store.js';
import { adoptRoots, createNoteSync, needsSignIn } from './sync.js';
import { askOtherTabs, onTabRequest } from './tabs.js';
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
let signedOut = false; // 登出後還沒有再要求登入
let running = null; // 進行中同步的 AbortController
let paused = null; // 因授權暫停的筆記更新
let current = null; // 正在處理筆記的同步工作
let leftover = null; // 上一次沒有完成的筆記，可以只重試它們
let work = null; // 進行中的掃描或筆記更新，停止時要等它結束
let stops = 0; // 被 stopWork() 打斷的工作不再寫入
let keepNotice = ''; // 「下次同步時下載」的訊息；同步開始或完成後就過時
let lastTab = 'home'; // 離開「設定」時回到的分頁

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

function showSignOut(message = '', link = false) {
  show('signout-status', message);
  element('signout-link').hidden = !link;
}

function dropKeepNotice() {
  if (keepNotice && element('note-message').textContent === keepNotice) show('note-message', '');
  keepNotice = '';
}

/** 首次設定完成前沒有分頁可切換。 */
function showNav() {
  element('nav').hidden = !folderId;
  element('sync').hidden = !folderId;
}

function showLibrary(tab = 'home') {
  leaveDownload();
  showSignOut();
  element('setup').hidden = true;
  element('library').hidden = false;
  showNav();
  showTab(tab);
  renderLibrary();
}

function showSetup() {
  if (currentTab() !== 'settings') lastTab = currentTab();
  showNav();
  showTab('settings');
  element('setup-title').textContent = folderId ? '設定' : '首次設定';
  if (folderId) folderInput.value = folderId;
  show('input-error', '');
  leaveDownload();
  element('library').hidden = true;
  element('setup').hidden = false;
  element('account').hidden = !folderId && !records.size;
  element('signout-clear').checked = false;
  show('space-message', '');
  renderSpace();
}

function manageSpace() {
  showSetup();
  element('space').scrollIntoView();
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
  dropKeepNotice();
  element('sync-manage').hidden = true;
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
  dropKeepNotice();
  element('sync-manage').hidden = !result.full;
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
  work = continueNotes(() => task);
}

/** 只處理失敗與未完成的筆記。 */
function retryNotes() {
  if (running || !leftover) return;
  const retry = leftover;
  work = continueNotes(async (controller) => {
    await loadKeeps().catch(() => {});
    const notes = await getNotes();
    await recordsChanged();
    const only = new Set([...retry.before].filter(stillPending).map(([id]) => id));
    return { notes: noteTask(controller, retry.catalog, notes, only), catalog: retry.catalog, saved: true };
  });
}

/** 停止同步與所有下載，不寫入任何東西。清除本機筆記或登出前呼叫。 */
async function stopWork() {
  const task = current ?? paused;
  const controller = running;
  stops += 1;
  running = null;
  current = null;
  paused = null;
  leftover = null;
  controller?.abort();
  reauthButton.hidden = true;
  element('sync-manage').hidden = true;
  if (task || controller) show('sync-status', '已停止進行中的同步。');
  updateButtons();
  await Promise.all([task?.notes.discard(), stopDownloads()]);
  await work?.catch(() => {});
}

async function cancelSync() {
  const stopped = stops;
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
  if (running || stops !== stopped) return; // 已經開始新的同步，或整個停止了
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
  signedOut = false;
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
  else work = runScan();
}

function onToken(value, expiresIn) {
  // 登出後才完成的登入視窗：直接撤銷。連按兩次登入的第二個結果不能撤銷，否則正在使用的授權也會失效。
  if (signedOut) {
    auth?.revoke(value);
    return;
  }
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
  keepNotice = missing ? element('note-message').textContent : '';
}

function renderFavorite() {
  refreshKeepingPlace();
  showFavorite();
}

/** 收藏只寫在裝置上：離線可用，不下載也不登入。 */
async function toggleFavorite(id, on, name) {
  const saving = setFavorite(id, on);
  renderFavorite();
  try {
    await saving;
  } catch {
    renderFavorite();
    const message = '無法把收藏保存到裝置，請關閉 App 重新開啟後再試。';
    if (readingNote()) showUpdate(message);
    else show('note-message', message);
    return;
  }
  announce();
  // 閱讀中看星號就知道。
  if (readingNote()) return;
  show('note-message', on
    ? `已將「${name}」加入收藏，可從首頁快速開啟。收藏不會下載筆記；要離線閱讀請用「保留供離線使用」。`
    : `已取消收藏「${name}」。離線保留與已下載的筆記不受影響。`);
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

/** 登出或清除後，記憶體裡不留任何本機資料。 */
function forgetEverything() {
  lastTab = 'home';
  folderId = '';
  catalog = null;
  folderInput.value = '';
  keepNotice = '';
  for (const id of ['sync-status', 'note-message', 'auth-status', 'notice', 'synced-at', 'download-title', 'menu-title', 'confirm-text']) {
    show(id, '');
  }
  clearSearch();
  showCatalog(null);
  forgetRecords();
  showSetup();
}

/** 丟掉記憶體中的 token 與等待登入的工作；回傳原本的 token。 */
function dropToken() {
  const value = token?.value;
  token = null;
  signedOut = true;
  afterSignIn.clear();
  show('auth-status', '');
  return value;
}

const revoke = (value) => {
  if (!value || !auth) return Promise.resolve('none');
  // GIS 在連不上網路時也會回報成功，離線時不能相信。
  return navigator.onLine ? auth.revoke(value) : Promise.resolve('offline');
};

const REVOKE_MESSAGES = {
  ok: 'Google 回報已撤銷授權。',
  failed: '但向 Google 撤銷授權失敗，授權可能仍然有效。請用下面的連結自行撤銷。',
  timeout: '但 Google 沒有回應，無法確認授權是否已撤銷。請用下面的連結檢查。',
  offline: '但目前離線，沒有撤銷 Google 授權。請連上網路後用下面的連結撤銷。',
  none: 'App 目前沒有可用的授權（例如重新開啟過），無法在這裡撤銷。如要停止授權，請用下面的連結自行撤銷。',
};

async function signOut() {
  const clear = element('signout-clear').checked;
  if (clear) {
    const { total, warning } = lossSummary();
    const { ok } = await ask({
      title: '登出並清除本機資料？',
      text: `將清除這台裝置上的 ${total} 份筆記、目錄、收藏與所有設定。這不會影響 Google Drive。${warning}`,
      action: '登出並清除',
    });
    if (!ok) return;
  }
  const button = element('signout');
  button.disabled = true;
  showSignOut('正在登出…');
  const revoking = revoke(dropToken());
  if (clear) {
    closeExport();
    suspendPreviews();
    suspendIndex();
  }
  try {
    const [, replies] = await Promise.all([stopWork(), askOtherTabs({ type: 'signout', clear })]);
    let cleared = '';
    if (clear) {
      try {
        await writesSettled();
        await clearStorage();
        await removeAllData();
        forgetEverything();
        cleared = '本機資料已清除。';
      } catch {
        cleared = '但本機資料沒有清除完成，請關閉其他分頁後再試。';
      }
    }
    let result = await revoking;
    // 這個分頁沒有授權時，其他分頁可能撤銷了它的。
    if (result === 'none' && replies.includes('ok')) result = 'ok';
    showSignOut(`已登出，這台裝置上的授權已丟棄。${cleared}${REVOKE_MESSAGES[result]}`, true);
  } finally {
    resumePreviews();
    resumeIndex();
    button.disabled = false;
  }
}

/** 其他分頁要求停止（清除全部筆記）或登出。 */
onTabRequest(async ({ type, clear }) => {
  if (type === 'stop') {
    await stopWork();
    return undefined;
  }
  const revoking = revoke(dropToken());
  await stopWork();
  if (clear) {
    suspendPreviews();
    suspendIndex();
    closeReader();
    element('menu').close();
    element('confirm').close();
    closeExport();
    await writesSettled(); // 回覆之後才會開始清除
    forgetEverything();
    resumePreviews();
    resumeIndex();
  }
  showSignOut(clear ? '已在另一個分頁登出並清除本機資料。' : '已在另一個分頁登出。');
  // 回覆不能被撤銷拖住；逾時就不算成功。
  return Promise.race([revoking, new Promise((resolve) => { setTimeout(resolve, 2000); })]);
});

element('signout').addEventListener('click', signOut);
element('sync-manage').addEventListener('click', manageSpace);
element('download-manage').addEventListener('click', manageSpace);
element('reader-manage').addEventListener('click', () => {
  closeReader();
  manageSpace();
});
element('recent-clear').addEventListener('click', async () => {
  try {
    await clearRecent();
  } catch {
    show('note-message', '無法清除最近紀錄，請關閉 App 重新開啟後再試。');
    return;
  }
  refreshBrowse();
  announce();
});
setupSpace({
  catalog: () => catalog,
  stopAll: () => Promise.all([stopWork(), askOtherTabs({ type: 'stop' })]),
});
syncButton.addEventListener('click', requestSync);
reauthButton.addEventListener('click', requestSync);
cancelButton.addEventListener('click', cancelSync);
retryButton.addEventListener('click', () => withToken(retryNotes));
const navButton = (tab) => element('nav').querySelector(`[data-tab="${tab}"]`);
element('nav').addEventListener('click', (event) => {
  const tab = event.target.closest('button')?.dataset.tab;
  if (tab === 'settings') {
    showSetup();
    element('setup-title').focus();
  } else if (tab) {
    if (element('library').hidden) showLibrary(tab);
    else showTab(tab);
  }
});
function leaveSetup() {
  showLibrary(lastTab);
  navButton('settings').focus();
}
// Esc 返回清單；閱讀器與對話框各自處理。搜尋框的 Esc 只清除搜尋。
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
    || document.querySelector('dialog[open]') || element('reader').contains(event.target)) return;
  if (event.target === element('search')) {
    event.preventDefault();
    clearSearch();
  } else if (downloadShown()) {
    event.preventDefault();
    element('download-back').click();
  } else if (!element('setup').hidden && folderId) {
    event.preventDefault();
    leaveSetup();
  }
});

// 右下角的訊息與按鈕會蓋住內容：底部留出同樣的高度。
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--dock', `${entry.borderBoxSize[0].blockSize}px`);
}).observe(element('dock'));

// 訊息可以收起；內容有變化時再出現。順利完成的訊息過一會兒自己收起。
const panel = element('sync-panel');
let dismissal = null;
element('sync-dismiss').addEventListener('click', () => panel.classList.add('dismissed'));
new MutationObserver(() => {
  clearTimeout(dismissal);
  panel.classList.remove('dismissed');
  if (element('sync-status').textContent.startsWith('同步完成') && !element('note-message').textContent) {
    dismissal = setTimeout(() => panel.classList.add('dismissed'), 4000);
  }
}).observe(panel, { subtree: true, childList: true, characterData: true });
element('update-later').addEventListener('click', () => element('update').classList.add('later'));
setupIndex(records, refreshContent);
setupDownloads({
  onChange: () => {
    checkExport(records);
    updateIndex();
    refreshBrowse();
    showFavorite();
    if (catalog) renderSyncedAt();
    renderFailures();
    renderSpace();
  },
  onRemote: reloadCatalog,
  onReaderMore: ({ id, title }) => openMenu({ ...noteMenuInfo(id, title), reading: true }),
  onReaderFavorite: ({ id, title }) => toggleFavorite(id, !favorites().has(id), title),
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
  favorite: toggleFavorite,
  export: openExport,
  keep: async (id, on, name) => {
    await toggleKeep(id, on, name);
    // 閱讀中看不到清單側的訊息，在工具列下方再說一次。
    if (readingNote()) showUpdate(element('note-message').textContent);
  },
  redownload: ({ id, title, reading }) => {
    if (reading) leaveReader(); // 下載畫面在清單這一側
    redownload(id, title);
  },
  remove: async (id, title, options) => {
    try {
      await removeLocal(id, options);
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
