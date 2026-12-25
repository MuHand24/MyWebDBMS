// 閱讀器：在主程式的框架內顯示筆記，並記住每份筆記的閱讀位置。
import { watchLinks } from './links.js';
import { getSetting, setSetting } from './store.js';
import {
  findScroller, followScroll, isMainScroller, layoutBar, resetBar, revealTarget, scrollOf, showBar,
} from './toolbar.js';

const SAVE_DELAY_MS = 300;
const CHECK_MS = 250;
const SCAN_MS = 1000; // 找捲動容器要走訪整份文件，不必太頻繁
const SETTLED_MS = 1000; // 已載入完成且停在目標這麼久，恢復就結束
const RESTORE_LIMIT_MS = 30_000;
const USER_INPUT = ['touchstart', 'pointerdown', 'wheel', 'keydown'];

const element = (id) => document.getElementById(id);
const reader = element('reader');
const home = element('home');
const content = element('reader-content');
const heading = element('reader-title');
const notice = element('reader-notice');

let view = null; // 開啟中的筆記
let generation = 0; // 只開啟最後要求的那一份
let listY = 0;

const positionKey = (id) => `position:${id}`;

/** 離開清單前記下捲動位置。 */
export function rememberList() {
  listY = window.scrollY;
}

export function restoreList() {
  window.scrollTo(0, listY);
}

/** 放棄尚未完成的開啟。 */
export function cancelOpen() {
  generation += 1;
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

export async function openNote({ id, title, url, warnings = [] }) {
  generation += 1;
  const turn = generation;
  const saved = await savedPosition(id, url);
  if (turn !== generation) return;
  closeView();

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
  frame.src = saved?.url ?? url;
  heading.textContent = title;
  content.replaceChildren(frame);
  home.hidden = true;
  reader.hidden = false;
  resetBar();
  view = {
    id, title, root: url, frame,
    page: null, // 框架目前的文件
    lastUrl: url,
    escaping: false,
    // 停在頁首且沒有錨點時，本來就在正確位置。
    restore: saved && (saved.x || saved.y || saved.target || saved.url.includes('#'))
      ? { ...saved, started: performance.now(), since: null }
      : null,
    checked: 0,
    timer: null,
  };
  view.request = requestAnimationFrame(tick);
}

function closeView() {
  if (!view) return;
  save();
  cancelAnimationFrame(view.request);
  view = null;
  content.replaceChildren();
}

function close() {
  cancelOpen();
  closeView();
  reader.hidden = true;
  home.hidden = false;
  restoreList();
}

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

/** 每個畫面更新檢查一次：框架的新文件一出現就接手，不必等圖片載入完。 */
function tick() {
  if (!view) return;
  view.request = requestAnimationFrame(tick);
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
  const now = performance.now();
  if (now - view.checked < CHECK_MS) return;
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

function attach(doc, url) {
  const win = view.frame.contentWindow;
  const page = { doc, win, url, scroller: null, scanned: 0 };
  // 換頁時收起提示；把框架拉回原頁時要留著。
  if (view.page && !view.escaping) notice.hidden = true;
  view.page = page;
  view.checked = 0;
  view.escaping = false;
  if (url.startsWith(view.root)) view.lastUrl = url;
  resetBar();
  // 恢復位置只用在開啟時的那一頁。
  if (view.restore && url.split('#')[0] !== view.restore.url.split('#')[0]) view.restore = null;

  watchLinks(win, view.root, (target) => showNotice(target.pathname));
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
  win.addEventListener('pagehide', () => { if (view?.page === page) save(); });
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

function scheduleSave() {
  clearTimeout(view.timer);
  view.timer = setTimeout(save, SAVE_DELAY_MS);
}

/** 保存目前的頁面與位置。恢復中不寫入，避免蓋掉還沒到達的目標。 */
function save() {
  if (!view?.page || view.restore) return;
  clearTimeout(view.timer);
  const { id, root, page } = view;
  const { doc, win } = page;
  const url = win.location?.href ?? page.url;
  const current = url.startsWith(root) ? url : page.url;
  // 找不到頁面的說明頁不記。
  if (!current.startsWith(root) || doc.querySelector('meta[name="mywebdbms-error"]')) return;
  const scroller = page.scroller?.isConnected ? page.scroller : doc.scrollingElement;
  const at = scroller ? scrollOf(scroller) : { x: 0, y: 0 };
  setSetting(positionKey(id), { path: current.slice(root.length), x: at.x, y: at.y, target: pathTo(scroller) })
    .catch(() => {}); // 存不了不影響閱讀
}

// 有些瀏覽器直接擋下框架的外連，頁面原地不動，只有這個事件可知。
document.addEventListener('securitypolicyviolation', (event) => {
  if (view && event.effectiveDirective === 'frame-src') showNotice(event.blockedURI || '外部網站');
});
element('reader-back').addEventListener('click', close);
element('reader-notice-close').addEventListener('click', () => {
  notice.hidden = true;
  layoutBar(view?.page?.scroller);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') save();
});
window.addEventListener('pagehide', save);
