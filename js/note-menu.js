// 單份筆記的「更多」選單，以及刪除本機副本前的確認。
const element = (id) => document.getElementById(id);
const menu = element('menu');
const confirmation = element('confirm');

let note = null; // { id, title, where }；where 是 ''、'removed' 或 'outside'
let actions = { redownload: () => {}, remove: () => {} };

export function setupNoteMenu(handlers) {
  actions = handlers;
}

export function openMenu(next) {
  note = next;
  element('menu-title').textContent = note.title;
  // 雲端已移除的沒有東西可以重抓；仍在目錄裡的不提供刪除。
  element('menu-redownload').hidden = note.where === 'removed';
  element('menu-delete').hidden = !note.where;
  menu.showModal();
}

element('menu-close').addEventListener('click', () => menu.close());
element('menu-redownload').addEventListener('click', () => {
  menu.close();
  actions.redownload(note.id, note.title); // 在點擊事件內，需要時才能開啟登入
});
element('menu-delete').addEventListener('click', () => {
  menu.close();
  const cloud = note.where === 'removed'
    ? '但雲端已沒有這份筆記，刪除後無法復原。'
    : '但目前的資料夾中沒有這份筆記，刪除後可能無法復原。';
  element('confirm-text').textContent = `將刪除這台裝置上的「${note.title}」。這不會影響 Google Drive，${cloud}`;
  confirmation.showModal();
  element('confirm-cancel').focus();
});
element('confirm-cancel').addEventListener('click', () => confirmation.close());
element('confirm-delete').addEventListener('click', () => {
  confirmation.close();
  actions.remove(note.id, note.title);
});
