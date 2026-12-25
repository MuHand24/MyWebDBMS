// Service Worker：快取主程式，並以虛擬路徑提供本機筆記。不處理 token。
const SHELL_FILES = [
  'index.html',
  'app.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/auth.js',
  'js/browse.js',
  'js/catalog.js',
  'js/config.js',
  'js/download.js',
  'js/downloads.js',
  'js/drive.js',
  'js/folder-input.js',
  'js/library.js',
  'js/links.js',
  'js/reader.js',
  'js/store.js',
  'js/toolbar.js',
  'js/update.js',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

// <shell-version> 由 `npm run shell:update` 產生，請勿手改。
const SHELL_VERSION = 'c1b3a34c8a76d087';
const SHELL_HASHES = {
  'index.html': '92287c8c5140f34a641513a66710eb56899389442786163969ffeb5709102e1d',
  'app.css': 'c3a5e8ecd85698f9c140690b5096d371af8d7d69b9026d48d492c2ece81181d3',
  'manifest.webmanifest': '65054e035e598c7f37563cefdce857de32c764520fa90696a625dd286bccf9b4',
  'js/app.js': 'bf972d7f87e324d53539f49677be2c3e8844329a167255bd4ae2ec9529a86e8f',
  'js/auth.js': 'e9a78943519f15365231ae0bb8a49617c8f843720fedad75aa53cee7a2e7df7c',
  'js/browse.js': '08ca34861c0315b41727fbff1a02b78e5c9d48c535ad294daf5cc37b28fbef43',
  'js/catalog.js': '4f84d86d9da5150b2c6b9e7ac41e0100b3b9ae6707fcdd90072b7052d8d3a243',
  'js/config.js': 'c9200248f6c6ee9fa19dc5dc3cb0882dcbfb11a42a86dddc6f91fda6b3a9f921',
  'js/download.js': '0c22380bda9667efc775381df7b0caea669e092f59314cb09610c9f77b501d1a',
  'js/downloads.js': 'ff490e8034a4077917065228abae0ec1e8b5ff33891da6fb8224ee289137c440',
  'js/drive.js': 'da2cc137c5ecb7d4163a492e844181480f7e63be1db5753680c1ccc48fb702d0',
  'js/folder-input.js': '93532e536bd0f455cc6eb1ed2fdb65e630b8aed3c59fc5027cf7b4c67456a07b',
  'js/library.js': '21865451898f2f06a79dbd3ecbcd73a2c5812c33813bfdc910433f65fca9cb08',
  'js/links.js': 'ca63cb4d4787a1fdae147b3003e0f4a8c5c5bb1daa3fffce456963f5ddae2fff',
  'js/reader.js': '9e2229eefe3d572549dbc804fd8a2f643798e6c729e8723993728501396c3c72',
  'js/store.js': '3b9a060fb149c20302c9cd3bcad2075a71a59ccb42074cee385725d9ac3fe90a',
  'js/toolbar.js': 'cfdbbd8b653b9fb12a655f8004d5589472f9acdcbb38aeb9db0b24801a7d8815',
  'js/update.js': 'eea46c5c017b90262f08fd1d66982eff2918e1092153848160922a7c345f9a40',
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
  const [noteId, ...raw] = pathname.slice(new URL(VIEWER).pathname.length).split('/');
  if (!/^[A-Za-z0-9_-]+$/.test(noteId)) return notFound("default-src 'none'");

  const noteRoot = `${VIEWER}${noteId}/`;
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

  let record;
  try {
    record = await readRecord(noteId);
  } catch {
    return errorPage(503, '無法讀取', '裝置儲存沒有回應。請返回清單，再開啟一次。', csp);
  }
  if (!record) return missing();

  const options = { cacheName: record.cacheName };
  const stored = await caches.match(noteRoot + path, options);
  if (!stored) {
    if (!directory && await caches.match(`${noteRoot}${path}/index.html`, options)) {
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
