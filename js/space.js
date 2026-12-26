// 空間管理：顯示用量與每份筆記的大小，清除單份或全部本機筆記。只動這台裝置，不影響 Drive。
import { deviceState, displayName, entryChains } from './browse.js';
import { ask } from './confirm.js';
import { records, removeLocal, size } from './downloads.js';
import { keeps, loadKeeps } from './keep.js';
import { getNotes } from './store.js';
import { noteEntries } from './sync.js';

const element = (id) => document.getElementById(id);
const show = (id, message) => { element(id).textContent = message; };
const collator = new Intl.Collator('zh-Hant', { numeric: true });

let options = null; // { catalog(), stopAll() }
let turn = 0;

/** 這份筆記的狀況：還在不在目錄裡、有哪些離線保留會讓它重新下載。 */
function describe(record, catalog, entries, chains) {
  const inCatalog = entries.get(record.id)?.type === record.type;
  const chain = inCatalog ? chains.get(record.id) ?? [] : [];
  return {
    inCatalog,
    where: inCatalog ? chain.map((step) => step.name).join(' / ') : deviceState(record, catalog),
    own: inCatalog && keeps().has(record.id),
    by: chain.filter((step) => keeps().has(step.id)).map((step) => `「${step.name}」`).join('、'),
  };
}

function lookup() {
  const catalog = options.catalog();
  const entries = noteEntries(catalog);
  const chains = entryChains(catalog);
  return (record) => describe(record, catalog, entries, chains);
}

function row(record, { where }) {
  const item = document.createElement('li');
  const name = displayName(record);
  const text = document.createElement('span');
  text.className = 'space-entry';
  for (const [className, value] of [['name', name], ['path', where], ['state', size(record.size)]]) {
    const node = document.createElement('span');
    node.className = className;
    node.textContent = value;
    text.append(node);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'clear';
  button.textContent = '清除';
  button.setAttribute('aria-label', `清除本機筆記：${name}`);
  button.addEventListener('click', () => clearOne(record.id));
  item.append(text, button);
  return item;
}

async function usage(total) {
  try {
    const { usage: used } = await navigator.storage.estimate();
    if (Number.isFinite(used)) return `估計總用量：${size(used)}（瀏覽器的估計值，包含主程式、目錄與搜尋索引）`;
  } catch { /* 改用加總 */ }
  return `估計總用量：${size(total)}（瀏覽器無法提供估計，這是各筆記大小的加總）`;
}

async function persistence() {
  try {
    return await navigator.storage.persisted()
      ? '持久儲存：已獲准。'
      : '持久儲存：未獲准。空間不足時瀏覽器可能清除本機資料，其他功能照常使用。';
  } catch {
    return '持久儲存：無法確認（瀏覽器不支援）。';
  }
}

/** 設定頁開著時重畫。 */
export async function renderSpace() {
  if (element('setup').hidden || element('account').hidden) return;
  turn += 1;
  const current = turn;
  const about = lookup();
  const list = [...records.values()]
    .sort((a, b) => b.size - a.size || collator.compare(displayName(a), displayName(b)));
  element('space-entries').replaceChildren(...list.map((record) => row(record, about(record))));
  element('space-empty').hidden = list.length > 0;
  element('space-clear-all').hidden = list.length === 0;
  const [used, persisted] = await Promise.all([usage(list.reduce((sum, { size: bytes }) => sum + bytes, 0)), persistence()]);
  if (current !== turn) return;
  show('space-usage', used);
  show('space-persist', persisted);
}

async function clearOne(id) {
  show('space-message', '');
  await loadKeeps().catch(() => {});
  const record = records.get(id);
  if (!record) return;
  const name = displayName(record);
  const { inCatalog, where, own, by } = lookup()(record);
  let text = `將清除這台裝置上的「${name}」（${size(record.size)}）。這不會影響 Google Drive。`;
  if (!inCatalog) text += `這份筆記「${where}」，清除後無法復原。`;
  if (own) text += '這份筆記設為離線保留，下次同步會重新下載。';
  if (by) {
    text += `它位於設為離線保留的分類${by}，下次同步會重新下載；這裡不會取消分類的保留，要停止下載請到該分類取消。`;
  }
  const { ok, checked } = await ask({
    title: '清除本機筆記？', text, action: '清除', option: own ? '一併取消這份筆記的離線保留' : '',
  });
  if (!ok) return;
  try {
    await removeLocal(id, { unkeep: !inCatalog || checked });
    show('space-message', `已清除「${name}」的本機副本。`);
  } catch {
    show('space-message', `無法清除「${name}」，請關閉 App 重新開啟後再試。`);
  }
}

/** 清除全部前要知道的事，一併用於「登出並清除」。 */
export function lossSummary() {
  const about = lookup();
  const all = [...records.values()].map(about);
  const count = (where) => all.filter((note) => !note.inCatalog && note.where === where).length;
  const removed = count('雲端已移除');
  const outside = count('不在目前資料夾中');
  const lost = [removed && `${removed} 份「雲端已移除」`, outside && `${outside} 份「不在目前資料夾中」`].filter(Boolean);
  return {
    total: all.length,
    warning: lost.length ? `其中 ${lost.join('、')}，清除後無法復原。` : '',
    own: all.filter((note) => note.own).length,
    inherited: all.filter((note) => note.by).length,
  };
}

async function clearAll() {
  show('space-message', '');
  await loadKeeps().catch(() => {});
  const { total, warning, own, inherited } = lossSummary();
  let text = `將清除這台裝置上的全部 ${total} 份本機筆記，並停止進行中的下載與同步。這不會影響 Google Drive；目錄與設定保留。${warning}`;
  if (own) text += `有 ${own} 份筆記本身設為離線保留，下次同步會重新下載。`;
  if (inherited) {
    text += `有 ${inherited} 份因分類設為離線保留，下次同步會重新下載；這裡不會取消分類的保留，要停止下載請到該分類取消。`;
  }
  const { ok, checked } = await ask({
    title: '清除全部本機筆記？', text, action: '全部清除', option: own ? '一併取消這些筆記本身的離線保留' : '',
  });
  if (!ok) return;
  show('space-message', '正在停止下載與同步…');
  try {
    await options.stopAll();
    const about = lookup();
    const notes = await getNotes();
    for (const record of notes) await removeLocal(record.id, { unkeep: checked || !about(record).inCatalog });
    show('space-message', `已清除 ${notes.length} 份本機筆記。`);
  } catch {
    show('space-message', '清除沒有完成，請關閉 App 重新開啟後再試。');
  }
}

export function setupSpace(handlers) {
  options = handlers;
  element('space-clear-all').addEventListener('click', clearAll);
}
