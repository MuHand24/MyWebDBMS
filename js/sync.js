// 同步筆記：先比對已下載的每一份並標記有變動的，再逐份更新，最後下載離線保留但還沒下載的。
import { createDownload, revision } from './download.js';
import { coveredNotes } from './keep.js';
import { getNotes, updateNote } from './store.js';

const CHECKS = 5; // 同時比對的筆記數；Drive 請求另有合計上限

/** 授權問題要暫停整批工作，其他錯誤只影響該份筆記。 */
export const needsSignIn = (error) => error.status === 401 || error.reason === 'insufficientPermissions';

/** 目錄裡的所有筆記：ID -> { id, name, type }。 */
export function noteEntries(catalog) {
  return new Map([...(catalog?.categories.values() ?? [])]
    .flatMap(({ entries }) => entries)
    .filter(({ type }) => type !== 'category')
    .map((entry) => [entry.id, entry]));
}

/**
 * 記下目錄裡的本機筆記屬於哪個根資料夾，用來分辨「雲端已移除」和「不在目前資料夾中」。
 * catalog 必須是完整掃描成功的目錄。
 */
export async function adoptRoots(catalog) {
  if (!catalog) return;
  const entries = noteEntries(catalog);
  for (const record of await getNotes()) {
    if (entries.get(record.id)?.type !== record.type || record.rootId === catalog.rootId) continue;
    await updateNote(record.id, (current) => current && { ...current, rootId: catalog.rootId });
  }
}

/**
 * records 中仍在目錄裡的筆記會更新；不在目錄裡的本機副本原樣保留。keeps 涵蓋但沒有紀錄的筆記會下載。
 * only 限定要處理的筆記（重試用）。run() 因授權失敗時丟出錯誤，換新 token 後再呼叫即接續。
 */
export function createNoteSync({
  apiBase, catalog, records, keeps, only = null, wanted, describe, onProgress, onOverall, onRecords,
}) {
  const entries = noteEntries(catalog);
  const known = new Map(records.map((record) => [record.id, record]));
  let cancelled = false;
  let full = false; // 裝置空間不足，不再下載新筆記
  let active = null; // 正在下載或更新的項目
  let discarding = null;
  let items = [];

  // dropped：下載前已取消離線保留，不算在內。
  const counted = () => items.filter((item) => item.state !== 'dropped');
  const overall = () => {
    if (cancelled) return;
    onOverall({
      done: items.filter((item) => item.state === 'done').length,
      total: counted().length,
      name: active?.entry.name ?? '',
      bytes: items.reduce((sum, item) => sum + item.bytes, 0),
    });
  };

  items = [
    // 改名或搬移仍是同一個 ID。
    ...records.filter((record) => entries.get(record.id)?.type === record.type).map((record) => record.id),
    ...[...coveredNotes(catalog, keeps)].filter((id) => !known.has(id)),
  ].filter((id) => !only || only.has(id)).map((id) => {
    const record = known.get(id);
    const item = {
      entry: entries.get(id),
      known: Boolean(record),
      before: revision(record) ?? null,
      checked: !record,
      state: 'pending', // 之後是 done、failed 或 dropped
      changed: false,
      error: '',
      bytes: 0, // 這次實際從雲端收到的大小
    };
    item.job = createDownload({
      apiBase,
      entry: item.entry,
      rootId: catalog.rootId,
      update: item.known,
      onProgress: ({ fetched }) => {
        item.bytes = fetched;
        overall();
      },
    });
    return item;
  });

  /** 做一個步驟；回傳是否成功。 */
  async function attempt(item, step) {
    try {
      await step();
      return true;
    } catch (error) {
      if (cancelled || needsSignIn(error)) throw error;
      item.state = 'failed';
      item.error = describe(error);
      item.bytes = 0;
      if (error.name === 'QuotaExceededError') full = true;
      await item.job.discard().catch(() => {});
      return false;
    }
  }

  const pending = () => items.filter((item) => item.state === 'pending');

  return {
    get total() { return counted().length; },
    activeId: () => active?.entry.id,
    async run(token) {
      const unchecked = pending().filter((item) => !item.checked);
      const checks = items.filter((item) => item.known).length;
      let compared = checks - unchecked.length;
      overall();
      const worker = async () => {
        while (unchecked.length && !cancelled) {
          const item = unchecked.shift();
          onProgress(`正在檢查筆記（${compared += 1} / ${checks}）…`);
          if (await attempt(item, () => item.job.check(token))) item.checked = true;
          await onRecords();
        }
      };
      // 等全部停下才回報授權錯誤，避免暫停後還有工作在寫入。
      const results = await Promise.allSettled(Array.from({ length: CHECKS }, worker));
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;

      for (const item of pending()) {
        if (cancelled) break;
        if (!item.known) {
          if (!await wanted(item.entry.id)) {
            item.state = 'dropped';
            continue;
          }
          if (full) {
            item.state = 'failed';
            item.error = '裝置空間不足，尚未下載。';
            continue;
          }
        }
        if (cancelled) break;
        active = item;
        onProgress(`正在${item.known ? '更新' : '下載'}筆記（${counted().indexOf(item) + 1} / ${counted().length}）：${item.entry.name}`);
        overall();
        await attempt(item, async () => {
          item.changed = (await item.job.run(token)).changed;
          item.state = 'done';
        });
        active = null;
        overall();
        await onRecords();
      }
      return {
        updated: items.filter((item) => item.known && item.changed).length,
        downloaded: items.filter((item) => !item.known && item.changed).length,
        stopped: full && items.some((item) => !item.known && item.state === 'failed'),
        full,
      };
    },
    /** 失敗清單。 */
    failures: () => items.filter((item) => item.state === 'failed')
      .map((item) => ({ id: item.entry.id, name: item.entry.name, message: item.error, known: item.known })),
    /** 失敗與未完成的筆記：ID -> 開始時的紀錄版本。紀錄版本之後變了代表別處已經完成。 */
    unfinished: () => new Map(items.filter((item) => item.state === 'failed' || item.state === 'pending')
      .map((item) => [item.entry.id, item.before])),
    /** 取消：停止並刪除未完成的版本。已完成的保留。 */
    discard() {
      cancelled = true;
      discarding ??= Promise.all(items.filter((item) => item.state !== 'done')
        .map((item) => item.job.discard().catch(() => {})));
      return discarding;
    },
  };
}
