// 筆記快取：每份筆記的每個版本各用一個 Cache，有效版本以同步紀錄為準。
import { getNotes } from './store.js';

const PREFIX = 'note:';
// 不支援 Web Locks 時，無法得知別的分頁是否正在下載，只清除夠舊的殘留。
const STALE_MS = 24 * 60 * 60 * 1000;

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

async function removeUnreferenced(cacheName) {
  // 取得鎖之後重新讀取紀錄：剛完成的下載已經寫入。
  const records = await getNotes();
  if (!records.some((record) => record.cacheName === cacheName)) await caches.delete(cacheName);
}

/** 清除沒有紀錄引用的筆記快取。紀錄讀不到時什麼都不刪。 */
export async function cleanUp() {
  await getNotes();
  for (const name of await caches.keys()) {
    if (name === 'note-sample') await caches.delete(name); // 原型的範例筆記
    else if (!name.startsWith(PREFIX)) continue;
    else if (navigator.locks) {
      await navigator.locks.request(name, { ifAvailable: true }, (lock) => lock && removeUnreferenced(name));
    } else if (Date.now() - Number(name.split(':')[2]) > STALE_MS) {
      await removeUnreferenced(name);
    }
  }
}

/** 紀錄指向的快取是否還在（系統可能清掉 Cache 而留下 IndexedDB）。 */
export async function isStored(record) {
  return Boolean(await caches.match(noteUrl(record.id, 'index.html'), { cacheName: record.cacheName }));
}
