// 本機伺服器與假的 Google 服務，只供開發與測試使用。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASE_PATH = '/MyWebDBMS/';

// 只提供上線網站的檔案，避免本機伺服器把 .git、node_modules 等內容送出去。
const SITE_FILES = new Set(['index.html', 'app.css', 'sw.js', 'manifest.webmanifest']);
const SITE_DIRS = ['js/', 'icons/', 'sample-note/'];
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

export const FAKE_TOKEN = 'fake-access-token';
export const FAKE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
export const FAKE_ROOT_ID = 'fake-root-folder';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** 假 Drive 裡的一個檔案或資料夾。名稱以 / 結尾代表資料夾。 */
export function entry(id, name, parent, extra = {}) {
  const folder = name.endsWith('/');
  return {
    id,
    name: folder ? name.slice(0, -1) : name,
    mimeType: folder ? FOLDER_MIME : 'text/html',
    parents: parent ? [parent] : [],
    modifiedTime: '2026-01-01T00:00:00.000Z',
    trashed: false,
    ...extra,
  };
}

const defaultFiles = () => [
  entry(FAKE_ROOT_ID, '我的筆記/'),
  entry('code', '程式筆記/', FAKE_ROOT_ID),
  entry('empty', '<b>不是粗體</b>/', FAKE_ROOT_ID),
  entry('trip', '旅行 清單.html', FAKE_ROOT_ID),
  entry('store', '.DS_Store', FAKE_ROOT_ID, { mimeType: 'application/octet-stream' }),
  entry('doc', '原生文件.html', FAKE_ROOT_ID, { mimeType: 'application/vnd.google-apps.document' }),
  entry('link', '捷徑.html', FAKE_ROOT_ID, { mimeType: 'application/vnd.google-apps.shortcut' }),
  entry('gone', '垃圾桶.html', FAKE_ROOT_ID, { trashed: true }),
  entry('deep', '進階/', 'code'),
  entry('ch10', 'ch10.HTM', 'deep'),
  entry('ch2', 'ch2.html', 'deep'),
  entry('book', '手冊/', 'code'),
  entry('book-index', 'index.html', 'book'),
  entry('book-assets', 'assets/', 'book'),
  entry('book-page', '內頁.html', 'book-assets'),
];

/** 服務一個處理器（回傳 [狀態, 標頭, 內容]）；stop() 之後該埠號真的無法連線。 */
class Server {
  // true 之後收下連線但不回應，直到 stop()。
  hang = false;
  #server;

  constructor(respond) {
    this.#server = http.createServer(async (request, response) => {
      // 每個回應後即斷線，不讓連線被重複使用。
      response.shouldKeepAlive = false;
      if (this.hang) return;
      let status, headers, body;
      try {
        if (request.method !== 'GET' && request.method !== 'OPTIONS') [status, headers, body] = [501, {}, ''];
        else [status, headers, body] = await respond(request);
      } catch (error) {
        console.error(error);
        [status, headers, body] = [500, {}, String(error)];
      }
      response.writeHead(status, { 'Content-Length': Buffer.byteLength(body), ...headers });
      response.end(body);
    });
  }

  async start(port = 0) {
    await new Promise((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(port, '127.0.0.1', resolve);
    });
    this.port = this.#server.address().port;
    this.origin = `http://127.0.0.1:${this.port}`;
    return this;
  }

  async stop() {
    if (!this.#server.listening) return;
    const closed = new Promise((resolve) => this.#server.close(resolve));
    this.#server.closeAllConnections();
    await closed;
  }
}

/** 假的 GIS script 與 Drive API。測試可調整屬性來模擬各種狀況。 */
export class FakeGoogle extends Server {
  requests = []; // { path, search, authorization }
  popupError = null; // 例如 'popup_closed'
  expiresIn = 3599;
  forbiddenReason = 'accessNotConfigured';
  pageSize = 2;
  files = defaultFiles();
  // 指定某些請求出錯：回傳 HTTP 狀態、'hang'（不回應）或 null（照常）。
  fault = () => null;
  // 回傳 Promise 時，該請求等它完成才回應。
  delay = () => null;
  #gate = Promise.resolve();
  #openGate = () => {};

  constructor() {
    super((request) => this.#respond(request));
  }

  // 讓 GIS script 暫停回應，直到 releaseGis()。
  holdGis() {
    this.#gate = new Promise((resolve) => { this.#openGate = resolve; });
  }

  releaseGis() {
    this.#openGate();
  }

  async stop() {
    this.releaseGis();
    await super.stop();
  }

  async #respond(request) {
    const url = new URL(request.url, this.origin);
    if (url.pathname === '/gsi/client') {
      await this.#gate;
      const options = { token: FAKE_TOKEN, popupError: this.popupError, expiresIn: this.expiresIn };
      const script = fs.readFileSync(path.join(ROOT, 'tests/fake_google/gis.js'), 'utf8')
        .replace('__OPTIONS__', () => JSON.stringify(options));
      return [200, { 'Content-Type': CONTENT_TYPES['.js'], 'Cache-Control': 'no-store' }, script];
    }

    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization',
      'Cache-Control': 'no-store',
    };
    if (request.method === 'OPTIONS') return [204, cors, ''];

    const { authorization } = request.headers;
    this.requests.push({ path: url.pathname, search: url.search, authorization });

    const reply = (status, data) => [
      status,
      { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
      JSON.stringify(data),
    ];
    const fail = (status, reason) => reply(status, { error: { code: status, errors: [{ reason }] } });

    const route = /^\/drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname);
    if (!route) return fail(404, 'notFound');
    if (authorization !== `Bearer ${FAKE_TOKEN}`) return fail(401, 'authError');

    // 只接受 App 應該用到的參數；沒有要求的欄位一律不回傳。
    const [, fileId] = route;
    const params = url.searchParams;
    const allowed = fileId ? ['fields'] : ['q', 'fields', 'pageSize', 'pageToken'];
    if ([...params.keys()].some((key) => !allowed.includes(key))) return fail(400, 'badParameter');
    const known = ['id', 'name', 'mimeType', 'modifiedTime', 'trashed', 'parents'];
    const shape = fileId ? /^()([A-Za-z0-9,]+)$/ : /^(nextPageToken,)?files\(([A-Za-z0-9,]+)\)$/;
    const [, paged, list] = shape.exec(params.get('fields') ?? '') ?? [];
    const wanted = list?.split(',');
    if (!wanted || wanted.some((key) => !known.includes(key))) return fail(400, 'badFields');
    const pick = (file) => Object.fromEntries(wanted.map((key) => [key, file[key]]));

    let info = { kind: 'get', id: fileId };
    if (!fileId) {
      const match = /^'([A-Za-z0-9_-]+)' in parents and trashed = false$/.exec(params.get('q'));
      const size = Number(params.get('pageSize') ?? 100);
      if (!match || !Number.isInteger(size) || size < 1 || size > 1000) return fail(400, 'badQuery');
      info = { kind: 'list', id: match[1], start: Number(params.get('pageToken') ?? 0), size };
    }

    await this.delay(info);
    const fault = this.fault(info);
    if (fault === 'hang') return new Promise(() => {});
    if (fault) return fail(fault, fault === 403 ? this.forbiddenReason : 'fakeError');

    if (info.kind === 'get') {
      const file = this.files.find((item) => item.id === info.id);
      return file ? reply(200, pick(file)) : fail(404, 'notFound');
    }
    const children = this.files.filter((item) => item.parents.includes(info.id) && !item.trashed);
    const end = info.start + Math.min(this.pageSize, info.size);
    const data = { files: children.slice(info.start, end).map(pick) };
    if (paged && end < children.length) data.nextPageToken = String(end);
    return reply(200, data);
  }

  /** 已收到的清單請求所查詢的資料夾 ID（每一頁一筆）。 */
  listed() {
    return this.requests
      .map(({ search }) => /^'([^']+)'/.exec(new URLSearchParams(search).get('q') ?? '')?.[1])
      .filter(Boolean);
  }
}

/** 扮演「外部網站」，記下所有抵達的請求。 */
export class Recorder extends Server {
  constructor() {
    super((request) => {
      this.paths.push(request.url);
      return [200, { 'Access-Control-Allow-Origin': '*' }, ''];
    });
    this.paths = [];
  }
}

/** 以子路徑提供網站。給了 google 時，改寫回應內容讓 App 連到假服務。 */
export class Site extends Server {
  changes = {}; // 檔名 -> 對內容做的改寫函式
  truncated = new Set(); // 這些檔案只送出一部分就斷線

  constructor({ google = null, externalOrigin = null, clientId = FAKE_CLIENT_ID } = {}) {
    super((request) => this.#respond(request));
    this.google = google;
    this.externalOrigin = externalOrigin;
    this.clientId = clientId;
  }

  async start(port = 0) {
    await super.start(port);
    this.url = `${this.origin}${BASE_PATH}`;
    return this;
  }

  #respond(request) {
    // 不解碼也不正規化路徑：編碼過的 `..` 只會是不存在的檔名。
    const requested = request.url.split(/[?#]/)[0];
    const missing = [404, { 'Content-Type': 'text/plain' }, 'not found'];
    if (!requested.startsWith(BASE_PATH)) return missing;
    const name = requested.slice(BASE_PATH.length) || 'index.html';
    if (name.includes('..') || !(SITE_FILES.has(name) || SITE_DIRS.some((dir) => name.startsWith(dir)))) return missing;
    const file = path.join(ROOT, name);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return missing;

    let body = fs.readFileSync(file, 'utf8');
    const binary = path.extname(file) === '.png';
    if (binary) body = fs.readFileSync(file);
    else if (this.google) body = this.#rewrite(name, body);
    if (Object.hasOwn(this.changes, name)) body = this.changes[name](body);

    const headers = {
      'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    };
    if (this.truncated.has(name)) headers['Content-Length'] = Buffer.byteLength(body) + 100;
    return [200, headers, body];
  }

  #rewrite(name, body) {
    const replace = (text, old, value) => {
      if (!text.includes(old)) throw new Error(`${name} 找不到要改寫的 ${old}`);
      return text.replaceAll(old, () => value);
    };

    if (name === 'index.html') { // App 的 CSP 只改放行來源
      body = replace(body, 'https://accounts.google.com', this.google.origin);
      body = replace(body, 'https://www.googleapis.com', this.google.origin);
    }
    if (name === 'js/config.js') { // scope 是識別字串，不改寫
      for (const address of ['https://accounts.google.com/gsi/client', 'https://www.googleapis.com/drive/v3']) {
        body = replace(body, address, this.google.origin + new URL(address).pathname);
      }
      // 正式值不論空白或已填入，一律換成測試值。
      const clientId = /clientId: '[^']*'/g;
      if (body.match(clientId)?.length !== 1) throw new Error(`${name} 找不到要改寫的 clientId`);
      body = body.replace(clientId, () => `clientId: '${this.clientId}'`);
    }
    if (name === 'sample-note/script.js' && this.externalOrigin) {
      body = replace(body, 'https://example.com', this.externalOrigin);
    }
    return body;
  }
}
