// Drive 用戶端：讀取檔案資料、資料夾清單與檔案內容。
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

const MAX_ACTIVE = 5; // 所有 Drive 請求合計
const STALL_MS = 20_000; // 多久沒有收到資料就放棄；不限制總時間
const MAX_ATTEMPTS = 4;
const MAX_STALLS = 2; // 懸住每次都要等很久，少試幾次
const MAX_RETRY_AFTER_MS = 30_000;

export class DriveError extends Error {
  // status 為 0 代表沒有得到完整的回應，reason 是 'timeout'、'network' 或 'size'。
  constructor(status, reason = '', retryAfter = 0) {
    super(`Drive HTTP ${status} ${reason}`);
    this.status = status;
    this.reason = reason;
    this.retryAfter = retryAfter;
  }
}

let active = 0;
const waiting = [];

function acquire(signal) {
  return new Promise((resolve, reject) => {
    const release = () => {
      active -= 1;
      waiting.shift()?.();
    };
    const take = () => {
      signal.removeEventListener('abort', cancel);
      active += 1;
      resolve(release);
    };
    const cancel = () => {
      waiting.splice(waiting.indexOf(take), 1);
      reject(signal.reason);
    };
    if (signal.aborted) reject(signal.reason);
    else if (active < MAX_ACTIVE) take();
    else {
      waiting.push(take);
      signal.addEventListener('abort', cancel, { once: true });
    }
  });
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
}

/** Retry-After 是秒數或日期。 */
function retryAfterMs(header) {
  if (!header) return 0;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Math.min(Math.max(ms || 0, 0), MAX_RETRY_AFTER_MS);
}

async function attempt(url, token, signal, onBytes) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort);
  let stalled = false;
  let timer = null;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { stalled = true; abort(); }, STALL_MS);
  };
  alive();
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    alive();
    const chunks = [];
    let size = 0;
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      chunks.push(value);
      size += value.byteLength;
      if (response.ok) onBytes?.(size);
    }
    const body = new Blob(chunks);
    if (!response.ok) {
      const data = await body.text().then(JSON.parse).catch(() => null);
      throw new DriveError(response.status, data?.error?.errors?.[0]?.reason,
        retryAfterMs(response.headers.get('Retry-After')));
    }
    return body;
  } catch (error) {
    if (error instanceof DriveError) throw error;
    signal.throwIfAborted();
    throw new DriveError(0, stalled ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function isTransient({ status, reason }) {
  if (status === 429 || status >= 500) return true;
  if (status === 403) return reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded';
  return status === 0 && navigator.onLine;
}

/** 有限次重試暫時性錯誤，間隔遞增並加上抖動。 */
async function request(url, token, signal, { onBytes, size } = {}) {
  const release = await acquire(signal);
  try {
    let stalls = 0;
    for (let tries = 1; ; tries += 1) {
      try {
        const body = await attempt(url, token, signal, onBytes);
        if (size !== undefined && body.size !== size) throw new DriveError(0, 'size');
        return body;
      } catch (error) {
        if (!(error instanceof DriveError)) throw error;
        if (error.reason === 'timeout') stalls += 1;
        if (tries >= MAX_ATTEMPTS || stalls >= MAX_STALLS || !isTransient(error)) throw error;
        onBytes?.(0);
        const backoff = 1000 * 2 ** (tries - 1) + Math.random() * 1000;
        await sleep(Math.max(backoff, error.retryAfter), signal);
      }
    }
  } finally {
    release();
  }
}

async function requestJson(url, token, signal) {
  const body = await request(url, token, signal);
  try {
    return JSON.parse(await body.text());
  } catch {
    throw new DriveError(0, 'network');
  }
}

export function getFile(apiBase, token, fileId, signal, fields = 'id,name,mimeType,trashed') {
  const query = new URLSearchParams({ fields });
  return requestJson(`${apiBase}/files/${encodeURIComponent(fileId)}?${query}`, token, signal);
}

export async function listFolder(apiBase, token, folderId, signal, fields = 'id,name,mimeType,modifiedTime') {
  const files = [];
  let pageToken;
  do {
    const query = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: `nextPageToken,files(${fields})`,
      pageSize: '1000',
    });
    if (pageToken) query.set('pageToken', pageToken);
    const page = await requestJson(`${apiBase}/files?${query}`, token, signal);
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

/** 檔案內容。size 是 Drive 回報的大小，不符視為失敗。 */
export function downloadFile(apiBase, token, fileId, signal, { size, onBytes }) {
  return request(`${apiBase}/files/${encodeURIComponent(fileId)}?alt=media`, token, signal, { size, onBytes });
}
