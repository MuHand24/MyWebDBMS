// 同步已下載的筆記：先比對每一份並標記有變動的，再逐份更新。
import { createDownload } from './download.js';

const CHECKS = 5; // 同時比對的筆記數；Drive 請求另有合計上限

/** 授權問題要暫停整批工作，其他錯誤只影響該份筆記。 */
export const needsSignIn = (error) => error.status === 401 || error.reason === 'insufficientPermissions';

/** 目錄裡的所有筆記：ID -> { id, name, type }。 */
function noteEntries(catalog) {
  return new Map([...catalog.categories.values()]
    .flatMap(({ entries }) => entries)
    .filter(({ type }) => type !== 'category')
    .map((entry) => [entry.id, entry]));
}

/**
 * records 中仍在目錄裡的筆記才更新；不在目錄裡的本機副本原樣保留。
 * run() 因授權失敗時丟出錯誤，換新 token 後再呼叫即接續。
 */
export function createNoteSync({ apiBase, catalog, records, describe, onProgress, onRecords }) {
  const entries = noteEntries(catalog);
  const items = records.filter((record) => {
    // 改名或搬移仍是同一個 ID。
    return entries.get(record.id)?.type === record.type;
  }).map((record) => {
    const entry = entries.get(record.id);
    return {
      entry,
      job: createDownload({ apiBase, entry, update: true }),
      checked: false,
      finished: false,
      changed: false,
      error: '',
    };
  });
  let cancelled = false;

  /** 做一個步驟；回傳是否成功。 */
  async function attempt(item, step) {
    try {
      await step();
      return true;
    } catch (error) {
      if (cancelled || needsSignIn(error)) throw error;
      item.finished = true;
      item.error = describe(error);
      await item.job.discard().catch(() => {});
      return false;
    }
  }

  return {
    total: items.length,
    async run(token) {
      const unchecked = items.filter((item) => !item.checked && !item.finished);
      let compared = 0;
      const worker = async () => {
        while (unchecked.length && !cancelled) {
          const item = unchecked.shift();
          onProgress(`正在檢查筆記（${compared += 1} / ${items.length}）…`);
          if (await attempt(item, () => item.job.check(token))) item.checked = true;
          await onRecords();
        }
      };
      // 等全部停下才回報授權錯誤，避免暫停後還有工作在寫入。
      const results = await Promise.allSettled(Array.from({ length: CHECKS }, worker));
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;

      for (const [index, item] of items.entries()) {
        if (cancelled) break;
        if (item.finished) continue;
        onProgress(`正在更新筆記（${index + 1} / ${items.length}）：${item.entry.name}`);
        await attempt(item, async () => {
          item.changed = (await item.job.run(token)).changed;
          item.finished = true;
        });
        await onRecords();
      }
      return {
        updated: items.filter((item) => item.changed).length,
        failed: items.filter((item) => item.error)
          .map((item) => ({ id: item.entry.id, name: item.entry.name, message: item.error })),
      };
    },
    /** 取消：停止並刪除未完成的版本。 */
    async discard() {
      cancelled = true;
      await Promise.all(items.map((item) => item.job.discard().catch(() => {})));
    },
  };
}
