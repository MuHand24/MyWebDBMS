// Service Worker：快取主程式，並以虛擬路徑提供本機筆記。不處理 token。
const SHELL_CACHE = 'shell-v2'; // SHELL_FILES 清單有變動時遞增
const SHELL_FILES = [
  './',
  'index.html',
  'app.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/auth.js',
  'js/browse.js',
  'js/catalog.js',
  'js/config.js',
  'js/drive.js',
  'js/folder-input.js',
  'js/reader.js',
  'js/sample-note.js',
  'js/store.js',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

const SCOPE = self.registration.scope;
const VIEWER = `${SCOPE}viewer/`;
const SHELL_URLS = new Set(SHELL_FILES.map((file) => new URL(file, SCOPE).href));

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

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL_FILES.map((file) => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // 只清除舊版主程式，不動筆記快取。
    for (const name of await caches.keys()) {
      if (name.startsWith('shell-') && name !== SHELL_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'claim') event.waitUntil(self.clients.claim());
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

function notFound(csp) {
  const body = '<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>找不到檔案</title><p>找不到這個頁面或檔案。';
  return new Response(body, {
    status: 404,
    headers: { 'Content-Type': MIME_TYPES.html, 'Content-Security-Policy': csp },
  });
}

async function serveNote(url) {
  const [noteId] = url.slice(VIEWER.length).split('/');
  if (!/^[A-Za-z0-9_-]+$/.test(noteId)) return notFound("default-src 'none'");

  const csp = noteCsp(`${VIEWER}${noteId}/`);
  const target = new URL(url);
  target.search = '';
  if (target.pathname.endsWith('/')) target.pathname += 'index.html';

  const cache = await caches.open(`note-${noteId}`);
  const stored = await cache.match(target.href);
  if (!stored) return notFound(csp);

  const extension = target.pathname.split('.').pop().toLowerCase();
  return new Response(stored.body, {
    headers: {
      'Content-Type': MIME_TYPES[extension] ?? stored.headers.get('Content-Type') ?? 'application/octet-stream',
      'Content-Security-Policy': csp,
    },
  });
}

// 主程式以網路優先，重新部署後下次開啟即生效；離線或網路太慢時改用快取。
// 本次啟動一旦失敗過，其餘檔案直接用快取，避免模組逐層累加逾時。下次開啟頁面時重新嘗試。
let networkFailed = false;

async function serveShell(url, isNavigation) {
  if (isNavigation) networkFailed = false;
  const cache = await caches.open(SHELL_CACHE);
  const stored = await cache.match(url);
  if (networkFailed && stored) return stored;
  try {
    const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(3000) });
    if (!response.ok) return stored ?? response;
    await cache.put(url, response.clone());
    return response;
  } catch (error) {
    networkFailed = true;
    if (stored) return stored;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = request.url.split('#')[0];
  if (url.startsWith(VIEWER)) {
    // 筆記只從本機回應，找不到也不向網路查詢。
    event.respondWith(serveNote(url));
  } else if (request.method === 'GET' && SHELL_URLS.has(url.split('?')[0])) {
    event.respondWith(serveShell(url.split('?')[0], request.mode === 'navigate'));
  }
});
