// 本機儲存：裝置上的設定與目錄。
function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mywebdbms', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, action) {
  const database = await open();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('settings', mode);
    const request = action(transaction.objectStore('settings'));
    transaction.oncomplete = () => { database.close(); resolve(request.result); };
    transaction.onabort = () => { database.close(); reject(transaction.error); };
  });
}

// 裝置儲存可能永遠不回應，逾時就當作失敗，同步不會卡住。
function withTimeout(promise) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IndexedDB timeout')), 2000);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export const getSetting = (key) => withTimeout(run('readonly', (store) => store.get(key)));
export const setSetting = (key, value) => withTimeout(run('readwrite', (store) => store.put(value, key)));
