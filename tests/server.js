// 本機伺服器與假的 Google 服務，只供開發與測試使用。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stamp } from './shell.js';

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

const MEDIA_TYPES = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  json: 'application/json',
  txt: 'text/plain',
  png: 'image/png',
};

/** 範例筆記（tests/fake_note/）在假 Drive 裡的資料夾筆記。 */
export function sampleNoteFiles(externalOrigin = 'https://example.com', parent = FAKE_ROOT_ID) {
  const directory = path.join(ROOT, 'tests/fake_note');
  return [
    entry('demo', '範例筆記/', parent),
    ...fs.readdirSync(directory).map((name) => entry(`demo-${name.replace('.', '-')}`, name, 'demo', {
      mimeType: MEDIA_TYPES[name.split('.').pop()],
      content: fs.readFileSync(path.join(directory, name), 'utf8').replaceAll('https://example.com', externalOrigin),
    })),
  ];
}

/** 沒有指定內容的檔案，給一頁以檔名為標題的 HTML。 */
const contentOf = (file) => file.content
  ?? `<!DOCTYPE html><meta charset="utf-8"><title>${file.name}</title><h1>${file.name}</h1>`;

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
  methods = []; // GET 與 OPTIONS 以外接受的方法
  #server;

  constructor(respond) {
    this.#server = http.createServer(async (request, response) => {
      // 每個回應後即斷線，不讓連線被重複使用。
      response.shouldKeepAlive = false;
      if (this.hang) return;
      let status, headers, body;
      try {
        const allowed = ['GET', 'OPTIONS', ...this.methods];
        if (!allowed.includes(request.method)) [status, headers, body] = [501, {}, ''];
        else [status, headers, body] = await respond(request, response);
      } catch (error) {
        console.error(error);
        [status, headers, body] = [500, {}, String(error)];
      }
      // 內容是函式時，由它自行決定如何分段送出。
      if (typeof body === 'function') {
        response.writeHead(status, headers);
        body(response);
        return;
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
  revocations = []; // 撤銷端點收到的 token
  revokeMode = 'ok'; // 'error'：回報失敗；'silent'：不回應，GIS 就不會回呼
  files = defaultFiles();
  // 指定某些請求出錯。回傳 null 照常，或：HTTP 狀態、'hang'（不回應），
  // { status, reason, headers }；檔案內容另有 'drop'（傳一半斷線）、'short'（少一個位元組）、
  // { stream(response, content) }（自行分段送出）。
  fault = () => null;
  attempts = new Map(); // 檔案 ID -> 下載內容的次數
  active = 0;
  maxActive = 0; // 同時處理中的 Drive 請求最高數
  // 回傳 Promise 時，該請求等它完成才回應。
  delay = () => null;
  #gate = Promise.resolve();
  #openGate = () => {};

  constructor() {
    super((request, response) => this.#respond(request, response));
    this.methods = ['POST'];
  }

  /** 撤銷端點刻意用另一個來源，主程式 CSP 沒有放行就會被擋。 */
  get revokeOrigin() {
    return `http://localhost:${this.port}`;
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

  async #respond(request, response) {
    const url = new URL(request.url, this.origin);
    if (url.pathname === '/gsi/client') {
      await this.#gate;
      const options = {
        token: FAKE_TOKEN, popupError: this.popupError, expiresIn: this.expiresIn,
        revokeUrl: `${this.revokeOrigin}/revoke`,
      };
      const script = fs.readFileSync(path.join(ROOT, 'tests/fake_google/gis.js'), 'utf8')
        .replace('__OPTIONS__', () => JSON.stringify(options));
      return [200, { 'Content-Type': CONTENT_TYPES['.js'], 'Cache-Control': 'no-store' }, script];
    }

    if (url.pathname === '/revoke') {
      if (request.method !== 'POST') return [405, {}, ''];
      let sent = '';
      for await (const chunk of request) sent += chunk;
      this.revocations.push(new URLSearchParams(sent).get('token'));
      if (this.revokeMode === 'silent') return new Promise(() => {});
      const failed = this.revokeMode === 'error';
      return [failed ? 400 : 200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
        failed ? JSON.stringify({ error: 'invalid_token' }) : ''];
    }

    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Cache-Control': 'no-store',
    };
    if (request.method === 'OPTIONS') return [204, cors, ''];

    const { authorization } = request.headers;
    this.requests.push({ path: url.pathname, search: url.search, authorization });
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    response.once('close', () => { this.active -= 1; });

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
    if (fileId && params.has('alt')) return this.#media(fileId, params, cors, fail);
    const allowed = fileId ? ['fields'] : ['q', 'fields', 'pageSize', 'pageToken'];
    if ([...params.keys()].some((key) => !allowed.includes(key))) return fail(400, 'badParameter');
    const known = ['id', 'name', 'mimeType', 'modifiedTime', 'trashed', 'parents', 'md5Checksum', 'size'];
    const shape = fileId ? /^()([A-Za-z0-9,]+)$/ : /^(nextPageToken,)?files\(([A-Za-z0-9,]+)\)$/;
    const [, paged, list] = shape.exec(params.get('fields') ?? '') ?? [];
    const wanted = list?.split(',');
    if (!wanted || wanted.some((key) => !known.includes(key))) return fail(400, 'badFields');
    // 和 Drive 一樣，只有一般檔案有 size 與 md5Checksum，size 是字串。
    const computed = (file) => {
      if (file.mimeType.startsWith('application/vnd.google-apps.')) return file;
      const content = contentOf(file);
      return {
        ...file,
        size: String(file.size ?? Buffer.byteLength(content)),
        // noMd5：模擬 Drive 沒有提供 MD5 的檔案。
        md5Checksum: file.noMd5 ? undefined : createHash('md5').update(content).digest('hex'),
      };
    };
    const pick = (file) => {
      const full = computed(file);
      return Object.fromEntries(wanted.map((key) => [key, full[key]]));
    };

    let info = { kind: 'get', id: fileId };
    if (!fileId) {
      const match = /^'([A-Za-z0-9_-]+)' in parents and trashed = false$/.exec(params.get('q'));
      const size = Number(params.get('pageSize') ?? 100);
      if (!match || !Number.isInteger(size) || size < 1 || size > 1000) return fail(400, 'badQuery');
      info = { kind: 'list', id: match[1], start: Number(params.get('pageToken') ?? 0), size };
    }

    await this.delay(info);
    const fault = this.fault(info);
    if (fault) return this.#failure(fault, cors, fail);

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

  #failure(fault, cors, fail) {
    if (fault === 'hang') return new Promise(() => {});
    if (typeof fault === 'number') return fail(fault, fault === 403 ? this.forbiddenReason : 'fakeError');
    const [status, headers, body] = fail(fault.status, fault.reason ?? 'fakeError');
    return [status, { ...headers, ...fault.headers }, body];
  }

  async #media(id, params, cors, fail) {
    if (params.get('alt') !== 'media' || [...params.keys()].length !== 1) return fail(400, 'badParameter');
    const attempt = (this.attempts.get(id) ?? 0) + 1;
    this.attempts.set(id, attempt);
    const info = { kind: 'media', id, attempt };
    await this.delay(info);
    const file = this.files.find((item) => item.id === id);
    const content = Buffer.from(file ? contentOf(file) : '');
    const headers = { ...cors, 'Content-Type': file?.mimeType ?? 'text/plain' };

    const fault = this.fault(info);
    if (fault === 'short') return [200, headers, content.subarray(0, -1)];
    if (fault === 'drop') {
      return [200, { ...headers, 'Content-Length': content.length }, (response) => {
        response.write(content.subarray(0, Math.floor(content.length / 2)), () => response.destroy());
      }];
    }
    if (fault?.stream) {
      return [200, { ...headers, 'Content-Length': content.length }, (response) => fault.stream(response, content)];
    }
    if (fault) return this.#failure(fault, cors, fail);
    if (!file) return fail(404, 'notFound');
    if (file.mimeType.startsWith('application/vnd.google-apps.')) return fail(403, 'fileNotDownloadable');
    return [200, headers, content];
  }

  /** 已請求內容的檔案 ID，依 ID 排序。 */
  fetched() {
    return this.requests
      .filter(({ search }) => search === '?alt=media')
      .map(({ path: requested }) => requested.split('/').pop())
      .sort();
  }

  /** 雲端的異動：改內容、名稱、位置等。修改時間一併更新。 */
  change(id, values) {
    Object.assign(this.files.find((file) => file.id === id), { modifiedTime: '2026-05-05T00:00:00.000Z', ...values });
  }

  /** 雲端永久刪除。 */
  remove(id) {
    this.files = this.files.filter((file) => file.id !== id);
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
      return [200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/html' }, ''];
    });
    this.paths = [];
  }
}

const history = new Map();

/** git 裡某一版的檔案。結果記下來，避免同步呼叫 git 拖慢回應。 */
function fromHistory(revision, name) {
  const key = `${revision}:${name}`;
  if (!history.has(key)) {
    try {
      history.set(key, execFileSync('git', ['show', key], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      history.set(key, null);
    }
  }
  return history.get(key);
}

/** 以子路徑提供網站。給了 google 時，改寫回應內容讓 App 連到假服務。 */
export class Site extends Server {
  // 以下兩者模擬部署了不同的內容：版本隨之改變。
  changes = {}; // 檔名 -> 對內容做的改寫函式
  revision = null; // 給定 git commit 時，改為部署那一版的網站
  // 以下模擬部署或傳輸出了問題：版本不反映。
  corrupt = {}; // 檔名 -> 對送出內容做的改寫函式
  truncated = new Set(); // 這些檔案只送出一部分就斷線
  // 回傳 Promise 時，該檔案等它完成才回應。
  delay = () => null;
  served = []; // 收到請求的檔名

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

  async #respond(request) {
    // 不解碼也不正規化路徑：編碼過的 `..` 只會是不存在的檔名。
    const requested = request.url.split(/[?#]/)[0];
    const missing = [404, { 'Content-Type': 'text/plain' }, 'not found'];
    if (!requested.startsWith(BASE_PATH)) return missing;
    const name = requested.slice(BASE_PATH.length) || 'index.html';
    if (name.includes('..') || !(SITE_FILES.has(name) || SITE_DIRS.some((dir) => name.startsWith(dir)))) return missing;
    this.served.push(name);
    await this.delay(name);
    let body = this.#deployed(name);
    if (body === null) return missing;
    // 假服務改寫了部分檔案，版本與雜湊要跟著改寫後的內容。舊版沒有雜湊區塊。
    if (name === 'sw.js' && body.includes('<shell-version>')) body = stamp(body, (file) => this.#deployed(file));
    if (Object.hasOwn(this.corrupt, name)) body = this.corrupt[name](body);

    const headers = {
      'Content-Type': CONTENT_TYPES[path.extname(name)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    };
    if (this.truncated.has(name)) headers['Content-Length'] = Buffer.byteLength(body) + 100;
    return [200, headers, body];
  }

  /** 目前部署的某個檔案內容；沒有這個檔案時回傳 null。 */
  #deployed(name) {
    let body;
    if (this.revision) {
      body = fromHistory(this.revision, name);
      if (body === null) return null;
    } else {
      const file = path.join(ROOT, name);
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return null;
      body = fs.readFileSync(file);
    }
    if (path.extname(name) !== '.png') {
      body = body.toString('utf8');
      if (this.google) body = this.#rewrite(name, body);
    }
    return Object.hasOwn(this.changes, name) ? this.changes[name](body) : body;
  }

  #rewrite(name, body) {
    const replace = (text, old, value) => {
      if (!text.includes(old)) throw new Error(`${name} 找不到要改寫的 ${old}`);
      return text.replaceAll(old, () => value);
    };

    if (name === 'index.html') { // App 的 CSP 只改放行來源
      body = replace(body, 'https://accounts.google.com', this.google.origin);
      body = replace(body, 'https://www.googleapis.com', this.google.origin);
      // 舊版的主程式沒有撤銷端點。
      body = body.replaceAll('https://oauth2.googleapis.com', this.google.revokeOrigin);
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
