// 閱讀器：在主程式的框架內顯示筆記，並記住每份筆記的閱讀位置。
import { canvasColor, padSides, paint } from './appearance.js';
import { favorites } from './favorite.js';
import { versionRoot, cleanUp } from './library.js';
import { watchLinks } from './links.js';
import { getSetting, setSetting } from './store.js';
import { collectText, foldText, matches } from './text.js';
import {
  findScroller, followScroll, insets, isCollapsed, isMainScroller, layoutBar, resetBar, revealTarget, scrollOf, showBar,
  toggleBar,
} from './toolbar.js';

const SAVE_DELAY_MS = 300;
const CHECK_MS = 250;
const BUSY_LIMIT_MS = 30_000; // 換頁遲遲沒有新文件時，不再逐畫面檢查
const SCAN_MS = 1000; // 找捲動容器要走訪整份文件，不必太頻繁
const SETTLED_MS = 1000; // 已載入完成且停在目標這麼久，恢復就結束
const RESTORE_LIMIT_MS = 30_000;
const USER_INPUT = ['touchstart', 'pointerdown', 'wheel', 'keydown'];
const TAP_MOVE = 10;
const TAP_MS = 500;
const TAP_ZONE = 80; // 工具列（或瀏海）下方這段高度內的輕點會切換工具列
const MATCH_TRIES = 50; // 搜尋符合處沒有顯示出來時，最多再試幾個
// 這些元素的輕點屬於筆記自己。
const INTERACTIVE = 'a, area, button, input, textarea, select, option, label, summary, video, audio, iframe, '
  + '[onclick], [role="button"], [role="link"], [tabindex], [contenteditable]';

const element = (id) => document.getElementById(id);
const reader = element('reader');
const home = element('home');
const content = element('reader-content');
const heading = element('reader-title');
const notice = element('reader-notice');

let view = null; // 開啟中的筆記
let generation = 0; // 只開啟最後要求的那一份
let listY = 0;
let listStarts = []; // [區塊, 起點在頁面上的位置]；上方的「繼續閱讀」等高度會改變
let actions = { onSync: () => {}, onReload: () => {}, onMore: () => {}, onFavorite: () => {}, onColor: () => {} };

export function setupReader(handlers) {
  actions = handlers;
}

/** 開啟中的筆記與它固定的版本。 */
export const readingNote = () => view && { id: view.id, title: view.title, cacheName: view.cacheName };

const focusNote = () => view?.frame.focus({ preventScroll: true });

/** 星號跟著目前的收藏。 */
export function showFavorite() {
  if (view) element('reader-favorite').setAttribute('aria-pressed', String(favorites().has(view.id)));
}

/** 閱讀器裡的更新訊息；action 是「重新授權」要做的事，full 代表裝置空間不足。 */
export function showUpdate(message, action = null, full = false) {
  if (!view) return;
  view.reauthorize = action;
  element('reader-update-text').textContent = view.outdated ? `內容已更新。${message}` : message;
  element('reader-reload').hidden = !view.outdated;
  element('reader-reauth').hidden = !action;
  element('reader-manage').hidden = !full;
  element('reader-update').hidden = false;
  showBar();
  layoutBar(view.page?.scroller);
}

/** 目前有效版本和開啟中的不同：提示重新載入，不打斷閱讀。 */
export function versionChanged(cacheName) {
  if (!view || !cacheName || view.outdated || cacheName === view.cacheName) return;
  view.outdated = true;
  showUpdate('');
}

/** 開著的筆記在別的分頁被刪除：讀完這一版沒問題，但不再記錄位置。 */
export function noteDeleted() {
  if (!view || view.deleted) return;
  view.deleted = true;
  showUpdate('這份筆記的本機副本已刪除，離開後無法再開啟。');
}

export const positionKey = (id) => `position:${id}`;

const scroller = () => document.scrollingElement;
const listShown = () => home.getClientRects().length > 0;
const startOf = (id) => element(id).getBoundingClientRect().top + scroller().scrollTop;
// 上方區塊高度會改變的起點，由下往上。
const ANCHORS = ['list-start', 'favorites'];

/** 離開清單前記下捲動位置。清單不在畫面上時（閱讀中或下載畫面）量不到，保留先前記的。 */
export function rememberList() {
  if (!listShown() || element('library').hidden) return;
  listY = scroller().scrollTop;
  listStarts = ANCHORS.filter((id) => !element(id).hidden).map((id) => [id, startOf(id)]);
}

export function restoreList() {
  // 閱讀中右下角沒有按鈕與訊息，底部留白還是 0；先補上，否則接近底部時捲不回原位。
  document.documentElement.style.setProperty('--dock', `${element('dock').offsetHeight}px`);
  // 以捲過的最下面一個起點為準，眼前的內容留在原處。
  const [id, start] = listStarts.find(([id, start]) => listY > start && !element(id).hidden) ?? [];
  scroller().scrollTop = id ? listY + startOf(id) - start : listY;
}

/** 回到清單時把焦點放在剛才開啟的那一份。 */
export function focusEntry(id) {
  // 從內容結果開啟的回到那一列。
  const hit = element('content-entries').querySelector(`.hit[data-last][data-id="${CSS.escape(id)}"]`);
  if (hit?.getClientRects().length) {
    hit.focus({ preventScroll: true });
    return;
  }
  // 「繼續閱讀」也可能列著同一份，優先回到搜尋結果或分類裡的那一張。
  const lists = ['result-entries', 'entries', 'kept-entries', 'device-entries', 'favorites-entries', 'recent-entries'];
  if (element('favorites-entries').dataset.last === id) lists.unshift('favorites-entries');
  const entry = lists
    .flatMap((list) => [...element(list).querySelectorAll('.entry.note')])
    .find((node) => node.dataset.id === id && node.getClientRects().length);
  (entry ?? element('nav').querySelector('[aria-current]')).focus({ preventScroll: true });
}

/** 放棄尚未完成的開啟。 */
export function cancelOpen() {
  generation += 1;
}

/** 本機資料即將清除：關閉閱讀器，且不再寫入閱讀位置。 */
export function closeReader() {
  if (view) view.deleted = true;
  close(false);
  element('reader-warnings').querySelector('ul').replaceChildren();
  heading.textContent = '';
}

/** 上次的位置；頁面已不存在或讀不到紀錄時回傳 null。 */
async function savedPosition(id, root) {
  try {
    const saved = await getSetting(positionKey(id));
    if (!saved) return null;
    const url = new URL(root + saved.path).href;
    if (!url.startsWith(root) || (await fetch(url)).status === 404) return null;
    return { ...saved, url };
  } catch {
    return null;
  }
}

/** at 是搜尋結果指定的 { path, terms }，優先於上次閱讀的位置。 */
export async function openNote({ id, title, cacheName, release, warnings = [], at }) {
  generation += 1;
  const turn = generation;
  const url = versionRoot(id, cacheName);
  let saved = null;
  let goal = null;
  if (at) {
    const path = at.path === 'index.html' ? '' : at.path.split('/').map(encodeURIComponent).join('/');
    goal = { url: new URL(url + path).href, find: at.terms };
  } else {
    saved = await savedPosition(id, url);
    // 停在頁首且沒有錨點時，本來就在正確位置。
    if (saved && (saved.x || saved.y || saved.target || saved.url.includes('#'))) goal = saved;
  }
  if (turn !== generation) {
    release();
    return false;
  }
  closeView();
  element('reader-update').hidden = true;

  const notes = element('reader-warnings');
  notes.hidden = !warnings.length;
  notes.open = false;
  notes.querySelector('summary').textContent = `下載時有 ${warnings.length} 項警告`;
  notes.querySelector('ul').replaceChildren(...warnings.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  notice.hidden = true;

  const frame = document.createElement('iframe');
  frame.title = title;
  frame.src = goal?.url ?? saved?.url ?? url;
  heading.textContent = title;
  content.replaceChildren(frame);
  document.body.classList.add('reading');
  reader.hidden = false;
  resetBar();
  view = {
    id, title, root: url, frame, cacheName, release,
    outdated: false,
    reauthorize: null,
    leaving: false, // 框架正在換頁
    page: null, // 框架目前的文件
    lastUrl: url,
    escaping: false,
    restore: goal && { ...goal, started: performance.now(), since: null },
    checked: 0,
    timer: null,
    request: 0,
    interval: setInterval(check, CHECK_MS),
    woke: 0,
  };
  showFavorite();
  frame.addEventListener('load', wake);
  wake();
  focusNote();
  return true;
}

function closeView() {
  if (!view) return;
  save();
  cancelAnimationFrame(view.request);
  clearInterval(view.interval);
  const { release } = view;
  view = null;
  content.replaceChildren();
  release();
  cleanUp().catch(() => {}); // 閱讀期間換下的版本現在可以刪了
}

function close(focus = true) {
  cancelOpen();
  const id = view?.id;
  closeView();
  reader.hidden = true;
  document.body.classList.remove('reading');
  paint(null);
  restoreList();
  if (focus && id) focusEntry(id);
}

/** 回到清單。 */
export const leaveReader = () => close();

function showNotice(url) {
  element('reader-notice-text').textContent = `這個連結指向筆記以外的位置，沒有開啟：${url}`;
  notice.hidden = false;
  showBar();
  layoutBar(view?.page?.scroller);
}

/** 框架跑到筆記以外（例如程式改了網址）：回到原本的頁面。 */
function escape(url) {
  if (view.escaping) return;
  view.escaping = true;
  view.frame.contentWindow.location.replace(view.lastUrl);
  showNotice(url);
}

/**
 * 省電：平時只靠事件與低頻率檢查；換頁、載入與恢復位置期間才逐畫面檢查，
 * 框架的新文件一出現就接手，不必等圖片載入完。
 */
function wake() {
  if (!view) return;
  view.woke = performance.now();
  view.request ||= requestAnimationFrame(tick);
}

function tick() {
  if (!view) return;
  view.request = 0;
  check();
  if (!view) return;
  const busy = view.restore || ((!view.page || view.leaving || view.page.doc.readyState === 'loading')
    && performance.now() - view.woke < BUSY_LIMIT_MS);
  if (busy) view.request = requestAnimationFrame(tick);
}

function check() {
  if (!view) return;
  let doc = null;
  let url = '';
  try {
    doc = view.frame.contentDocument;
    url = view.frame.contentWindow.location.href;
  } catch { /* 跨來源 */ }
  if (!doc) {
    escape('外部網站');
    return;
  }
  if (url === 'about:blank') return;
  if (doc !== view.page?.doc) {
    if (!url.startsWith(view.root) && !url.startsWith('blob:')) {
      escape(url);
      return;
    }
    attach(doc, url);
  }

  const { page } = view;
  if (url !== page.url) { // 頁內錨點或 history API
    page.url = url;
    if (url.startsWith(view.root)) view.lastUrl = url;
    scheduleSave();
  }
  if (doc.readyState !== 'loading') {
    const title = doc.title || view.title;
    if (heading.textContent !== title) heading.textContent = title;
  }
  if (view.restore) restore();
  appear(doc);
  const now = performance.now();
  if (now - view.checked < CHECK_MS - 50) return; // 計時器稍早一點也算數
  view.checked = now;
  if (doc.readyState !== 'loading') {
    const lost = !page.scroller?.isConnected;
    if (lost || (page.scroller === doc.scrollingElement && now - page.scanned >= SCAN_MS)) {
      page.scanned = now;
      page.scroller = findScroller(doc);
    }
    layoutBar(page.scroller);
  }
}

/** 底色與左右內距跟著目前的文件。 */
function appear(doc) {
  const color = canvasColor(doc);
  if (color) {
    paint(color);
    // 卡片預覽取的是首頁，底色也只記首頁的。
    const url = view.page.url.split(/[?#]/)[0];
    if (url === view.root || url === `${view.root}index.html`) actions.onColor(view.id, view.cacheName, color);
  }
  if (doc.readyState !== 'loading') padSides(doc, insets());
}

/**
 * 輕點筆記上方切換工具列。只旁聽、不取消任何事件，連結、欄位、選字與捲動照常；
 * 用 pointer 事件，筆記自己處理觸控而沒有 click 時仍然有效。
 */
function watchTaps(win, page) {
  let start = null;
  const selected = () => win.getSelection()?.isCollapsed === false;
  const passive = { capture: true, passive: true };
  win.addEventListener('pointerdown', (event) => {
    start = event.isPrimary && event.button === 0 && !selected()
      ? { x: event.clientX, y: event.clientY, at: performance.now() }
      : null;
  }, passive);
  win.addEventListener('pointercancel', () => { start = null; }, passive);
  win.addEventListener('pointerup', (event) => {
    const down = start;
    start = null;
    if (!down || performance.now() - down.at > TAP_MS
      || Math.hypot(event.clientX - down.x, event.clientY - down.y) > TAP_MOVE) return;
    const target = event.composedPath()[0];
    const node = target?.nodeType === 1 ? target : target?.parentElement;
    if (!node || node.closest(INTERACTIVE) || win.getComputedStyle(node).cursor === 'pointer') return;
    const y = view.frame.getBoundingClientRect().top + event.clientY - reader.getBoundingClientRect().top;
    if (y > Math.max(element('reader-bar').offsetHeight, insets().top) + TAP_ZONE) return;
    // 等 click 送達後才動版面，框架移動才不會讓它落在別的地方。
    setTimeout(() => { if (view?.page === page && !selected()) toggleBar(); }, 50);
  }, passive);
}

/** 筆記裡按 Esc 且筆記沒有自己處理：叫出工具列並停在「返回」，再按一次才離開。 */
function watchEscape(win, page) {
  win.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    const busy = event.target.closest?.('input, textarea, select, [contenteditable]')
      || page.doc.querySelector('dialog[open]');
    setTimeout(() => {
      if (view?.page !== page || busy || event.defaultPrevented) return;
      showBar();
      const button = element('reader-back');
      button.focus();
      // 由框架移過來的焦點，瀏覽器不一定畫出焦點框。
      button.classList.add('focused');
      button.addEventListener('blur', () => button.classList.remove('focused'), { once: true });
    });
  });
}

function attach(doc, url) {
  const win = view.frame.contentWindow;
  const page = { doc, win, url, scroller: null, scanned: 0 };
  // 換頁時收起提示；把框架拉回原頁時要留著。
  if (view.page && !view.escaping) notice.hidden = true;
  view.page = page;
  view.leaving = false;
  view.checked = 0;
  view.escaping = false;
  if (url.startsWith(view.root)) view.lastUrl = url;
  resetBar();
  // 恢復位置只用在開啟時的那一頁。
  if (view.restore && url.split('#')[0] !== view.restore.url.split('#')[0]) view.restore = null;

  watchLinks(win, view.root, (target) => showNotice(target.pathname));
  watchTaps(win, page);
  watchEscape(win, page);
  win.addEventListener('scroll', (event) => {
    if (view?.page !== page) return;
    const target = event.target === doc ? doc.scrollingElement : event.target;
    if (!target || !isMainScroller(target)) return;
    page.scroller = target;
    followScroll(target, { programmatic: Boolean(view.restore) });
    if (!view.restore) scheduleSave();
  }, { capture: true, passive: true });
  // 使用者一動手就停止恢復。
  for (const type of USER_INPUT) {
    win.addEventListener(type, () => { if (view?.page === page) view.restore = null; }, { capture: true, passive: true });
  }
  win.addEventListener('hashchange', () => {
    win.requestAnimationFrame(() => { if (view?.page === page) revealTarget(page.scroller); });
  });
  win.addEventListener('pagehide', () => {
    if (view?.page !== page) return;
    save();
    view.leaving = true;
    wake();
  });
  for (const type of ['pageshow', 'popstate', 'hashchange']) {
    win.addEventListener(type, () => {
      if (view?.page !== page) return;
      view.leaving = false;
      wake();
    });
  }
  doc.addEventListener('DOMContentLoaded', wake);
  scheduleSave();
}

/** 以子元素順序記下捲動容器；null 代表整頁。 */
function pathTo(target) {
  if (!target || target === target.ownerDocument.scrollingElement) return null;
  const steps = [];
  for (let node = target; node.parentElement; node = node.parentElement) {
    steps.unshift([...node.parentElement.children].indexOf(node));
  }
  return steps;
}

const follow = (doc, steps) => (steps
  ? steps.reduce((node, index) => node?.children[index], doc.documentElement)
  : doc.scrollingElement);

/** 版面可能稍後才變高，持續嘗試直到停在目標。 */
function restore() {
  const { page, restore: goal } = view;
  const now = performance.now();
  if (now - goal.started > RESTORE_LIMIT_MS) {
    view.restore = null;
    return;
  }
  if (goal.find) {
    seek(page, goal, now);
    return;
  }
  const target = follow(page.doc, goal.target);
  if (!target) return;
  if (Math.abs(target.scrollTop - goal.y) > 1 || Math.abs(target.scrollLeft - goal.x) > 1) {
    target.scrollTo({ left: goal.x, top: goal.y, behavior: 'instant' });
  }
  page.scroller = target;
  followScroll(target, { programmatic: true });
  const reached = Math.abs(target.scrollTop - goal.y) <= 1 && page.doc.readyState === 'complete';
  goal.since = reached ? goal.since ?? now : null;
  if (goal.since !== null && now - goal.since > SETTLED_MS) view.restore = null;
}

/** 筆記裡第一個看得到的符合處。只讀取文字節點，不改動筆記的內容。 */
function findMatch(doc, terms) {
  const { text, segments } = collectText(doc.body);
  const index = foldText(text);
  /** text 裡的位置 -> [文字節點, 節點內位置]。 */
  const point = (position) => {
    let low = 0;
    let high = segments.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (segments[middle].start <= position) low = middle;
      else high = middle - 1;
    }
    const { node, start } = segments[low];
    return [node, Math.min(Math.max(position - start, 0), node.length)];
  };
  let tries = 0;
  for (const found of matches(index.folded, terms)) {
    const [start, end] = index.range(...found);
    const range = doc.createRange();
    range.setStart(...point(start));
    range.setEnd(...point(end));
    if (range.getClientRects().length) return range;
    tries += 1;
    if (tries >= MATCH_TRIES) break;
  }
  return null;
}

/**
 * 把 range 捲到畫面上方三分之一處，連同它外層的捲動容器。
 * 不用 scrollIntoView，它會連外面的主程式一起捲。回傳主要的捲動容器與是否有移動。
 */
function scrollToRange(doc, range) {
  const win = doc.defaultView;
  const root = doc.scrollingElement;
  const top = Math.max(win.innerHeight / 3, element('reader-bar').offsetHeight + insets().top + 16);
  let main = root;
  let moved = false;
  const boxes = [];
  for (let node = range.startContainer.parentElement; node && node !== root; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    const scrolls = (overflow, size, client) => /auto|scroll/.test(overflow) && size > client + 1;
    if (node !== doc.body && (scrolls(style.overflowY, node.scrollHeight, node.clientHeight)
      || scrolls(style.overflowX, node.scrollWidth, node.clientWidth))) boxes.push(node);
  }
  for (const box of [...boxes, root]) {
    const rect = range.getClientRects()[0];
    if (!rect) break;
    const whole = box === root;
    const frame = whole ? { top: 0, left: 0, width: win.innerWidth, height: win.innerHeight } : box.getBoundingClientRect();
    const before = [box.scrollLeft, box.scrollTop];
    const wanted = whole ? top : frame.top + Math.min(frame.height / 3, top);
    const outside = rect.left < frame.left || rect.right > frame.left + frame.width;
    box.scrollBy({
      left: outside ? rect.left - frame.left - 16 : 0, top: rect.top - wanted, behavior: 'instant',
    });
    moved ||= Math.abs(box.scrollLeft - before[0]) > 1 || Math.abs(box.scrollTop - before[1]) > 1;
    if (!whole && isMainScroller(box)) main = box;
  }
  return { main, moved };
}

/** 版面可能稍後才定下來，持續對準直到不再移動。一直找不到就停在頁首。 */
function seek(page, goal, now) {
  if (page.doc.readyState === 'loading' || !page.doc.body) return;
  if (!goal.range?.startContainer.isConnected || !goal.range.getClientRects().length) {
    // 找不到時隔一段時間再找，不必每個畫面走訪整份文件。
    if (now - (goal.searched ?? -Infinity) >= CHECK_MS) {
      goal.searched = now;
      goal.range = findMatch(page.doc, goal.find);
    }
  }
  let settled = page.doc.readyState === 'complete';
  if (goal.range?.startContainer.isConnected) {
    const { main, moved } = scrollToRange(page.doc, goal.range);
    page.scroller = main;
    followScroll(main, { programmatic: true });
    settled &&= !moved;
  }
  goal.since = settled ? goal.since ?? now : null;
  if (goal.since !== null && now - goal.since > SETTLED_MS) {
    view.restore = null;
    scheduleSave();
  }
}

function scheduleSave() {
  clearTimeout(view.timer);
  view.timer = setTimeout(save, SAVE_DELAY_MS);
}

/** 保存目前的頁面與位置。恢復中不寫入，避免蓋掉還沒到達的目標。 */
async function save() {
  if (!view?.page || view.restore || view.deleted) return;
  clearTimeout(view.timer);
  const { id, root, page } = view;
  const { doc, win } = page;
  const url = win.location?.href ?? page.url;
  const current = url.startsWith(root) ? url : page.url;
  // 找不到頁面的說明頁不記。
  if (!current.startsWith(root) || doc.querySelector('meta[name="mywebdbms-error"]')) return;
  const scroller = page.scroller?.isConnected ? page.scroller : doc.scrollingElement;
  const at = scroller ? scrollOf(scroller) : { x: 0, y: 0 };
  await setSetting(positionKey(id), { path: current.slice(root.length), x: at.x, y: at.y, target: pathTo(scroller) })
    .catch(() => {}); // 存不了不影響閱讀
}

// 有些瀏覽器直接擋下框架的外連，頁面原地不動，只有這個事件可知。
document.addEventListener('securitypolicyviolation', (event) => {
  if (view && event.effectiveDirective === 'frame-src') showNotice(event.blockedURI || '外部網站');
});
element('reader-back').addEventListener('click', () => close());
// 用滑鼠或手指按完工具列的按鈕後把焦點還給筆記；焦點留在工具列會讓它一直不收起。鍵盤操作（detail 為 0）不受影響。
element('reader-bar').addEventListener('click', (event) => {
  if (event.detail && event.target.closest('button')) focusNote();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || !view || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  close();
});
// 旋轉或調整大小後重新擺放；旋轉時一併叫出工具列，筆記攔走觸控時也有辦法返回。
function rearrange() {
  if (!view?.page) return;
  appear(view.page.doc);
  layoutBar(view.page.scroller);
}
window.addEventListener('resize', rearrange);
matchMedia('(orientation: portrait)').addEventListener('change', showBar);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', rearrange);
element('reader-favorite').addEventListener('click', () => { if (view) actions.onFavorite(readingNote()); });
element('reader-sync').addEventListener('click', () => { if (view) actions.onSync(readingNote()); });
element('reader-more').addEventListener('click', () => { if (view) actions.onMore(readingNote()); });
element('reader-reauth').addEventListener('click', () => view?.reauthorize?.());
element('reader-reload').addEventListener('click', async () => {
  const current = view;
  await save(); // 新版開在同一頁、同一位置
  if (view === current && view) actions.onReload(readingNote());
});
element('reader-update-close').addEventListener('click', () => {
  element('reader-update').hidden = true;
  layoutBar(view?.page?.scroller);
});
element('reader-notice-close').addEventListener('click', () => {
  notice.hidden = true;
  layoutBar(view?.page?.scroller);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') save();
  else if (view && isCollapsed()) showBar(); // 切出去再回來一定看得到「返回」
});
window.addEventListener('pagehide', save);
