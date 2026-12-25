// 版面：寬螢幕左清單、右閱讀，清單可收合。只切換 class，閱讀中的框架不會被移動或重新載入。
// 斷點必須和 app.css 一致。
const KEY = 'mywebdbms-list-collapsed';
export const wide = matchMedia('(min-width: 744px) and (min-height: 500px)');

const element = (id) => document.getElementById(id);

/** 清單實際捲動的元素：雙欄時清單自己捲，單欄時是整頁。 */
export const listScroller = () => (wide.matches ? element('home') : document.scrollingElement);

export const listShown = () => element('home').getClientRects().length > 0;

export function setListCollapsed(collapsed, remember = true) {
  document.body.classList.toggle('list-collapsed', collapsed);
  element('reader-list').setAttribute('aria-expanded', String(!collapsed));
  if (!remember) return;
  try {
    localStorage.setItem(KEY, collapsed ? '1' : '');
  } catch { /* 記不住不影響使用 */ }
}

try {
  setListCollapsed(Boolean(localStorage.getItem(KEY)), false);
} catch {
  setListCollapsed(false, false);
}

element('reader-list').addEventListener('click', () => {
  setListCollapsed(!document.body.classList.contains('list-collapsed'));
});
element('list-collapse').addEventListener('click', () => {
  setListCollapsed(true);
  (element('reader').hidden ? element('list-expand') : element('reader-list')).focus();
});
element('list-expand').addEventListener('click', () => {
  setListCollapsed(false);
  element('list-collapse').focus();
});
