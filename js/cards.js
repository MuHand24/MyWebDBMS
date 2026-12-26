// 清單上的卡片。Drive 名稱一律以 textContent 顯示。
import { icon } from './icons.js';
import { previewElement } from './preview.js';

function span(className, ...content) {
  const node = document.createElement('span');
  node.className = className;
  node.append(...content);
  return node;
}

function button(className, ...content) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.append(...content);
  return node;
}

// 狀態 -> [圖示, 呈現方式]。quiet 只顯示圖示，silent 只供報讀（畫面上由預覽區說明）。
const STATES = {
  未下載: ['download', 'silent'],
  已下載: ['download', 'quiet'],
  有更新: ['sync', ''],
  下載中: ['download', 'silent'],
  已暫停: ['pause', 'silent'],
  雲端已移除: ['gone', ''],
  不在目前資料夾中: ['gone', ''],
};
const PROMPTS = { 未下載: '點一下下載', 下載中: '下載中…', 已暫停: '下載已暫停，點一下繼續' };

const badge = (className, name, text, fill) => span(`badge ${className}`.trim(), icon(name, fill), span('badge-text', text));

function thumb(state, record) {
  if (record) return previewElement(record);
  const node = span('thumb prompt', icon(state === '已暫停' ? 'pause' : 'download'), span('', PROMPTS[state]));
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function moreButton(id, label, onMore) {
  const node = button('more icon-button', icon('more'));
  node.dataset.id = id;
  node.setAttribute('aria-label', `更多動作：${label}`);
  node.addEventListener('click', onMore);
  return node;
}

function card(className, ...children) {
  const item = document.createElement('li');
  item.className = `card ${className}`;
  item.append(...children);
  return item;
}

/** record 是已下載筆記的紀錄，決定有沒有預覽。moreLabel 用來分辨同一畫面上的同一份筆記。 */
export function noteCard({ id, label, state, record, kept, favorite, where, moreLabel = label, onOpen, onMore }) {
  const open = button('entry note', span('card-head', icon('doc'), span('kind sr-only', '筆記'), span('name', label)));
  open.dataset.id = id;
  open.addEventListener('click', onOpen);
  if (where !== undefined) open.append(span('path', where));
  const [name, look] = STATES[state];
  open.append(span('media', thumb(state, record), span(
    'badges',
    ...(favorite ? [badge('favorite quiet', 'star', '收藏', 'filled')] : []),
    ...(kept ? [badge('kept quiet', 'pin', '保留')] : []),
    badge(`state ${look}`, name, state),
  )));
  return card('note-card', open, moreButton(id, moreLabel, onMore));
}

/** [[文字, 是否標示], ...] -> 文字節點與 <mark>。 */
const marked = (pieces) => pieces.map(([text, mark]) => {
  if (!mark) return text;
  const node = document.createElement('mark');
  node.textContent = text;
  return node;
});

/** 一份筆記的內容結果，每個符合的頁面一列。 */
export function hitCard({ id, label, pages, more, last, onOpen }) {
  const name = document.createElement('h3');
  name.className = 'hit-note';
  name.textContent = label;
  const rows = document.createElement('ul');
  rows.append(...pages.map(({ path, title, snippet }) => {
    const open = button('entry hit', span('hit-page', ...marked(title)), span('hit-snippet', ...marked(snippet)));
    const key = `${id}/${path}`;
    open.dataset.id = id;
    open.dataset.key = key;
    if (key === last) open.dataset.last = '';
    open.addEventListener('click', () => {
      for (const other of document.querySelectorAll('.hit[data-last]')) delete other.dataset.last;
      open.dataset.last = '';
      onOpen(path, key);
    });
    const row = document.createElement('li');
    row.append(open);
    return row;
  }));
  const extra = [];
  if (more) {
    const node = document.createElement('p');
    node.className = 'hit-more';
    node.textContent = `另有 ${more} 頁也符合`;
    extra.push(node);
  }
  return card('hit-group', name, rows, ...extra);
}

export function categoryCard({ id, label, count, tone, kept, onOpen, onMore }) {
  const text = span('category-text', span('name', label), span('count', `${count} 份筆記`));
  if (kept) text.append(badge('kept', 'pin', '保留'));
  const open = button('entry category', icon('folder', `tone-${tone}`), span('kind sr-only', '分類'), text);
  open.dataset.id = id;
  open.addEventListener('click', onOpen);
  return card('folder-card', open, moreButton(id, label, onMore));
}
