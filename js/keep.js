// 離線保留的標記；涵蓋範圍依目前的目錄判斷。
import { createMarks } from './marks.js';

export const { all: keeps, forget: forgetKeeps, load: loadKeeps, set: setKeep } = createMarks('keep:');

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
