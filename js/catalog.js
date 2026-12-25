// 目錄：由筆記根資料夾逐層掃描 Drive，整理成分類與筆記的清單。
import { FOLDER_MIME, getFile, listFolder } from './drive.js';

const CONCURRENCY = 5;
const NOTE_FILE = /\.html?$/i;

export class RootError extends Error {
  constructor(kind) { // 'not-folder' 或 'trashed'
    super(kind);
    this.kind = kind;
  }
}

// 排除資料夾、捷徑與 Google 原生文件。
const isFile = (item) => !item.mimeType.startsWith('application/vnd.google-apps.');
const hasIndex = (items) => items.some((item) => item.name === 'index.html' && isFile(item));

/** 逐層列出資料夾，同時最多 CONCURRENCY 個請求。任何一個失敗就整個失敗。 */
async function walk(rootId, list, signal, onProgress) {
  const folders = new Map(); // ID -> { isNote, items }
  const queue = [rootId];
  const seen = new Set(queue);
  const controller = new AbortController();
  signal.addEventListener('abort', () => controller.abort(), { once: true });

  await new Promise((resolve, reject) => {
    let active = 0;
    let failed = false;
    const visit = async (id) => {
      const items = await list(id, controller.signal);
      // 資料夾筆記的內部不再掃描；根資料夾一律是分類。
      const isNote = id !== rootId && hasIndex(items);
      folders.set(id, { isNote, items });
      onProgress(folders.size);
      if (isNote) return;
      for (const item of items) {
        if (item.mimeType === FOLDER_MIME && !seen.has(item.id)) {
          seen.add(item.id);
          queue.push(item.id);
        }
      }
    };
    const pump = () => {
      while (!failed && active < CONCURRENCY && queue.length) {
        active += 1;
        visit(queue.shift()).then(() => {
          active -= 1;
          if (failed) return;
          if (active || queue.length) pump();
          else resolve();
        }, (error) => {
          failed = true;
          controller.abort();
          reject(error);
        });
      }
    };
    pump();
  });
  return folders;
}

/** 一個分類的內容。同名的單檔筆記只留修改時間最新者，並記下名稱。 */
function category(items, folders) {
  const entries = [];
  const files = new Map(); // 檔名 -> 最新的檔案
  const duplicates = new Set();
  for (const item of items) {
    if (item.mimeType === FOLDER_MIME) {
      const type = folders.get(item.id)?.isNote ? 'folder-note' : 'category';
      entries.push({ id: item.id, name: item.name, type });
    } else if (isFile(item) && NOTE_FILE.test(item.name)) {
      const key = item.name.normalize('NFC');
      const other = files.get(key);
      if (other) duplicates.add(item.name);
      // modifiedTime 是固定格式的 UTC 時間，可直接比較字串。
      if (!other || item.modifiedTime > other.modifiedTime) files.set(key, item);
    }
  }
  for (const { id, name } of files.values()) entries.push({ id, name, type: 'file-note' });
  return { entries, duplicates: [...duplicates] };
}

export async function scanCatalog({ apiBase, token, rootId, signal, onProgress }) {
  const root = await getFile(apiBase, token, rootId, signal);
  if (root.mimeType !== FOLDER_MIME) throw new RootError('not-folder');
  if (root.trashed) throw new RootError('trashed');

  const list = (id, listSignal) => listFolder(apiBase, token, id, listSignal);
  const folders = await walk(rootId, list, signal, onProgress);

  const categories = new Map();
  for (const [id, { isNote, items }] of folders) {
    if (!isNote) categories.set(id, category(items, folders));
  }
  return { rootId, rootName: root.name, rootHasIndex: hasIndex(folders.get(rootId).items), categories };
}
