// 下載一份筆記：列出檔案、寫入新的版本快取，全部完成並核對大小後才寫入紀錄。
import { downloadFile, FOLDER_MIME, getFile, listFolder } from './drive.js';
import { holdCache, newCacheName, noteUrl } from './library.js';
import { getNote, putNote } from './store.js';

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
  return { files: new Map([['index.html', file]]), warnings: [] };
}

/** 等全部結束才回報失敗，之後不會再有寫入。 */
async function settleAll(promises) {
  const results = await Promise.allSettled(promises);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * 一次下載工作。run() 因 401 失敗時保留已下載的檔案，換新 token 後再呼叫即接續；
 * 其他失敗或取消時呼叫 discard()。
 */
export function createDownload({ apiBase, entry, onProgress }) {
  const cacheName = newCacheName(entry.id);
  const done = new Map(); // 相對路徑 -> 位元組
  let listing = null;
  let release = null;
  let controller = null;
  let running = null;
  let cancelled = false;

  async function download(token) {
    // 先確認裝置儲存可用，免得下載完才發現無法保存。
    await getNote(entry.id);
    release ??= await holdCache(cacheName);
    const { signal } = controller;
    signal.throwIfAborted();
    listing ??= entry.type === 'folder-note'
      ? await listTree(apiBase, token, entry.id, signal)
      : await listSingle(apiBase, token, entry.id, signal);

    const files = [...listing.files];
    const totalSize = files.reduce((sum, [, file]) => sum + Number(file.size ?? 0), 0);
    const partial = new Map();
    const report = () => onProgress({
      files: done.size,
      totalFiles: files.length,
      bytes: [...done.values(), ...partial.values()].reduce((sum, bytes) => sum + bytes, 0),
      totalBytes: totalSize,
    });
    report();

    const cache = await caches.open(cacheName);
    let failure = null;
    await Promise.all(files.filter(([path]) => !done.has(path)).map(async ([path, file]) => {
      try {
        const size = file.size === undefined ? undefined : Number(file.size);
        const body = await downloadFile(apiBase, token, file.id, signal, {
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
      name: entry.name,
      type: entry.type,
      cacheName,
      syncedAt: Date.now(),
      size: [...done.values()].reduce((sum, bytes) => sum + bytes, 0),
      files: Object.fromEntries(files.map(([path, file]) => [path, {
        fileId: file.id,
        md5Checksum: file.md5Checksum,
        modifiedTime: file.modifiedTime,
        size: done.get(path),
      }])),
      warnings: listing.warnings,
    };
    const previous = await getNote(entry.id);
    await putNote(record);
    release();
    if (previous && previous.cacheName !== cacheName) await caches.delete(previous.cacheName).catch(() => {});
    return record;
  }

  return {
    run(token) {
      controller = new AbortController();
      if (cancelled) controller.abort();
      running = download(token);
      return running;
    },
    /** 停止並刪除未完成的版本。 */
    async discard() {
      cancelled = true;
      controller?.abort();
      await running?.catch(() => {});
      // 已經寫入紀錄的版本不刪（取消得太晚）。
      const record = await getNote(entry.id).catch(() => null);
      if (record?.cacheName !== cacheName) await caches.delete(cacheName);
      release?.();
    },
  };
}
