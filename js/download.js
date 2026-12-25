// 下載或更新一份筆記：列出檔案、寫入新的版本快取，全部完成並核對大小後才寫入紀錄。
// 更新時沒有變動的檔案由舊版複製；完全沒有變動就不建立新版本。
import { downloadFile, FOLDER_MIME, getFile, listFolder } from './drive.js';
import { cleanUp, holdCache, newCacheName, noteUrl, STALE_MS, withNoteLock } from './library.js';
import { getNote, updateNote } from './store.js';

const FIELDS = 'id,name,mimeType,modifiedTime,md5Checksum,size';
const SHORTCUT = 'application/vnd.google-apps.shortcut';
const JUNK = new Set(['.DS_Store', 'Thumbs.db']);

export class NoteError extends Error {}

/** 資料夾筆記內的所有檔案。無法使用的項目略過並記下警告。 */
async function listTree(apiBase, token, rootId, signal) {
  const files = new Map(); // 相對路徑 -> 檔案
  const warnings = [];
  const seen = new Set([rootId]);

  const walk = async (folderId, prefix) => {
    const items = await listFolder(apiBase, token, folderId, signal, FIELDS);
    const folders = [];
    for (const item of items) {
      const name = item.name.normalize('NFC');
      const path = prefix + name;
      if (JUNK.has(name)) continue;
      if (!name || name === '.' || name === '..' || name.includes('/')) {
        warnings.push(`「${path}」的名稱無法作為路徑，已略過。`);
      } else if (item.mimeType === FOLDER_MIME) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          folders.push([item.id, `${path}/`]);
        }
      } else if (item.mimeType === SHORTCUT) {
        warnings.push(`「${path}」是捷徑，已略過。`);
      } else if (item.mimeType.startsWith('application/vnd.google-apps.')) {
        warnings.push(`「${path}」是 Google 文件等原生檔案，無法下載，已略過。`);
      } else {
        const other = files.get(path);
        if (other) warnings.push(`有多個同名檔案「${path}」，只下載最新修改的一個。`);
        // modifiedTime 是固定格式的 UTC 時間，可直接比較字串。
        if (!other || item.modifiedTime > other.modifiedTime) files.set(path, item);
      }
    }
    await settleAll(folders.map(([id, path]) => walk(id, path)));
  };

  await walk(rootId, '');
  if (!files.has('index.html')) {
    throw new NoteError('這份筆記在雲端已沒有 index.html（可能在上次同步後被移除）。請返回清單按「同步」。');
  }
  return { files, warnings };
}

/** 單檔筆記對應到虛擬路徑 index.html。 */
async function listSingle(apiBase, token, fileId, signal) {
  const file = await getFile(apiBase, token, fileId, signal, `${FIELDS},trashed`);
  if (file.trashed) throw new NoteError('這份筆記在雲端已移到垃圾桶。請返回清單按「同步」。');
  return { files: new Map([['index.html', file]]), warnings: [], name: file.name };
}

/** 等全部結束才回報失敗，之後不會再有寫入。 */
async function settleAll(promises) {
  const results = await Promise.allSettled(promises);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/** 舊版的檔案內容是否和雲端相同。有 MD5 就比 MD5，否則要是同一個檔案且修改時間與大小都沒變。 */
function sameContent(old, file) {
  if (old.md5Checksum && file.md5Checksum) return old.md5Checksum === file.md5Checksum;
  return old.fileId === file.id && old.modifiedTime === file.modifiedTime
    && (file.size === undefined || old.size === Number(file.size));
}

/** 雲端的檔案清單和本機紀錄是否不同（路徑增減或內容改變）。 */
function differs(files, record) {
  return files.size !== Object.keys(record.files).length
    || [...files].some(([path, file]) => !Object.hasOwn(record.files, path) || !sameContent(record.files[path], file));
}

/** 舊版裡內容相同的檔案，改名或搬移過也找得到；沒有或已遺失時回傳 null。 */
async function reusable(record, path, file) {
  if (!record) return null;
  const paths = Object.keys(record.files).filter((old) => sameContent(record.files[old], file));
  if (paths.includes(path)) paths.unshift(path);
  for (const old of paths) {
    const stored = await caches.match(noteUrl(record.id, old), { cacheName: record.cacheName });
    const body = await stored?.blob();
    if (body && body.size === record.files[old].size) return body;
  }
  return null;
}

/** 所有檔案都和雲端相同，而且還在裝置上。 */
async function unchanged(files, record) {
  if (differs(files, record)) return false;
  for (const path of files.keys()) {
    if (!await caches.match(noteUrl(record.id, path), { cacheName: record.cacheName })) return false;
  }
  return true;
}

const describe = (files, sizeOf) => Object.fromEntries([...files].map(([path, file]) => [path, {
  fileId: file.id,
  md5Checksum: file.md5Checksum,
  modifiedTime: file.modifiedTime,
  size: sizeOf(path),
}]));

/** 紀錄的版本標記：換版或重新確認過就不同。 */
export const revision = (record) => record && `${record.cacheName} ${record.syncedAt}`;

/**
 * 一次下載或更新工作。run() 因 401 失敗時保留已下載的檔案，換新 token 後再呼叫即接續；
 * 其他失敗或取消時呼叫 discard()。update 為 true 時只更新仍有紀錄的筆記。
 * force 為 true 時重抓全部檔案，不沿用舊版的任何內容。rootId 是筆記所屬的根資料夾。
 */
export function createDownload({ apiBase, entry, rootId, update = false, force = false, onProgress = () => {} }) {
  const cacheName = newCacheName(entry.id);
  const done = new Map(); // 相對路徑 -> 位元組
  const received = new Map(); // 相對路徑 -> 從雲端收到的位元組
  let listing = null;
  let listedAt; // 列出雲端檔案時的紀錄版本
  let release = null;
  let controller = null;
  let running = null;
  let cancelled = false;

  async function list(token, signal, record) {
    signal.throwIfAborted();
    if (listing) return listing;
    listedAt = revision(record);
    listing = entry.type === 'folder-note'
      ? await listTree(apiBase, token, entry.id, signal)
      : await listSingle(apiBase, token, entry.id, signal);
    return listing;
  }

  /** 記下「有更新」；更新成功寫入新紀錄時自然消失。 */
  const markStale = (record) => updateNote(entry.id, (current) => current?.cacheName === record.cacheName
    && { ...current, stale: true });

  async function check(token) {
    const { signal } = controller;
    const record = await getNote(entry.id);
    if (!record) return;
    try {
      const { files } = await list(token, signal, record);
      if (differs(files, record)) await markStale(record);
    } catch (error) {
      // 雲端的內容已經無法組成這份筆記，也算有變動。
      if (error instanceof NoteError) await markStale(record);
      throw error;
    }
  }

  const drop = async () => {
    await caches.delete(cacheName);
    done.clear();
    received.clear();
    release?.();
    release = null;
  };

  /** 依 base 建立新版本。另一個分頁搶先寫入時回傳 null，由呼叫端重新比對。 */
  async function write(token, signal, base) {
    const files = [...listing.files];
    const name = listing.name ?? entry.name;
    if (!force && base && await unchanged(listing.files, base)) {
      signal.throwIfAborted();
      const record = await updateNote(entry.id, (current) => current?.cacheName === base.cacheName && {
        ...current,
        name,
        rootId: current.rootId ?? rootId,
        syncedAt: Date.now(),
        files: describe(listing.files, (path) => base.files[path].size),
        warnings: listing.warnings,
        stale: false,
      });
      if (!record) return null;
      await drop();
      return { record, changed: false };
    }

    const totalSize = files.reduce((sum, [, file]) => sum + Number(file.size ?? 0), 0);
    const partial = new Map();
    const report = () => onProgress({
      files: done.size,
      totalFiles: files.length,
      bytes: [...done.values(), ...partial.values()].reduce((sum, bytes) => sum + bytes, 0),
      totalBytes: totalSize,
      fetched: [...received.values(), ...partial.values()].reduce((sum, bytes) => sum + bytes, 0),
    });
    report();

    release ??= await holdCache(cacheName);
    const cache = await caches.open(cacheName);
    let failure = null;
    await Promise.all(files.filter(([path]) => !done.has(path)).map(async ([path, file]) => {
      try {
        const size = file.size === undefined ? undefined : Number(file.size);
        const old = force ? null : await reusable(base, path, file);
        const body = old ?? await downloadFile(apiBase, token, file.id, signal, {
          size,
          onBytes: (bytes) => {
            partial.set(path, bytes);
            report();
          },
        });
        signal.throwIfAborted();
        await cache.put(noteUrl(entry.id, path), new Response(body, { headers: { 'Content-Type': file.mimeType } }));
        partial.delete(path);
        done.set(path, body.size);
        if (!old) received.set(path, body.size);
        report();
      } catch (error) {
        partial.delete(path);
        if (!failure && !signal.aborted) {
          failure = error;
          error.file = path;
          controller.abort(); // 停下其他檔案
        }
      }
    }));
    if (failure) throw failure;
    signal.throwIfAborted();

    for (const [path] of files) {
      if (!await cache.match(noteUrl(entry.id, path))) throw new NoteError('裝置上的檔案不完整，請再試一次。');
    }
    signal.throwIfAborted();
    const record = {
      id: entry.id,
      name,
      type: entry.type,
      rootId: base?.rootId ?? rootId,
      cacheName,
      syncedAt: Date.now(),
      size: [...done.values()].reduce((sum, bytes) => sum + bytes, 0),
      files: describe(listing.files, (path) => done.get(path)),
      warnings: listing.warnings,
      retired: base ? [
        ...(base.retired ?? []).filter((old) => Date.now() - old.at < STALE_MS),
        { cacheName: base.cacheName, at: Date.now() },
      ] : [],
    };
    if (!await updateNote(entry.id, (current) => current?.cacheName === base?.cacheName && record)) return null;
    release();
    release = null;
    return { record, changed: true };
  }

  async function download(token) {
    const { signal } = controller;
    // 先確認裝置儲存可用，免得下載完才發現無法保存。
    const before = await getNote(entry.id);
    signal.throwIfAborted();
    await list(token, signal, before);
    const result = await withNoteLock(entry.id, signal, async () => {
      for (let tries = 0; tries < 3; tries += 1) {
        const base = await getNote(entry.id);
        if (update && !base) return { record: null, changed: false }; // 期間已被清除
        // 列出檔案之後紀錄已被別處更新：清單可能比它舊，重新列出，避免蓋回舊內容。
        if (revision(base) !== listedAt) {
          listing = null;
          await drop();
          await list(token, signal, base);
        }
        const written = await write(token, signal, base);
        if (written) return written;
      }
      throw new NoteError('另一個分頁正在更新這份筆記，請稍後再同步一次。');
    });
    // 換下的版本沒有人在用就刪除。
    if (result.changed) await cleanUp().catch(() => {});
    return result;
  }

  const start = (task, token) => {
    controller = new AbortController();
    if (cancelled) controller.abort();
    running = task(token);
    return running;
  };

  return {
    /** 只比對雲端與本機，有差異就標記。 */
    check: (token) => start(check, token),
    /** 回傳 { record, changed }。 */
    run: (token) => start(download, token),
    /** 停止並刪除未完成的版本。 */
    async discard() {
      cancelled = true;
      controller?.abort();
      await running?.catch(() => {});
      // 已經寫入紀錄的版本不刪（取消得太晚）。
      const record = await getNote(entry.id).catch(() => null);
      if (record?.cacheName !== cacheName) await caches.delete(cacheName);
      release?.();
      release = null;
    },
  };
}
