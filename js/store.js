// 本機儲存：IndexedDB 裡的設定、目錄與筆記同步紀錄。
const NAME = 'mywebdbms';
const VERSION = 2; // 1：只有 settings；2：加上 notes
const STORES = ['settings', 'notes'];
const TIMEOUT_MS = 2000;
const RECORD_TIMEOUT_MS = 10_000; // 寫入下載紀錄：放棄就等於整份白抓

const writing = new Set(); // 還沒落地的寫入
let blockedListener = () => {};
/** 其他分頁占住舊版資料庫時呼叫 listener(true)，解除後呼叫 listener(false)。 */
export function onStorageBlocked(listener) {
  blockedListener = listener;
}

/**
 * 開啟資料庫並做一次操作。裝置儲存可能永遠不回應，逾時就中止並當作失敗，
 * 逾時之後不會再寫入。等待其他分頁關閉（blocked）期間不計時。
 */
function run(storeName, mode, action, timeout = TIMEOUT_MS) {
  const operation = new Promise((resolve, reject) => {
    let expired = false;
    let transaction = null;
    let timer = null;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        expired = true;
        try { transaction?.abort(); } catch { /* 已經結束 */ }
        reject(new Error('IndexedDB timeout'));
      }, timeout);
    };
    const settle = (callback, value) => {
      clearTimeout(timer);
      callback(value);
    };
    arm();
    let open;
    try {
      open = indexedDB.open(NAME, VERSION);
    } catch (error) {
      settle(reject, error);
      return;
    }
    open.onupgradeneeded = () => {
      // 只新增缺少的儲存區，原有的 folderId 與目錄保留。
      for (const name of STORES) {
        if (!open.result.objectStoreNames.contains(name)) open.result.createObjectStore(name);
      }
    };
    open.onblocked = () => {
      clearTimeout(timer);
      blockedListener(true);
    };
    open.onerror = () => settle(reject, open.error);
    open.onsuccess = () => {
      const database = open.result;
      database.onversionchange = () => database.close();
      blockedListener(false);
      if (expired) {
        database.close();
        return;
      }
      arm();
      try {
        // storeName 是陣列時，同一個交易涵蓋多個儲存區。
        const names = [storeName].flat();
        transaction = database.transaction(names, mode);
        const request = action(...names.map((name) => transaction.objectStore(name)));
        transaction.oncomplete = () => { database.close(); settle(resolve, request?.result); };
        transaction.onabort = () => { database.close(); settle(reject, transaction.error); };
      } catch (error) {
        database.close();
        settle(reject, error);
      }
    };
  });
  if (mode === 'readwrite') {
    writing.add(operation);
    const done = () => writing.delete(operation);
    operation.then(done, done);
  }
  return operation;
}

/** 等這個分頁的寫入都落地或放棄。清除本機資料前呼叫，以免清完又被寫回。 */
export async function writesSettled() {
  while (writing.size) await Promise.allSettled([...writing]);
}

/** 完成升級。啟動時先呼叫它，之後的讀取才不會排在被占住的升級後面逾時。 */
export const openStorage = () => run('settings', 'readonly', () => null);
export const getSetting = (key) => run('settings', 'readonly', (store) => store.get(key));
export const setSetting = (key, value) => run('settings', 'readwrite', (store) => store.put(value, key));
export const deleteSetting = (key) => run('settings', 'readwrite', (store) => store.delete(key));
/** 在同一個交易內讀取並改寫設定，回傳寫入的值。 */
export function updateSetting(key, change) {
  let written;
  return run('settings', 'readwrite', (store) => {
    const request = store.get(key);
    request.onsuccess = () => {
      written = change(request.result);
      store.put(written, key);
    };
    return { get result() { return written; } };
  });
}
/** 清空所有儲存區（登出並清除時）。先清紀錄，之後就寫不進任何筆記的索引文字。 */
export async function clearStorage() {
  for (const name of [...STORES].reverse()) await run(name, 'readwrite', (store) => store.clear());
}
const TEXT_PREFIX = 'text:'; // 全文搜尋索引
export const getNoteText = (id) => getSetting(TEXT_PREFIX + id);
export const deleteNoteText = (id) => deleteSetting(TEXT_PREFIX + id);
/** 紀錄仍指向同一版時才寫入；刪除中或已換版的筆記不會留下索引。 */
export const setNoteText = (id, value) => run(['notes', 'settings'], 'readwrite', (notes, settings) => {
  const request = notes.get(id);
  request.onsuccess = () => {
    if (request.result?.cacheName === value.version) settings.put(value, TEXT_PREFIX + id);
  };
  return request;
}, RECORD_TIMEOUT_MS);
/** 刪除沒有對應紀錄的索引（例如舊版的分頁刪掉了筆記）。 */
export const pruneNoteTexts = () => run(['notes', 'settings'], 'readwrite', (notes, settings) => {
  const ids = notes.getAllKeys();
  ids.onsuccess = () => {
    const kept = new Set(ids.result);
    const texts = settings.getAllKeys(IDBKeyRange.bound(TEXT_PREFIX, `${TEXT_PREFIX}\uffff`));
    texts.onsuccess = () => {
      for (const key of texts.result) {
        if (!kept.has(key.slice(TEXT_PREFIX.length))) settings.delete(key);
      }
    };
  };
  return ids;
});
export const getSettingKeys = (prefix) => run('settings', 'readonly',
  (store) => store.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`)));
export const removeNote = (id) => run('notes', 'readwrite', (store) => store.delete(id));
export const getNote = (id) => run('notes', 'readonly', (store) => store.get(id));
export const getNotes = () => run('notes', 'readonly', (store) => store.getAll());

/**
 * 在同一個交易內讀取並改寫紀錄，不會蓋掉另一個分頁剛寫入的版本。
 * change(目前的紀錄) 回傳新紀錄或 null（不寫入）；回傳值就是寫入的紀錄。
 */
export function updateNote(id, change) {
  let written = null;
  return run('notes', 'readwrite', (store) => {
    const request = store.get(id);
    request.onsuccess = () => {
      written = change(request.result) || null;
      if (written) store.put(written, id);
    };
    return { get result() { return written; } };
  }, RECORD_TIMEOUT_MS);
}

/** 只刪除仍指向 cacheName 的紀錄。 */
export const deleteNote = (id, cacheName) => run('notes', 'readwrite', (store) => {
  const request = store.get(id);
  request.onsuccess = () => {
    if (request.result?.cacheName === cacheName) store.delete(id);
  };
  return request;
});
