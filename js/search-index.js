// 全文搜尋索引：已下載筆記各頁的標題與純文字，存在 settings 儲存區的 text:<筆記 ID>。
// 放在現有的儲存區，資料庫版本不必升級（舊版分頁不會擋住更新），清除本機資料時也一併清掉。
// 以筆記的快取名稱當版本：筆記更新後舊索引就不再使用。
import { noteUrl } from './library.js';
import { deleteNoteText, getNoteText, pruneNoteTexts, setNoteText } from './store.js';
import { collectText, fold, foldText, parseDocument } from './text.js';

const FORMAT = 1; // 取文字的方式改變時加一
const FILE_LIMIT = 4 * 1024 * 1024; // 每個檔案只解析開頭這麼多位元組
const TEXT_LIMIT = 500_000; // 每份筆記最多索引的字數
const PAGE_LIMIT = 300;
const TITLE_LENGTH = 200;
const START_DELAY_MS = 200;

// id -> { version, truncated, pages: [{ path, title, text, titleFolded, index }] }
const known = new Map();
const failed = new Map(); // id -> 讀不到內容的版本
let records = new Map();
let onIndexed = () => {};
let working = false;
let suspended = false; // 本機資料清除中，不再讀寫
let generation = 0;
let revision = 0;
let pruned = false;

const pause = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const current = (record) => known.get(record.id)?.version === record.cacheName;
const handled = (record) => current(record) || failed.get(record.id) === record.cacheName;

/** 內容每次變動就不同。 */
export const indexRevision = () => revision;
/** 這一版筆記的索引；還沒準備好時是 undefined。 */
export const indexed = (record) => (current(record) ? known.get(record.id) : undefined);
export const unreadable = (record) => failed.get(record.id) === record.cacheName;

function remember(id, entry) {
  known.set(id, {
    ...entry,
    pages: entry.pages.map((page) => ({ ...page, titleFolded: fold(page.title), index: foldText(page.text) })),
  });
  revision += 1;
  onIndexed();
}

const htmlPages = (record) => Object.keys(record.files)
  .filter((path) => /\.html?$/i.test(path))
  .sort((a, b) => (b === 'index.html') - (a === 'index.html') || a.localeCompare(b, 'zh-Hant', { numeric: true }));

/** 讀出這一版的文字。做到一半筆記換版、刪除或清除時回傳 null。 */
async function extract(record, stale) {
  const paths = htmlPages(record);
  const pages = [];
  let left = TEXT_LIMIT;
  let truncated = paths.length > PAGE_LIMIT;
  for (const path of paths.slice(0, PAGE_LIMIT)) {
    if (left <= 0) {
      truncated = true;
      break;
    }
    const response = await caches.match(noteUrl(record.id, path), { cacheName: record.cacheName });
    if (!response) return null;
    const blob = await response.blob();
    const source = await blob.slice(0, FILE_LIMIT).text();
    if (stale()) return null;
    const doc = parseDocument(source);
    const { text, truncated: cut } = collectText(doc.body, left);
    const title = (doc.title || doc.body.querySelector('h1, h2, h3')?.textContent || '')
      .replace(/\s+/g, ' ').trim().slice(0, TITLE_LENGTH);
    truncated ||= cut || blob.size > FILE_LIMIT;
    left -= text.length;
    pages.push({ path, title, text });
    await pause(); // 一次一頁，讓出畫面
    if (stale()) return null;
  }
  return { version: record.cacheName, format: FORMAT, truncated, pages };
}

async function load(record) {
  const started = generation;
  const stale = () => suspended || started !== generation || records.get(record.id)?.cacheName !== record.cacheName;
  const saved = await getNoteText(record.id).catch(() => null);
  if (stale()) return;
  if (saved?.version === record.cacheName && saved.format === FORMAT) {
    remember(record.id, saved);
    return;
  }
  const entry = await extract(record, stale).catch(() => null);
  if (stale()) return;
  if (!entry) {
    failed.set(record.id, record.cacheName);
    revision += 1;
    onIndexed();
    return;
  }
  // 寫不進去（例如空間不足）時，這次開啟期間仍可從記憶體搜尋。
  await setNoteText(record.id, entry).catch(() => {});
  if (!stale()) remember(record.id, entry);
}

/** 一次處理一份，直到沒有待處理的。中途關閉時，下次從還沒存好的接續。 */
async function work() {
  if (working) return;
  working = true;
  try {
    await new Promise((resolve) => { setTimeout(resolve, START_DELAY_MS); });
    if (!pruned && !suspended) {
      pruned = true;
      await pruneNoteTexts().catch(() => {});
    }
    for (;;) {
      const next = !suspended && [...records.values()].find((record) => !handled(record));
      if (!next) break;
      await load(next);
      await pause();
    }
  } finally {
    working = false;
  }
}

/** 紀錄有變動時呼叫：丟掉已刪除筆記的文字，並在背景補建。 */
export function updateIndex() {
  for (const id of known.keys()) {
    if (!records.has(id)) {
      known.delete(id);
      revision += 1;
    }
  }
  work();
}

/** notes 是 noteId -> 同步紀錄；onChange 在索引有進展時呼叫。 */
export function setupIndex(notes, onChange) {
  records = notes;
  onIndexed = onChange;
}

/** 清除本機副本時一併刪除。 */
export async function forgetText(id) {
  failed.delete(id);
  if (known.delete(id)) revision += 1;
  await deleteNoteText(id);
}

/** 全部清除前停止讀寫，清完再呼叫 resumeIndex()。 */
export function suspendIndex() {
  suspended = true;
  generation += 1;
  known.clear();
  failed.clear();
  revision += 1;
}

export function resumeIndex() {
  suspended = false;
  updateIndex();
}
