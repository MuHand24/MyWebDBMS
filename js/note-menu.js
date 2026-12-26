// 卡片與閱讀器的「⋯」選單，以及刪除本機副本前的確認。
import { ask } from './confirm.js';
import { favorites } from './favorite.js';
import { keeps } from './keep.js';

const element = (id) => document.getElementById(id);
const menu = element('menu');

let target = null; // { id, title, where, by, downloaded, reading }
let opener = null; // 開啟選單的按鈕，清單重畫後用它找回焦點
let actions = { export: () => {}, redownload: () => {}, remove: () => {}, keep: () => {}, favorite: () => {} };

export function setupNoteMenu(handlers) {
  actions = handlers;
}

/** 離線保留的開關。by 是涵蓋它的上層分類名稱：這時只能到那一層取消。 */
export function setKeepState(node, { id, label, by, texts }) {
  const own = keeps().has(id);
  node.dataset.id = id;
  node.disabled = by !== null;
  node.textContent = by !== null ? texts.inherited : texts[own ? 'on' : 'off'];
  node.setAttribute('aria-pressed', String(own || by !== null));
  node.setAttribute('aria-label', by === null
    ? `離線保留：${label}`
    : `離線保留：${label}（因上層分類「${by}」而保留，不能單獨取消）`);
  node.onclick = () => actions.keep(id, !own, label);
}

/** where：''（在目錄裡）、'removed' 或 'outside'；reading 表示從閱讀器開啟。 */
export function openMenu(next) {
  target = next;
  const list = document.activeElement?.closest('[id$="entries"]');
  opener = list && { list: list.id, node: document.activeElement };
  element('menu-title').textContent = target.title;
  // 分類不能收藏；閱讀中直接按工具列的星號。
  element('menu-favorite').hidden = Boolean(target.category || target.reading);
  element('menu-favorite').textContent = favorites().has(target.id) ? '取消收藏' : '加入收藏';
  // 只存在這台裝置的筆記不能標記保留。
  element('menu-keep').hidden = Boolean(target.where);
  if (!target.where) {
    setKeepState(element('menu-keep'), {
      id: target.id,
      label: target.title,
      by: target.by,
      texts: { on: '取消離線保留', off: '保留供離線使用', inherited: '隨上層分類保留' },
    });
    const toggle = element('menu-keep').onclick;
    element('menu-keep').onclick = () => {
      menu.close();
      toggle();
    };
  }
  // 未下載的也列出，點了說明要先下載。
  element('menu-export').hidden = Boolean(target.category);
  // 雲端已移除的沒有東西可以重抓；閱讀中不刪除開著的副本。
  element('menu-redownload').hidden = !target.downloaded || target.where === 'removed';
  element('menu-delete').hidden = !target.downloaded || Boolean(target.reading);
  menu.showModal();
  menu.focus(); // 手指點開時不在第一個項目上畫焦點框；鍵盤按 Tab 進入
}

menu.addEventListener('close', () => {
  if (!opener || opener.node.isConnected || document.querySelector('dialog[open]')) return;
  // 取消收藏後那張卡片就不在了，改到清單裡的同一份。
  [opener.list, 'entries', 'result-entries']
    .flatMap((list) => [...element(list).querySelectorAll('button')])
    .find((node) => node.className === opener.node.className && node.dataset.id === opener.node.dataset.id
      && node.getClientRects().length)
    ?.focus({ preventScroll: true });
});
element('menu-favorite').addEventListener('click', () => {
  const { id, title } = target;
  menu.close();
  actions.favorite(id, !favorites().has(id), title);
});
element('menu-close').addEventListener('click', () => menu.close());
element('menu-export').addEventListener('click', () => {
  menu.close();
  actions.export(target);
});
element('menu-redownload').addEventListener('click', () => {
  menu.close();
  actions.redownload(target); // 在點擊事件內，需要時才能開啟登入
});
element('menu-delete').addEventListener('click', async () => {
  menu.close();
  const { id, title, where, by } = target;
  let text = `將刪除這台裝置上的「${title}」。這不會影響 Google Drive`;
  if (where === 'removed') text += '，但雲端已沒有這份筆記，刪除後無法復原。';
  else if (where) text += '，但目前的資料夾中沒有這份筆記，刪除後可能無法復原。';
  else {
    text += '，之後可以重新下載。';
    if (keeps().has(id) || by) text += '它設為離線保留，下次同步會重新下載。';
  }
  const { ok } = await ask({ title: '刪除本機副本？', text, action: '刪除' });
  // 仍在目錄裡的保留使用者的標記。
  if (ok) actions.remove(id, title, { unkeep: Boolean(where) });
});
