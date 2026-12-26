// 開啟筆記：已下載的直接開啟；未下載的顯示等待畫面，下載完成後開啟。閱讀中可單獨更新該份筆記。
import { config } from './config.js';
import { createDownload, NoteError, revision } from './download.js';
import { forgetFavorites, loadFavorites } from './favorite.js';
import { forgetKeeps, loadKeeps, setKeep } from './keep.js';
import { cleanUp, deletedKey, holdVersion, isStored } from './library.js';
import {
  cancelOpen, focusEntry, noteDeleted, openNote, positionKey, readingNote, rememberList, restoreList,
  setupReader, showUpdate, versionChanged,
} from './reader.js';
import { forgetPreview, rememberColor, setupPreviews } from './preview.js';
import { addRecent, forgetRecent, loadRecent } from './recent.js';
import { forgetText } from './search-index.js';
import { deleteNote, deleteSetting, getNote, getNotes, removeNote, setSetting } from './store.js';
import { needsSignIn } from './sync.js';
import { ensureControlled } from './update.js';

const element = (id) => document.getElementById(id);
const show = (id, message) => { element(id).textContent = message; };

export const records = new Map(); // noteId -> 同步紀錄
const jobs = new Map(); // noteId -> 尚未完成的下載
const updates = new Map(); // noteId -> 閱讀器裡要求的更新
const channel = new BroadcastChannel('mywebdbms-notes'); // 通知其他分頁紀錄有變動
let viewing = null; // 等待畫面正在顯示的工作
let opening = 0; // 只開啟使用者最後點的那一份
let session = null; // 授權
let onChange = () => {};
let syncing = () => undefined; // 批次同步正在處理的筆記

export function setupDownloads(options) {
  ({ session, onChange, syncing } = options);
  element('download-back').addEventListener('click', () => backToList());
  element('download-cancel').addEventListener('click', () => cancel(viewing));
  element('download-retry').addEventListener('click', () => start(viewing));
  element('download-reauth').addEventListener('click', () => {
    // 其他暫停中的下載一併接續。
    for (const job of jobs.values()) if (job.state === 'auth' && job !== viewing) start(job);
    start(viewing);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshRecords(); // 可能在另一個分頁下載了
  });
  channel.addEventListener('message', () => {
    refreshRecords().catch(() => {});
    options.onRemote();
  });
  setupReader({
    onSync: syncNote,
    onReload: ({ id, title }) => openStored(id, title, true),
    onMore: options.onReaderMore,
    onFavorite: options.onReaderFavorite,
    onColor: rememberColor,
  });
  setupPreviews((id, version) => records.get(id)?.cacheName === version);
}

async function refreshRecords() {
  const [notes] = await Promise.all([
    getNotes(), loadKeeps().catch(() => {}), loadFavorites().catch(() => {}), loadRecent().catch(() => {}),
  ]);
  records.clear();
  for (const record of notes) records.set(record.id, record);
  // 別處（批次同步或另一個分頁）已經下載好的，丟掉這裡停著的下載。
  for (const job of jobs.values()) {
    if (job.force || job.state === 'running' || job === viewing || !records.has(job.id)) continue;
    jobs.delete(job.id);
    job.download?.discard().catch(() => {});
  }
  onChange();
  const reading = readingNote();
  if (!reading) return;
  if (records.has(reading.id)) versionChanged(records.get(reading.id).cacheName);
  else noteDeleted();
}

export const announce = () => channel.postMessage('changed');

/** 這個分頁改了紀錄之後呼叫。 */
export async function recordsChanged() {
  await refreshRecords().catch(() => {});
  announce();
}

/** 啟動時讀取紀錄並清除殘留的快取。讀不到時清單顯示未下載。 */
export async function loadRecords() {
  try {
    await refreshRecords();
    cleanUp().catch(() => {});
  } catch { /* 下載時會再回報裝置儲存的問題 */ }
}

export function noteState(id) {
  if (records.has(id)) return records.get(id).stale ? '有更新' : '已下載';
  const state = jobs.get(id)?.state;
  if (state === 'running') return '下載中';
  return state === 'auth' || state === 'signing' ? '已暫停' : '未下載';
}

/** 停止並丟掉所有未完成的下載與閱讀器裡的更新；已下載的版本不受影響。 */
export async function stopDownloads() {
  opening += 1;
  cancelOpen();
  const pending = [...jobs.values(), ...updates.values()].map((job) => job.download ?? job.job);
  jobs.clear();
  updates.clear();
  if (viewing) backToList();
  await Promise.all(pending.map((download) => download?.discard().catch(() => {})));
  onChange();
}

/** 本機資料即將或已經清除：丟掉記憶體裡的紀錄、標記與最近開啟。不讀寫裝置。 */
export function forgetRecords() {
  records.clear();
  forgetKeeps();
  forgetFavorites();
  forgetRecent();
  onChange();
}

/** 離開等待畫面；下載繼續進行，完成後不跳轉。 */
export function leaveDownload() {
  viewing = null;
  element('download').hidden = true;
  onChange();
}

/**
 * 必須由點擊事件直接呼叫：沒有 token 時要同步開啟登入。
 * at 是內容搜尋結果的 { path, terms }：開到那一頁的符合處。
 */
export function openEntry(entry, title, rootId, at) {
  opening += 1;
  cancelOpen();
  rememberList();
  show('note-message', '');
  if (records.has(entry.id)) {
    openStored(entry.id, title, false, at);
    return;
  }
  showJob(jobFor(entry, title, { rootId }));
}

/** 強制重新下載已下載的筆記。必須由點擊事件直接呼叫。 */
export function redownload(id, title) {
  const record = records.get(id);
  if (!record) return;
  opening += 1;
  cancelOpen();
  rememberList();
  show('note-message', '');
  showJob(jobFor(record, title, { rootId: record.rootId, force: true }));
}

/** 一份筆記只有一個下載工作。 */
function jobFor(entry, title, { rootId, force = false }) {
  let job = jobs.get(entry.id);
  if (job && Boolean(job.force) !== force) {
    job.download?.discard().catch(() => {});
    job = null;
  }
  if (!job) {
    job = { id: entry.id, entry, title, force, state: 'new', message: '', progress: null, download: null };
    jobs.set(job.id, job);
    job.resume = (token) => {
      if (jobs.get(job.id) === job && job.state !== 'running') run(job, token);
    };
  }
  job.entry = entry;
  job.rootId = rootId;
  return job;
}

function showJob(job) {
  viewing = job;
  element('library').hidden = true;
  element('download').hidden = false;
  if (job.state === 'running') render(job);
  else start(job);
  element('download-back').focus();
}

function start(job) {
  if (!navigator.onLine) {
    update(job, 'failed', '目前離線，下載筆記需要網路連線。連上網路後按「重試」。');
    return;
  }
  const token = session.token();
  if (token) {
    run(job, token);
  } else if (!session.ready()) {
    session.load();
    update(job, 'failed', 'Google 登入尚未載入完成。請稍後按「重試」。');
  } else {
    update(job, 'signing', '下載需要登入 Google。請在登入視窗完成登入；沒有看到視窗時按「重新授權」。');
    session.signIn(job.resume);
  }
}

async function run(job, token) {
  job.progress = null;
  if (job.force) update(job, 'running', '正在重新下載全部檔案，完成前仍保留原本的版本。');
  else update(job, 'running', syncing() === job.id ? '同步正在下載這份筆記，完成後會自動開啟。' : '');
  job.download ??= createDownload({
    apiBase: config.driveApiBase,
    entry: job.entry,
    rootId: job.rootId,
    update: job.force,
    force: job.force,
    onProgress: (progress) => {
      job.progress = progress;
      if (viewing === job) renderProgress(progress);
    },
  });
  const { download } = job;
  let record;
  try {
    ({ record } = await download.run(token));
  } catch (error) {
    if (jobs.get(job.id) !== job) return; // 已取消
    if (error.status === 401) {
      session.expire(token);
      const fresh = session.token();
      if (fresh) run(job, fresh);
      else update(job, 'auth', '授權已失效，下載暫停。按「重新授權」後接續，已下載的檔案不必重抓。');
      return;
    }
    // 登入時沒有勾選唯讀權限：丟掉 token，重試時才能重新同意。
    if (error.reason === 'insufficientPermissions') session.expire(token);
    job.full = error.name === 'QuotaExceededError';
    job.download = null;
    await download.discard().catch(() => {});
    if (jobs.get(job.id) === job && job.download === null) {
      update(job, 'failed', `${errorMessage(error)}${job.force ? '原本的版本仍可閱讀。' : ''}`);
    }
    return;
  }
  if (record) records.set(job.id, record);
  // 重新下載期間可能正開著舊版。
  if (record && readingNote()?.id === job.id) versionChanged(record.cacheName);
  announce();
  if (jobs.get(job.id) === job) jobs.delete(job.id);
  navigator.storage?.persist?.().catch(() => {}); // 請系統盡量保留，不一定獲准
  if (job.force) {
    if (viewing === job) backToList();
    show('note-message', record ? `「${job.title}」已重新下載。` : `「${job.title}」的本機副本已刪除。`);
    onChange();
  } else if (viewing === job) {
    leaveDownload();
    element('library').hidden = false;
    restoreList();
    openStored(job.id, job.title);
  } else {
    show('note-message', `「${job.title}」下載完成。`);
    onChange();
  }
}

export const downloadShown = () => !element('download').hidden;

function backToList() {
  const id = viewing?.id;
  leaveDownload();
  element('library').hidden = false;
  restoreList();
  if (id) focusEntry(id);
}

async function cancel(job) {
  jobs.delete(job.id);
  const before = revision(records.get(job.id));
  backToList();
  await job.download?.discard().catch(() => {});
  if (!job.force) return;
  // 取消得太晚時新版已經寫入，照實說。
  await recordsChanged();
  show('note-message', revision(records.get(job.id)) === before
    ? `已取消重新下載「${job.title}」，仍保留原本的版本。`
    : `「${job.title}」在取消前已經重新下載完成。`);
}

/** 刪除本機副本，連同閱讀位置；unkeep 時一併取消它自己的離線保留。不影響 Drive。 */
export async function removeLocal(id, { unkeep = true } = {}) {
  const job = jobs.get(id);
  jobs.delete(id);
  await job?.download?.discard().catch(() => {});
  const record = await getNote(id);
  if (unkeep) await setKeep(id, false);
  await deleteSetting(positionKey(id));
  await forgetPreview(id);
  if (record && !navigator.locks) {
    for (const name of [record.cacheName, ...(record.retired ?? []).map((old) => old.cacheName)]) {
      await setSetting(deletedKey(name), Date.now());
    }
  }
  await removeNote(id);
  await forgetText(id).catch(() => {}); // 紀錄刪掉後就寫不回來；沒刪成下次啟動再清
  records.delete(id);
  onChange();
  announce();
  await cleanUp().catch(() => {}); // 別的分頁正在讀的版本留到它離開
}

/** reload：閱讀中換到新版，使用者已離開就不再開啟。 */
async function openStored(id, title, reload = false, at = undefined) {
  const turn = opening;
  const stale = () => turn !== opening || (reload && readingNote()?.id !== id);
  let release = () => {};
  let record;
  try {
    for (;;) {
      record = await getNote(id); // 另一個分頁可能剛換了版本
      if (!record) break;
      release = await holdVersion(record.cacheName); // 先占住，之後才不會被刪除
      if (await isStored(record)) break;
      release();
      if ((await getNote(id))?.cacheName === record.cacheName) {
        await deleteNote(id, record.cacheName).catch(() => {});
        await forgetPreview(id).catch(() => {});
        await forgetText(id).catch(() => {});
        record = null;
        break;
      }
    }
    if (!record) {
      records.delete(id);
      onChange();
      show('note-message', `「${title}」的本機副本已遺失，請再點一次重新下載。`);
      return;
    }
    await ensureControlled();
  } catch (error) {
    release();
    show('note-message', error.message);
    return;
  }
  if (stale()) release();
  else if (await openNote({ id, title, cacheName: record.cacheName, release, warnings: record.warnings, at })) {
    // 打開成功才算最近開啟。
    await addRecent(id).then(() => {
      onChange();
      announce();
    }).catch(() => {});
  }
}

/** 閱讀器的「同步」：只更新這一份。必須由點擊事件直接呼叫。 */
function syncNote({ id }) {
  const current = updates.get(id);
  if (current?.running) return;
  const say = (message, action, full) => {
    if (readingNote()?.id === id) showUpdate(message, action, full);
  };
  if (!navigator.onLine) {
    say('目前離線，請連上網路後再同步。');
    return;
  }
  const record = records.get(id);
  if (!record) return;
  const task = current ?? {
    running: false,
    job: createDownload({ apiBase: config.driveApiBase, entry: record, update: true }),
  };
  updates.set(id, task);

  const run = async (token) => {
    if (task.running || updates.get(id) !== task) return;
    task.running = true;
    say('正在檢查更新…');
    try {
      await task.job.check(token);
      await recordsChanged();
      await task.job.run(token);
      updates.delete(id);
      await recordsChanged();
      // 開著的版本不是目前版本時，只需要「內容已更新」的提示。
      say(readingNote()?.cacheName === records.get(id)?.cacheName ? '已是最新版本。' : '');
    } catch (error) {
      if (updates.get(id) !== task) return; // 已停止
      if (needsSignIn(error)) {
        session.expire(token);
        say('授權已失效，同步暫停。按「重新授權」後接續。', () => signInThen(run, say));
      } else {
        updates.delete(id);
        await task.job.discard().catch(() => {});
        await recordsChanged();
        say(errorMessage(error), null, error.name === 'QuotaExceededError');
      }
    } finally {
      task.running = false;
    }
  };

  const token = session.token();
  if (token) run(token);
  else signInThen(run, say);
}

function signInThen(task, say) {
  const token = session.token();
  if (token) {
    task(token);
  } else if (!session.ready()) {
    session.load();
    say('Google 登入尚未載入完成。請稍後再試。');
  } else {
    say('同步需要登入 Google。請在登入視窗完成登入。');
    session.signIn(task, say);
  }
}

export function errorMessage(error) {
  if (error instanceof NoteError) return error.message;
  if (error.name === 'QuotaExceededError') return '裝置空間不足，無法下載這份筆記。已下載的筆記不受影響。';
  const where = error.file ? `（檔案：${error.file}）` : '';
  const { status, reason = '' } = error;
  if (status === undefined) return `無法把筆記保存到裝置，請關閉 App 重新開啟後再試。${where}`;
  if (status === 0) {
    if (reason === 'size') return `收到的檔案大小與 Drive 不一致，下載沒有完成。${where}`;
    if (reason === 'timeout') return `太久沒有收到資料，下載沒有完成。${where}`;
    return `網路中斷，下載沒有完成。${where}`;
  }
  if (status === 404) return `雲端找不到這份筆記或其中的檔案。請返回清單按「同步」。${where}`;
  if (status === 429 || /rateLimit/i.test(reason)) return 'Google Drive 的請求太頻繁，請稍後再試。';
  if (status === 403) return `Google Drive 拒絕下載。請確認帳號有讀取權限，且分享設定沒有禁止檢視者下載。${where}`;
  return `下載失敗（HTTP ${status}），請稍後再試。${where}`;
}

export const size = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

function renderProgress(progress) {
  element('download-bar').hidden = !progress;
  show('download-progress', progress
    ? `已完成 ${progress.files} / ${progress.totalFiles} 個檔案，${size(progress.bytes)} / ${size(progress.totalBytes)}`
    : '正在讀取檔案清單…');
  if (!progress) return;
  element('download-bar').max = progress.totalBytes || 1;
  element('download-bar').value = progress.bytes;
}

function render(job) {
  show('download-title', job.title);
  show('download-message', job.message);
  element('download-retry').hidden = job.state !== 'failed';
  element('download-reauth').hidden = job.state !== 'auth' && job.state !== 'signing';
  element('download-manage').hidden = job.state !== 'failed' || !job.full;
  element('download-cancel').hidden = job.state === 'failed' && !job.download; // 還有未完成的檔案就能取消
  if (job.state === 'running') renderProgress(job.progress);
  else {
    element('download-bar').hidden = true;
    show('download-progress', '');
  }
}

function update(job, state, message) {
  job.state = state;
  job.message = message;
  if (viewing === job) render(job);
  onChange();
}
