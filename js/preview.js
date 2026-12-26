// 筆記卡片的預覽：開頭的純文字與底色。
// 筆記與主程式同源，所以只用 DOMParser 解析（不執行程式、不載入資源），取出的文字一律以 textContent 顯示。
import { noteUrl } from './library.js';
import { deleteSetting, getSetting, updateSetting } from './store.js';

const PREFIX = 'preview:';
const PARSE_LIMIT = 1024 * 1024; // 只解析檔案開頭這麼多位元組
const LINES = 6;
const LINE_LENGTH = 80;
const NODE_LIMIT = 5000;
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'MATH']);
const BLOCKS = 'address, article, aside, blockquote, body, caption, dd, details, div, dl, dt, figcaption, figure, footer, '
  + 'h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, pre, section, summary, table, td, th, tr, ul';
const RGB = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/;

// id -> { version, title?, lines?, color? }。version 是筆記的快取名稱，更新後就不再相符。
const known = new Map();
const queue = new Map(); // 預覽元素 -> 紀錄
let working = false;
let suspended = false; // 本機資料清除中，不再讀寫

const channels = (color) => {
  const parts = RGB.exec(color ?? '')?.slice(1).map(Number);
  return parts?.every((value) => value <= 255) ? parts : null;
};

const luminance = (rgb) => rgb
  .map((value) => value / 255)
  .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

/** 底色上讀得清楚的文字色：偏好柔和的深淺色，不夠清楚時用純黑或純白。 */
function textColor(background) {
  const dark = luminance(background) < 0.18;
  const soft = dark ? [220, 233, 248] : [51, 51, 51];
  const pure = dark ? [255, 255, 255] : [0, 0, 0];
  return `rgb(${(contrast(soft, background) >= 4.5 ? soft : pure).join(', ')})`;
}

/** 取出開頭的文字：第一個標題另外當作預覽標題。 */
function excerpt(source) {
  const { body } = new DOMParser().parseFromString(source, 'text/html');
  const blocks = [];
  let current = null;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.nodeType === Node.ELEMENT_NODE
      && (SKIP.has(node.nodeName.toUpperCase()) || node.hidden)
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT),
  });
  let broken = false;
  for (let count = 0; count < NODE_LIMIT && walker.nextNode(); count += 1) {
    const node = walker.currentNode;
    if (node.nodeType === Node.ELEMENT_NODE) {
      broken ||= node.nodeName === 'BR';
      continue;
    }
    if (!node.data.trim()) {
      if (current) current.text += ' ';
      continue;
    }
    const block = node.parentElement.closest(BLOCKS) ?? body;
    if (!current || broken || current.block !== block) {
      if (blocks.length > LINES) break;
      current = { block, text: '' };
      blocks.push(current);
      broken = false;
    }
    if (current.text.length <= LINE_LENGTH) current.text += node.data.slice(0, LINE_LENGTH * 2);
  }
  const lines = blocks.map(({ block, text }) => ({
    heading: /^H[1-3]$/.test(block.nodeName),
    text: text.replace(/\s+/g, ' ').trim().slice(0, LINE_LENGTH),
  }));
  const title = lines[0]?.heading ? lines.shift().text : '';
  return { title, lines: lines.slice(0, LINES).map(({ text }) => text) };
}

function paint(node, record) {
  const data = known.get(record.id);
  if (data?.version !== record.cacheName) return false;
  const background = channels(data.color);
  node.style.backgroundColor = background ? `rgb(${background.join(', ')})` : '';
  node.style.color = background ? textColor(background) : '';
  if (!data.lines) return false;
  node.replaceChildren(...[[data.title, 'thumb-title'], ...data.lines.map((line) => [line, ''])]
    .filter(([text]) => text)
    .map(([text, className]) => {
      const line = document.createElement('span');
      line.className = className;
      line.textContent = text;
      return line;
    }));
  return true;
}

/** 併入同一版本的資料並寫到裝置；版本不同就整筆取代。 */
async function remember(id, version, part) {
  const merge = (old) => ({ ...(old?.version === version ? old : { version }), ...part });
  known.set(id, merge(known.get(id)));
  const saved = await updateSetting(PREFIX + id, merge).catch(() => null); // 存不了下次重做
  if (saved && known.has(id)) known.set(id, saved);
}

async function generate(record) {
  const version = record.cacheName;
  const saved = await getSetting(PREFIX + record.id).catch(() => null);
  if (suspended) return;
  if (saved?.version === version) {
    known.set(record.id, saved);
    if (saved.lines) return;
  }
  const response = await caches.match(noteUrl(record.id, 'index.html'), { cacheName: version });
  if (!response) return;
  const data = await (await response.blob()).slice(0, PARSE_LIMIT).text();
  if (!suspended && stillStored(record.id, version)) await remember(record.id, version, excerpt(data));
}

let stillStored = () => true;

/** check(id, version) 回傳這一版是否仍在裝置上；做到一半被刪除或更新的不寫入。 */
export function setupPreviews(check) {
  stillStored = check;
}

/** 一次做一份，中間讓出畫面。 */
async function work() {
  if (working) return;
  working = true;
  for (const [node, record] of queue) {
    queue.delete(node);
    if (!node.isConnected || suspended) continue;
    if (!paint(node, record)) {
      await generate(record).catch(() => {}); // 做不出來就維持空白
      paint(node, record);
    }
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }
  working = false;
}

// 捲到附近才產生。
const observer = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    queue.set(target, target.record);
  }
  work();
}, { rootMargin: '200px' });

/** 重畫清單前呼叫：舊的元素不必再做。 */
export function resetPreviews() {
  observer.disconnect();
  queue.clear();
}

/** 已下載筆記的預覽。record 需要 id 與 cacheName。 */
export function previewElement(record) {
  const node = document.createElement('span');
  node.className = 'thumb';
  node.setAttribute('aria-hidden', 'true');
  node.dataset.preview = record.id;
  node.record = record;
  if (!paint(node, record)) observer.observe(node);
  return node;
}

/** 閱讀器取得的筆記底色。不是不透明的 rgb 顏色就不記。 */
export async function rememberColor(id, version, color) {
  if (suspended || !channels(color) || (known.get(id)?.version === version && known.get(id).color === color)) return;
  if (!stillStored(id, version)) return;
  await remember(id, version, { color });
  for (const node of document.querySelectorAll('[data-preview]')) {
    if (node.dataset.preview === id) paint(node, node.record);
  }
}

/** 清除本機副本時一併刪除。 */
export async function forgetPreview(id) {
  known.delete(id);
  await deleteSetting(PREFIX + id);
}

/** 全部清除前停止讀寫，清完再呼叫 resumePreviews()。 */
export function suspendPreviews() {
  suspended = true;
  resetPreviews();
  known.clear();
}

export function resumePreviews() {
  suspended = false;
}
