// 本機儲存：裝置上的設定。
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

export const getSetting = (key) => run('readonly', (store) => store.get(key));
export const setSetting = (key, value) => run('readwrite', (store) => store.put(value, key));
