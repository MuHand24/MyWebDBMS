// 操作前的確認對話框。預設停在「取消」，按 Esc 等同取消。
const element = (id) => document.getElementById(id);
const dialog = element('confirm');
const box = element('confirm-option');

/** 回傳 { ok, checked }。option 是核取方塊的文字，空字串代表不顯示。 */
export function ask({ title, text, action, option = '' }) {
  element('confirm-title').textContent = title;
  element('confirm-text').textContent = text;
  element('confirm-delete').textContent = action;
  element('confirm-option-label').hidden = !option;
  element('confirm-option-text').textContent = option;
  box.checked = false;
  dialog.returnValue = '';
  dialog.showModal();
  element('confirm-cancel').focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve({ ok: dialog.returnValue === 'ok', checked: box.checked }), { once: true });
  });
}

element('confirm-cancel').addEventListener('click', () => dialog.close());
element('confirm-delete').addEventListener('click', () => dialog.close('ok'));
