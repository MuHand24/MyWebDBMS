// 以 Drive ID 記在裝置上的標記（離線保留、收藏）。改名或搬移仍有效。
import { deleteSetting, getSettingKeys, setSetting } from './store.js';

/** 每個標記一個鍵（prefix + ID），兩個分頁同時標記不會互相蓋掉。 */
export function createMarks(prefix) {
  let marks = new Set();
  return {
    all: () => marks,
    forget() {
      marks = new Set();
    },
    async load() {
      marks = new Set((await getSettingKeys(prefix)).map((key) => key.slice(prefix.length)));
    },
    /** 存不進裝置時還原並丟出錯誤。畫面立即反映，不等寫入。 */
    async set(id, on) {
      const apply = (value) => (value ? marks.add(id) : marks.delete(id));
      const before = marks.has(id);
      apply(on);
      try {
        await (on ? setSetting(prefix + id, true) : deleteSetting(prefix + id));
      } catch (error) {
        apply(before);
        throw error;
      }
    },
  };
}
