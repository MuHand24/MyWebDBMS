// Service Worker：快取主程式，並以虛擬路徑提供本機筆記。不處理 token。
const SHELL_FILES = [
  'index.html',
  'app.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/appearance.js',
  'js/auth.js',
  'js/browse.js',
  'js/cards.js',
  'js/catalog.js',
  'js/config.js',
  'js/confirm.js',
  'js/content-search.js',
  'js/download.js',
  'js/downloads.js',
  'js/drive.js',
  'js/export.js',
  'js/favorite.js',
  'js/filename.js',
  'js/folder-input.js',
  'js/icons.js',
  'js/keep.js',
  'js/library.js',
  'js/links.js',
  'js/marks.js',
  'js/note-menu.js',
  'js/preview.js',
  'js/reader.js',
  'js/recent.js',
  'js/search-index.js',
  'js/space.js',
  'js/store.js',
  'js/sync.js',
  'js/tabs.js',
  'js/text.js',
  'js/toolbar.js',
  'js/update.js',
  'js/zip.js',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

// <shell-version> 由 `npm run shell:update` 產生，請勿手改。
const SHELL_VERSION = '724b19c0fe4c1f6b';
const SHELL_HASHES = {
  'index.html': '860af3b7cfc9fa497f2f93c2c5420cb11a337989901db7a013bdb33d79da23ef',
  'app.css': '5d88294b5c8a876f8f7fc8d3f44b802ea5caf875c8ba3edbd2be79c441e5d94c',
  'manifest.webmanifest': 'bda648dabc997251e5cf2c04bcc767ca593b5d8407babf545afb52a656fe4c93',
  'js/app.js': '5293def14e370d0ef5a8d46e3a044313044188a0e6f82fcc51d8fbf524edf8d3',
  'js/appearance.js': '8c6abca1c1267bee46515bf7242346559623f23b38964c50cd5e2841cf18e405',
  'js/auth.js': '042e9fa2a8c34308923f7776b87f547fe7eec47e3f704a7e9b6e1470b29731c8',
  'js/browse.js': '774ddff034798cd7a3d98d4bad41e276d929d82b7aa762b2ca19a9bcb3164fe0',
  'js/cards.js': '8232e313a460a1deca9ccfd63b26577fadc631125294aa2981f7f51b34d77ba5',
  'js/catalog.js': '4f84d86d9da5150b2c6b9e7ac41e0100b3b9ae6707fcdd90072b7052d8d3a243',
  'js/config.js': 'c9200248f6c6ee9fa19dc5dc3cb0882dcbfb11a42a86dddc6f91fda6b3a9f921',
  'js/confirm.js': 'afd1984a2e510cfa2f3c31a6ecc9e8ba68e0d236039e3533dddf08f9098f344a',
  'js/content-search.js': '3845f902e9c3519712ad9b63958d66b9ef7407005f16a38d3350fdb2bcf0a88d',
  'js/download.js': '372e2575074aa950d50b48796b4d11fdcf1db71c0224e07c6db6bee9e36da91c',
  'js/downloads.js': '18f4a163bb7e703f861848366536f999e8c51b6e007c09c235e91d14848a13e2',
  'js/drive.js': 'da2cc137c5ecb7d4163a492e844181480f7e63be1db5753680c1ccc48fb702d0',
  'js/export.js': '9c2d4b2f8ae370691fcaa928575fbeddea63a48be5f13fcf4e5c52a8d6155bc3',
  'js/favorite.js': '3cb1254941add68965cec103fc624d54a96b2147db3b5b8f6a749e55f294ad09',
  'js/filename.js': '9298db27af0f5a8d3bc42acf867d10b957aa36f9956705d22c01025ea13cb0d8',
  'js/folder-input.js': '93532e536bd0f455cc6eb1ed2fdb65e630b8aed3c59fc5027cf7b4c67456a07b',
  'js/icons.js': '222ca399d156bf37a227c0db212054348bbf51ac84afdcf2216ed385766a096f',
  'js/keep.js': '1a812561805c898777c9666993d8637be4dc8272cb0627edf8d8dca41ca8ab3c',
  'js/library.js': 'a6ca975a055855e6c00841cc7f81d273b1d0709efb527d0f71dfe4d38fe9dc91',
  'js/links.js': 'ca63cb4d4787a1fdae147b3003e0f4a8c5c5bb1daa3fffce456963f5ddae2fff',
  'js/marks.js': '568ab5b5a64c54de4489b904f6282ee8b01968b2379f8d36972780799716dd4f',
  'js/note-menu.js': '4af114f9f00fc260d1f29820d39d543b9461609cd8d3fd28042be7c76ec0d1c7',
  'js/preview.js': '2ad74bb2610f4f2ad3e4fcbdd571c1bd54865ce3e0d64a0a9f4b3da43e67af90',
  'js/reader.js': '44b4a8d4c914e177ff8ac870c77c0088df6675d5272671155875b0cd8a58f815',
  'js/recent.js': 'cb0b3f9d32d5594f537cc123c502aaa2dad247d1136c64bb569ff18dbcf8c060',
  'js/search-index.js': 'd9c508a4e9ddd7dbe28e81b5ff3ac32c5f8481d2e85721eb114acd8cf57409bd',
  'js/space.js': '8e03492fc8c95fc5b8d16d92115945e6cc640a0b63c7078f0555364baeac5cec',
  'js/store.js': 'e7f4865a3cff7e31c34efe6ebd668f0a80f3aa904858833e2d047b45e7b9971c',
  'js/sync.js': '202bb764d35a0bf5c11217989879f5b8e3153e0ff7aa7a0ddfc86f2de591998f',
  'js/tabs.js': '41f0fe377a0bc7ffb9122923ee7048ec8f791679321d3c292a660c91a30b2156',
  'js/text.js': '9cc4c914341fdcb5326587735534e4c9a8f6aa08d0ba917f021b875a0b4a620d',
  'js/toolbar.js': '98722cc2f201858a2c15b2062733291857927a1d52bcdde8dd5eacb976af9550',
  'js/update.js': '5205bc06578f92dafa4acbedb47cf1b1a0f906d412664be23f7b49db66b93c63',
  'js/zip.js': '9d8df18b4b1fe144498db174b0a7339d17838e148acd184a96e323ff18476d94',
  'icons/apple-touch-icon.png': '948edbab09a6a57fae78e95ce9d641634cf23f51cdfc00b03337fa359d624b4b',
  'icons/icon-192.png': '9245be9622fe82a06297cdaee4426a8029ac711e0232276ed148e43f4b367744',
  'icons/icon-512.png': '1bf7f8726b9819ebd2b95ca900b5184918849ad7912d03da9df1f81565b7741d',
};
// </shell-version>

const SHELL_CACHE = `shell-${SHELL_VERSION}`;
// 這兩個名稱是舊版（逐檔網路優先）的主程式快取。
const LEGACY_SHELLS = ['shell-v1', 'shell-v2'];

const SCOPE = self.registration.scope;
const VIEWER = `${SCOPE}viewer/`;
const SHELL_URLS = new Map(SHELL_FILES.map((file) => [new URL(file, SCOPE).href, new URL(file, SCOPE).href]));
SHELL_URLS.set(SCOPE, new URL('index.html', SCOPE).href);

const MIME_TYPES = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
};

/** 文字檔一律以 LF 計算雜湊，不受簽出時的換行設定影響。 */
async function digest(file, buffer) {
  let bytes = new Uint8Array(buffer);
  if (!file.endsWith('.png')) bytes = bytes.filter((byte, i) => byte !== 13 || bytes[i + 1] !== 10);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// 整組抓齊且內容相符才安裝；任何一個失敗就整個失敗，舊版繼續服務。
async function install() {
  const files = await Promise.all(SHELL_FILES.map(async (file) => {
    const url = new URL(file, SCOPE).href;
    const response = await fetch(url, { cache: 'reload' });
    if (!response.ok || response.redirected) throw new Error(`${file}: HTTP ${response.status}`);
    const body = await response.arrayBuffer();
    // 部署途中 CDN 可能給出新舊混雜的檔案。
    if (await digest(file, body) !== SHELL_HASHES[file]) throw new Error(`${file}: 內容與版本不符`);
    return [url, new Response(body, { headers: { 'Content-Type': response.headers.get('Content-Type') ?? '' } })];
  }));
  const existed = await caches.has(SHELL_CACHE);
  try {
    const cache = await caches.open(SHELL_CACHE);
    for (const [url, response] of files) await cache.put(url, response);
  } catch (error) {
    if (!existed) await caches.delete(SHELL_CACHE);
    throw error;
  }
  // 舊版沒有「有新版本」的介面，直接接手；之後的版本等使用者重新載入。
  if ((await caches.keys()).some((name) => LEGACY_SHELLS.includes(name))) await self.skipWaiting();
}

self.addEventListener('install', (event) => event.waitUntil(install()));

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // 清除舊版主程式與原型的範例筆記；下載的筆記不動。
    for (const name of await caches.keys()) {
      if ((name.startsWith('shell-') && name !== SHELL_CACHE) || name === 'note-sample') await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'claim') event.waitUntil(self.clients.claim());
  else if (event.data === 'skip-waiting') event.waitUntil(self.skipWaiting());
  else if (event.data === 'version') event.ports[0]?.postMessage(SHELL_VERSION);
  // 頁面用來確認控制它的版本認得固定版本的筆記網址；舊版不回答。
  else if (event.data === 'pins') event.ports[0]?.postMessage(true);
});

function noteCsp(noteRoot) {
  const own = `${noteRoot} data: blob:`;
  return [
    "default-src 'none'",
    `script-src ${own} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own}`,
    `font-src ${own}`,
    `media-src ${own}`,
    `connect-src ${own}`,
    `worker-src ${own}`,
    `frame-src ${own}`,
    `manifest-src ${noteRoot}`,
    `base-uri ${noteRoot}`,
    "object-src 'none'",
    "form-action 'none'",
  ].join('; ');
}

const noteHeaders = (type, csp) => ({
  'Content-Type': type,
  'Content-Security-Policy': csp,
  'X-Content-Type-Options': 'nosniff',
  // 同一網址的內容會隨版本改變，不讓瀏覽器沿用舊的回應。
  'Cache-Control': 'no-store',
});

const escapeHtml = (text) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** message 是固定文字或已跳脫的 HTML。meta 讓閱讀器知道這不是筆記的頁面。 */
function errorPage(status, title, message, csp) {
  const body = '<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta name="color-scheme" content="light dark">'
    + `<meta name="mywebdbms-error" content="${status}">`
    + '<style>body{font-family:system-ui,sans-serif;overflow-wrap:anywhere;margin:1rem}</style>'
    + `<title>${title}</title><p>${message}`;
  return new Response(body, { status, headers: noteHeaders(MIME_TYPES.html, csp) });
}

/** 缺少的路徑以純文字顯示；給了筆記根網址就提供回首頁的連結。 */
function notFound(csp, path, noteRoot) {
  let message = '找不到這個頁面或檔案。';
  if (path !== undefined) message += `<p><code>${escapeHtml(path)}</code><p><a href="${escapeHtml(noteRoot)}">回到首頁</a>`;
  return errorPage(404, '找不到檔案', message, csp);
}

/** 讀取筆記的同步紀錄。不建立也不升級資料庫；裝置儲存不回應時放棄。 */
function readRecord(noteId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IndexedDB timeout')), 3000);
    const done = (settle, value) => { clearTimeout(timer); settle(value); };
    const open = indexedDB.open('mywebdbms');
    open.onupgradeneeded = () => open.transaction.abort();
    open.onerror = () => done(reject, open.error);
    open.onsuccess = () => {
      const database = open.result;
      database.onversionchange = () => database.close();
      try {
        const request = database.transaction('notes').objectStore('notes').get(noteId);
        request.onsuccess = () => done(resolve, request.result);
        request.onerror = () => done(reject, request.error);
      } catch (error) {
        done(reject, error);
      }
      database.close();
    };
  });
}

const redirect = (location) => new Response(null, { status: 302, headers: { Location: location } });

async function serveNote(url) {
  const { pathname, search } = new URL(url);
  const [segment, ...raw] = pathname.slice(new URL(VIEWER).pathname.length).split('/');
  // `ID~版本` 固定讀取那一版；沒有版本時讀取目前的版本。
  const [, noteId, stamp, random] = /^([A-Za-z0-9_-]+)(?:~([0-9]+)-([a-z0-9]*))?$/.exec(segment) ?? [];
  if (!noteId) return notFound("default-src 'none'");

  const noteRoot = `${VIEWER}${segment}/`;
  const keyRoot = `${VIEWER}${noteId}/`; // 快取鍵不含版本
  const csp = noteCsp(noteRoot);
  if (!raw.length) return redirect(noteRoot + search);
  const directory = raw.at(-1) === '';
  if (directory) raw[raw.length - 1] = 'index.html';
  const readable = (segment) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  };
  const missing = () => notFound(csp, raw.map(readable).join('/'), noteRoot);

  // 與寫入快取時相同的寫法：逐段解碼、正規化、再編碼。
  let segments;
  try {
    segments = raw.map((segment) => decodeURIComponent(segment).normalize('NFC'));
  } catch {
    return missing();
  }
  if (segments.some((segment) => !segment || segment.includes('/'))) return missing();
  const path = segments.map(encodeURIComponent).join('/');

  let cacheName = stamp === undefined ? undefined : `note:${noteId}:${stamp}:${random}`;
  if (cacheName === undefined) {
    try {
      cacheName = (await readRecord(noteId))?.cacheName;
    } catch {
      return errorPage(503, '無法讀取', '裝置儲存沒有回應。請返回清單，再開啟一次。', csp);
    }
    if (!cacheName) return missing();
  }

  const options = { cacheName };
  const stored = await caches.match(keyRoot + path, options);
  if (!stored) {
    if (!directory && await caches.match(`${keyRoot}${path}/index.html`, options)) {
      return redirect(`${noteRoot}${path}/${search}`);
    }
    return missing();
  }

  const extension = /\.([^./]+)$/.exec(segments.at(-1))?.[1].toLowerCase();
  const type = (Object.hasOwn(MIME_TYPES, extension ?? '') && MIME_TYPES[extension])
    || stored.headers.get('Content-Type') || 'application/octet-stream';
  return new Response(stored.body, { headers: noteHeaders(type, csp) });
}

// 主程式只從目前版本的快取回應，啟動不等待網路。快取被系統清掉時才向網路取得。
async function serveShell(url, request) {
  return await caches.match(url, { cacheName: SHELL_CACHE }) ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = request.url.split('#')[0];
  if (url.startsWith(VIEWER)) {
    // 筆記只從本機回應，找不到也不向網路查詢。
    event.respondWith(serveNote(url));
  } else if (request.method === 'GET' && SHELL_URLS.has(url.split('?')[0])) {
    event.respondWith(serveShell(SHELL_URLS.get(url.split('?')[0]), request));
  }
});
