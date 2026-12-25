// 筆記快取：每份筆記的每個版本各用一個 Cache，有效版本以同步紀錄為準。
import { deleteSetting, getNotes, getSetting } from './store.js';

const PREFIX = 'note:';
// 不支援 Web Locks 時，無法得知別的分頁是否正在下載，只清除夠舊的殘留。
export const STALE_MS = 24 * 60 * 60 * 1000;

export const noteRoot = (noteId) => new URL(`viewer/${noteId}/`, location.href).href;
/** 快取鍵；Service Worker 以相同寫法查詢。 */
export const noteUrl = (noteId, path) => noteRoot(noteId) + path.split('/').map(encodeURIComponent).join('/');

export const newCacheName = (noteId) => `${PREFIX}${noteId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

/** 下載期間占住版本名稱，其他分頁的清理就不會刪掉它。回傳釋放函式。 */
export function holdCache(cacheName) {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    navigator.locks.request(cacheName, () => new Promise((release) => resolve(release)))
      .catch(() => resolve(() => {}));
  });
}

/**
 * 固定版本的筆記根網址。閱讀中的頁面與它載入的一切都在這個網址之下，
 * 之後的更新不會混進來。快取鍵仍是 noteRoot。
 */
export function versionRoot(noteId, cacheName) {
  const [stamp, random] = cacheName.split(':').slice(2);
  return new URL(`viewer/${noteId}~${stamp}-${random}/`, location.href).href;
}

/** 閱讀期間以共享鎖占住版本，任何分頁都不會刪掉它；App 被終止時自動釋放。 */
export function holdVersion(cacheName) {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    navigator.locks.request(cacheName, { mode: 'shared' }, () => new Promise((release) => resolve(release)))
      .catch(() => resolve(() => {}));
  });
}

const queues = new Map(); // 不支援 Web Locks 時，至少讓同一分頁內排隊

/** 同一份筆記一次只由一處更新。不支援 Web Locks 時，分頁之間靠寫入紀錄前的版本比對。 */
export function withNoteLock(noteId, signal, action) {
  if (navigator.locks) return navigator.locks.request(`update:${noteId}`, { signal }, action);
  const next = (queues.get(noteId) ?? Promise.resolve()).then(() => {
    signal.throwIfAborted();
    return action();
  });
  queues.set(noteId, next.catch(() => {}));
  const aborted = new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  return Promise.race([next, aborted]);
}

/** 不支援 Web Locks 時，刪除本機副本後，別的分頁可能還在讀，快取多留一天。 */
export const deletedKey = (cacheName) => `deleted:${cacheName}`;

async function removeUnreferenced(cacheName) {
  // 取得鎖之後重新讀取紀錄：剛完成的下載已經寫入。
  const records = await getNotes();
  // 不支援 Web Locks 時看不出誰在閱讀，剛換下的版本保留一段時間。
  const kept = (record) => record.cacheName === cacheName || (!navigator.locks
    && record.retired?.some((old) => old.cacheName === cacheName && Date.now() - old.at < STALE_MS));
  if (records.some(kept)) return;
  if (!navigator.locks) {
    const deletedAt = await getSetting(deletedKey(cacheName));
    if (Date.now() - deletedAt < STALE_MS) return;
    if (deletedAt) await deleteSetting(deletedKey(cacheName));
  }
  await caches.delete(cacheName);
}

/** 刪除沒有紀錄引用、也沒有任何分頁在使用的版本。 */
async function removeIfUnused(cacheName) {
  if (navigator.locks) {
    await navigator.locks.request(cacheName, { ifAvailable: true }, (lock) => lock && removeUnreferenced(cacheName));
  } else if (Date.now() - Number(cacheName.split(':')[2]) > STALE_MS) {
    await removeUnreferenced(cacheName);
  }
}

/** 清除沒有紀錄引用的筆記快取。紀錄讀不到時什麼都不刪。 */
export async function cleanUp() {
  await getNotes();
  for (const name of await caches.keys()) {
    if (name === 'note-sample') await caches.delete(name); // 原型的範例筆記
    else if (name.startsWith(PREFIX)) await removeIfUnused(name);
  }
}

/**
 * 刪除主程式快取以外的一切：筆記快取，以及筆記自己的程式可能留下的資料。
 * 筆記與主程式同源，所以一併清掉。
 */
export async function removeAllData() {
  for (const name of await caches.keys()) {
    if (!name.startsWith('shell-')) await caches.delete(name);
  }
  try {
    localStorage.clear();
    sessionStorage.clear();
    for (const { name } of await indexedDB.databases()) {
      if (name !== 'mywebdbms') indexedDB.deleteDatabase(name);
    }
  } catch { /* 瀏覽器不支援或停用時沒有東西可清 */ }
}

/** 紀錄指向的快取是否還在（系統可能清掉 Cache 而留下 IndexedDB）。 */
export async function isStored(record) {
  return Boolean(await caches.match(noteUrl(record.id, 'index.html'), { cacheName: record.cacheName }));
}
