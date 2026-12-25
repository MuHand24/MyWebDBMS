// 閱讀工具列：覆蓋在筆記上方，收合後筆記框架就是整個閱讀區。
// 可捲動的筆記框架大小固定不重排：頁首以位移讓出工具列與瀏海，頁尾以位移讓出底部橫條。
// 整頁放得下的筆記沒有地方可捲，工具列出現時框架改排在工具列與底部橫條之間。
const stage = document.getElementById('reader-stage');
const bar = document.getElementById('reader-bar');
const content = document.getElementById('reader-content');
const probe = document.getElementById('safe-probe');

const THRESHOLD = 8; // 小於這個距離的來回不算捲動
const BOTTOM = 24;

let reference = 0; // 目前狀態下走到最遠的位置
let current = null; // 主要的捲動容器

export const isCollapsed = () => bar.classList.contains('collapsed');

/** 閱讀區四邊被系統畫面占去的寬度（CSS 變數，測試可覆寫）。 */
export function insets() {
  const style = getComputedStyle(probe);
  return Object.fromEntries(['top', 'right', 'bottom', 'left']
    .map((side) => [side, parseFloat(style.getPropertyValue(`padding-${side}`)) || 0]));
}

function setCollapsed(value) {
  if (isCollapsed() === value) return;
  bar.classList.toggle('collapsed', value);
  place(current);
}

export function showBar() {
  setCollapsed(false);
}

function collapse() {
  if (!bar.contains(document.activeElement)) setCollapsed(true);
}

/** 輕點筆記上方：切換工具列。 */
export function toggleBar() {
  if (bar.contains(document.activeElement)) document.activeElement.blur();
  setCollapsed(!isCollapsed());
  if (current?.isConnected) reference = scrollOf(current).y;
}

/** 目前的捲動位置；iOS 回彈超出範圍的部分不算。 */
export function scrollOf(element) {
  const clamp = (value, max) => Math.min(Math.max(value, 0), Math.max(max, 0));
  const max = element.scrollHeight - element.clientHeight;
  return {
    x: clamp(element.scrollLeft, element.scrollWidth - element.clientWidth),
    y: clamp(element.scrollTop, max),
    max,
  };
}

/** 足以代表「整頁捲動」的容器，小型的程式碼區塊等不算。 */
export function isMainScroller(element) {
  const view = element.ownerDocument.documentElement;
  return element === element.ownerDocument.scrollingElement
    || (element.clientHeight >= view.clientHeight / 2 && element.clientWidth >= view.clientWidth / 2);
}

/** 框架用整個高度時，這個容器是否仍需要捲動。 */
function overflows(element) {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  if (element === doc.scrollingElement) {
    const clipped = [doc.documentElement, doc.body]
      .some((node) => node && /hidden|clip/.test(win.getComputedStyle(node).overflowY));
    return !clipped && element.scrollHeight > stage.clientHeight + 1;
  }
  // 框架縮在工具列下方時，內部容器也跟著變矮。
  const shrunk = !content.classList.contains('overlay') && !isCollapsed();
  return /auto|scroll/.test(win.getComputedStyle(element).overflowY)
    && element.scrollHeight > element.clientHeight + 1 + (shrunk ? bar.offsetHeight + insets().bottom : 0);
}

/** 找出筆記裡主要的捲動容器。 */
export function findScroller(doc) {
  const root = doc.scrollingElement;
  if (!root || overflows(root) || !doc.body) return root;
  return [doc.body, ...doc.body.querySelectorAll('*')]
    .find((element) => isMainScroller(element) && overflows(element)) ?? root;
}

function place(scroller) {
  current = scroller;
  const overlay = Boolean(scroller?.isConnected) && overflows(scroller);
  // 內容縮短到不能捲時，沒辦法再靠向上捲動叫出工具列。
  if (!overlay && content.classList.contains('overlay')) bar.classList.remove('collapsed');
  content.classList.toggle('overlay', overlay);
  const height = bar.offsetHeight;
  const safe = insets();
  const shrunk = !overlay && !isCollapsed();
  content.style.setProperty('--bar', shrunk ? `${height}px` : '0px');
  content.style.setProperty('--foot', shrunk ? `${safe.bottom}px` : '0px');
  if (!overlay) {
    content.style.setProperty('--offset', '0px');
    return null;
  }
  const at = scrollOf(scroller);
  // 在 edge 內由 size 漸減到 0；頁面捲不到那麼遠時，用可捲動的距離。
  const fade = (size, distance) => {
    const span = Math.min(size, at.max);
    return span > 0 ? size * Math.max(0, 1 - distance / span) : 0;
  };
  const above = fade(isCollapsed() ? safe.top : height, at.y);
  const below = fade(safe.bottom, at.max - at.y);
  content.style.setProperty('--offset', `${above - below}px`);
  return { ...at, height };
}

/** 版面改變（不是使用者捲動）時重新擺放。 */
export function layoutBar(scroller) {
  place(scroller);
}

/** programmatic：恢復閱讀位置造成的捲動，不切換工具列。 */
export function followScroll(scroller, { programmatic = false } = {}) {
  const at = place(scroller);
  if (!at) return;
  if (programmatic) {
    reference = at.y;
  } else if (at.y <= at.height || at.max - at.y <= BOTTOM) {
    showBar();
    reference = at.y;
  } else if (at.y > reference + THRESHOLD) {
    collapse();
    reference = at.y;
  } else if (at.y < reference - THRESHOLD) {
    showBar();
    reference = at.y;
  } else {
    // 停在目前方向的最遠處，反向超過門檻才切換。
    reference = isCollapsed() ? Math.max(reference, at.y) : Math.min(reference, at.y);
  }
}

/** 換頁或重新開啟時回到展開狀態。 */
export function resetBar() {
  reference = 0;
  current = null;
  bar.classList.remove('collapsed');
  content.classList.remove('overlay');
  content.style.setProperty('--bar', `${bar.offsetHeight}px`);
  content.style.setProperty('--foot', `${insets().bottom}px`);
  content.style.setProperty('--offset', '0px');
}

/** 跳到頁內錨點後收起工具列，避免蓋住目標。 */
export function revealTarget(scroller) {
  const at = scroller && content.classList.contains('overlay') ? scrollOf(scroller) : null;
  if (at && at.y > bar.offsetHeight && at.max - at.y > BOTTOM) {
    reference = at.y;
    collapse();
  }
}

bar.addEventListener('focusin', showBar);
