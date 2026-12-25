// Drive 用戶端：只讀取檔案資料與資料夾清單。
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

const TIMEOUT_MS = 20_000; // 單一請求（含讀完回應）的上限

export class DriveError extends Error {
  // status 為 0 代表沒有得到回應，reason 是 'timeout' 或 'network'。
  constructor(status, reason = '') {
    super(`Drive HTTP ${status} ${reason}`);
    this.status = status;
    this.reason = reason;
  }
}

async function request(url, token, signal) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; abort(); }, TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new DriveError(response.status, body?.error?.errors?.[0]?.reason);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof DriveError) throw error;
    throw new DriveError(0, timedOut ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export function getFile(apiBase, token, fileId, signal) {
  const query = new URLSearchParams({ fields: 'id,name,mimeType,trashed' });
  return request(`${apiBase}/files/${encodeURIComponent(fileId)}?${query}`, token, signal);
}

export async function listFolder(apiBase, token, folderId, signal) {
  const files = [];
  let pageToken;
  do {
    const query = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime)',
      pageSize: '1000',
    });
    if (pageToken) query.set('pageToken', pageToken);
    const page = await request(`${apiBase}/files?${query}`, token, signal);
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}
