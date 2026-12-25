// 範例筆記：確認 Service Worker 已控制頁面，再把隨站附帶的檔案寫入筆記專屬的 Cache。
const NOTE_ID = 'sample';
const FILES = ['index.html', 'page2.html', 'style.css', 'script.js'];

export const sampleNote = { title: '範例筆記', url: new URL(`viewer/${NOTE_ID}/`, location.href).href };

async function ensureControlled() {
  const container = navigator.serviceWorker;
  if (container.controller) {
    // 已受控制：更新檢查在背景進行，網路懸住或離線都不阻擋。
    container.register('sw.js').catch(() => {});
    return;
  }
  await container.register('sw.js');
  const registration = await container.ready;
  if (container.controller) return;
  await new Promise((resolve) => {
    container.addEventListener('controllerchange', resolve, { once: true });
    registration.active.postMessage('claim');
  });
}

// 四個檔案的內容都完整收到後才寫入，中途失敗時保留原有版本。
async function download(cache) {
  const responses = await Promise.all(FILES.map(async (file) => {
    const response = await fetch(`sample-note/${file}`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    return new Response(await response.blob(), { headers: response.headers });
  }));
  await Promise.all(responses.map((response, i) => cache.put(sampleNote.url + FILES[i], response)));
}

export async function prepareSampleNote() {
  await ensureControlled();
  const cache = await caches.open(`note-${NOTE_ID}`);
  const stored = await Promise.all(FILES.map((file) => cache.match(sampleNote.url + file)));
  const update = download(cache);
  // 已有完整版本就立即可開啟，更新在背景進行。
  if (stored.every(Boolean)) update.catch(() => {});
  else await update;
}
