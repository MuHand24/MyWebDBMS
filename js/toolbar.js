// 閱讀工具列：覆蓋在筆記上方，收合時不改變框架大小，筆記不重排。
// 頁面頂端以位移框架讓出工具列的高度；整頁放得下時改把框架排在工具列下方。
const stage = document.getElementById('reader-stage');
const bar = document.getElementById('reader-bar');
const content = document.getElementById('reader-content');

const THRESHOLD = 8; // 小於這個距離的來回不算捲動
const BOTTOM = 24;

let reference = 0; // 目前狀態下走到最遠的位置

export function showBar() {
  bar.classList.remove('collapsed');
}

function collapse() {
  if (!bar.contains(document.activeElement)) bar.classList.add('collapsed');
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
  const overlay = content.classList.contains('overlay');
  const win = doc.defaultView;
  if (element === doc.scrollingElement) {
    const clipped = [doc.documentElement, doc.body]
      .some((node) => node && /hidden|clip/.test(win.getComputedStyle(node).overflowY));
    return !clipped && element.scrollHeight > stage.clientHeight + 1;
  }
  return /auto|scroll/.test(win.getComputedStyle(element).overflowY)
    && element.scrollHeight > element.clientHeight + (overlay ? 1 : bar.offsetHeight + 1);
}

/** 找出筆記裡主要的捲動容器。 */
export function findScroller(doc) {
  const root = doc.scrollingElement;
  if (!root || overflows(root) || !doc.body) return root;
  return [doc.body, ...doc.body.querySelectorAll('*')]
    .find((element) => isMainScroller(element) && overflows(element)) ?? root;
}

function place(scroller) {
  const height = bar.offsetHeight;
  content.style.setProperty('--bar', `${height}px`);
  const overlay = Boolean(scroller?.isConnected) && overflows(scroller);
  content.classList.toggle('overlay', overlay);
  if (!overlay) {
    content.style.setProperty('--offset', '0px');
    showBar(); // 內容不足一頁
    return null;
  }
  const at = scrollOf(scroller);
  const span = Math.min(height, at.max);
  content.style.setProperty('--offset', `${span > 0 ? height * Math.max(0, 1 - at.y / span) : height}px`);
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
    reference = bar.classList.contains('collapsed') ? Math.max(reference, at.y) : Math.min(reference, at.y);
  }
}

/** 換頁或重新開啟時回到展開狀態。 */
export function resetBar() {
  reference = 0;
  content.classList.remove('overlay');
  content.style.setProperty('--bar', `${bar.offsetHeight}px`);
  content.style.setProperty('--offset', '0px');
  showBar();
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
