// 離線保留：以 Drive ID 記在裝置上的標記。改名或搬移仍有效，涵蓋範圍依目前的目錄判斷。
import { deleteSetting, getSettingKeys, setSetting } from './store.js';

// 每個標記一個鍵，兩個分頁同時標記不會互相蓋掉。
const PREFIX = 'keep:';

let marks = new Set();

export const keeps = () => marks;

export function forgetKeeps() {
  marks = new Set();
}

export async function loadKeeps() {
  marks = new Set((await getSettingKeys(PREFIX)).map((key) => key.slice(PREFIX.length)));
}

/** 存不進裝置時還原並丟出錯誤。畫面立即反映，不等寫入。 */
export async function setKeep(id, on) {
  const apply = (value) => (value ? marks.add(id) : marks.delete(id));
  const before = marks.has(id);
  apply(on);
  try {
    await (on ? setSetting(PREFIX + id, true) : deleteSetting(PREFIX + id));
  } catch (error) {
    apply(before);
    throw error;
  }
}

/** 目錄裡被標記涵蓋的筆記 ID：本身被標記，或任何一層上層分類被標記。 */
export function coveredNotes(catalog, marked) {
  const covered = new Set();
  const seen = new Set();
  const walk = (id, inherited) => {
    const on = inherited || marked.has(id);
    if (seen.has(`${id} ${on}`)) return;
    seen.add(`${id} ${on}`);
    for (const entry of catalog.categories.get(id)?.entries ?? []) {
      if (entry.type === 'category') walk(entry.id, on);
      else if (on || marked.has(entry.id)) covered.add(entry.id);
    }
  };
  walk(catalog.rootId, false);
  return covered;
}
