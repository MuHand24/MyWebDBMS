// 匯出已下載的筆記：單檔筆記是 HTML，資料夾筆記打包成 zip，交給系統分享或下載。只讀取本機副本。
import { size } from './downloads.js';
import { safePaths, titleName } from './filename.js';
import { cleanUp, holdVersion, noteUrl } from './library.js';
import { getNote } from './store.js';
import { createZip, fitsZip } from './zip.js';

const REVOKE_MS = 60_000; // 按下下載後，瀏覽器可能過一會兒才讀取 blob 網址
const EXAMPLES = 3;
const element = (id) => document.getElementById(id);
const show = (id, message) => { element(id).textContent = message; };
const dialog = element('export');
const shareButton = element('export-share');
const downloadButton = element('export-download');
const bar = element('export-bar');

const INCOMPLETE = '這台裝置上的副本不完整，無法匯出。請用「⋯」的「重新下載全部檔案」後再試。';
const TOO_BIG = '這份筆記超過 zip 的上限（4 GB 或 65535 個檔案），無法匯出。';
class ExportError extends Error {}

let job = null; // { id, controller, release, file }
const addresses = new Set(); // 尚未釋放的 blob 網址

/** 停止準備並丟掉暫存的檔案，放開占住的版本。 */
function end() {
  if (!job) return;
  const { controller, release } = job;
  job = null;
  controller.abort();
  if (release) {
    release();
    cleanUp().catch(() => {}); // 匯出期間換下或刪除的版本現在可以清了
  }
}

/** 沒有進行中的工作時的畫面：只剩訊息與「關閉」。 */
function idle(message) {
  show('export-status', message);
  show('export-progress', '');
  bar.hidden = true;
  shareButton.hidden = true;
  downloadButton.hidden = true;
  show('export-close', '關閉');
}

function reset() {
  for (const id of ['export-name', 'export-size', 'export-renamed']) show(id, '');
  element('export-warning').hidden = true;
  element('export-renamed').hidden = true;
  show('export-title', '匯出筆記');
  idle('');
}

function revoke(url) {
  if (addresses.delete(url)) URL.revokeObjectURL(url);
}

/** 本機資料即將清除：連同已交給瀏覽器的下載網址一起丟掉。 */
export function closeExport() {
  end();
  for (const url of addresses) revoke(url);
  reset();
  dialog.close();
}

/** 紀錄有變動時呼叫：匯出中的筆記被刪除就中止。 */
export function checkExport(records) {
  if (!job || records.has(job.id)) return;
  end();
  idle('這份筆記的本機副本已刪除，匯出已中止。');
}

function canShare(file) {
  try {
    return Boolean(navigator.share) && navigator.canShare?.({ files: [file] }) === true;
  } catch {
    return false;
  }
}

/** 快取裡的一個檔案，大小要和紀錄相符。 */
async function read(record, path) {
  const stored = await caches.match(noteUrl(record.id, path), { cacheName: record.cacheName });
  const blob = await stored?.blob();
  if (!blob || blob.size !== record.files[path].size) throw new ExportError(INCOMPLETE);
  return blob;
}

/** 占住有效版本後回傳它的紀錄；沒有下載時回傳 null。 */
async function holdRecord(mine) {
  for (;;) {
    const record = await getNote(mine.id);
    if (!record || job !== mine) return null;
    const release = await holdVersion(record.cacheName);
    if (job !== mine) {
      release();
      return null;
    }
    // 占住之前版本可能剛被換掉並刪除。
    if ((await getNote(mine.id))?.cacheName === record.cacheName && job === mine) {
      mine.release = release;
      return record;
    }
    release();
  }
}

async function buildFile(mine, record, title) {
  const { signal } = mine.controller;
  const single = record.type === 'file-note';
  const top = titleName(title);
  const name = `${top}.${single ? 'html' : 'zip'}`;
  show('export-name', `檔名：${name}`);
  show('export-size', `大小：約 ${size(record.size)}`);

  const originals = Object.keys(record.files).sort();
  let safe = null;
  if (!single) {
    safe = safePaths(originals);
    const listed = originals.map((path) => ({ path: `${top}/${safe.paths.get(path)}`, size: record.files[path].size }));
    if (!fitsZip(listed)) throw new ExportError(TOO_BIG);
    if (safe.renamed.length) {
      const more = safe.renamed.length > EXAMPLES ? ' 等' : '';
      show('export-renamed', `有 ${safe.renamed.length} 個檔案或資料夾的名稱在其他系統無法使用或重複，匯出時會改名`
        + `（${safe.renamed.slice(0, EXAMPLES).join('、')}${more}）。筆記裡指向它們的連結可能失效。`);
      element('export-renamed').hidden = false;
    }
  }

  // 讀取與計算 CRC 各走一遍所有內容。
  const total = originals.reduce((sum, path) => sum + record.files[path].size, 0);
  let done = 0;
  const progress = (bytes) => {
    done += bytes;
    bar.value = done;
  };
  bar.max = total * (single ? 1 : 2) || 1;
  const files = [];
  for (const [index, path] of originals.entries()) {
    const blob = await read(record, path);
    signal.throwIfAborted();
    files.push({ path: single ? path : `${top}/${safe.paths.get(path)}`, blob, modified: record.files[path].modifiedTime });
    progress(blob.size);
    show('export-progress', `已讀取 ${index + 1} / ${originals.length} 個檔案`);
  }
  if (single) return new File([files[0].blob], name, { type: 'text/html' });
  show('export-progress', '正在打包…');
  const zip = await createZip(files, { signal, onBytes: progress });
  return new File([zip], name, { type: zip.type });
}

async function prepare(mine, title) {
  try {
    const record = await holdRecord(mine);
    if (job !== mine) return;
    if (!record) {
      end();
      reset();
      show('export-status', '這份筆記還沒下載到這台裝置。請先點開下載，完成後再匯出。');
      return;
    }
    element('export-warning').hidden = false;
    const file = await buildFile(mine, record, title);
    if (job !== mine) return;
    mine.file = file;
    idle('檔案準備好了。');
    show('export-size', `大小：${size(file.size)}`);
    const sharing = canShare(file);
    shareButton.hidden = !sharing;
    shareButton.disabled = false;
    downloadButton.hidden = sharing;
  } catch (error) {
    if (job !== mine) return;
    end();
    idle(error instanceof ExportError ? error.message : '無法準備匯出的檔案。請關閉 App 重新開啟後再試。');
  }
}

export function openExport({ id, title }) {
  end();
  reset();
  job = { id, controller: new AbortController(), release: null, file: null };
  show('export-title', `匯出「${title}」`);
  show('export-status', '正在準備檔案…');
  show('export-close', '取消');
  bar.removeAttribute('value');
  bar.hidden = false;
  dialog.showModal();
  element('export-close').focus();
  prepare(job, title);
}

// iOS 要求分享由使用者的點擊直接啟動：呼叫 share() 之前不能有任何 await。
shareButton.addEventListener('click', () => {
  const mine = job;
  if (!mine?.file) return;
  let sharing;
  try {
    sharing = navigator.share({ files: [mine.file] });
  } catch (error) {
    sharing = Promise.reject(error);
  }
  shareButton.disabled = true;
  show('export-status', '');
  const finish = (message, failed = false) => {
    if (job !== mine) return;
    shareButton.disabled = false;
    if (failed) downloadButton.hidden = false;
    show('export-status', message);
  };
  sharing.then(
    () => finish('已交給系統分享。'),
    (error) => {
      if (error.name === 'AbortError') finish('已取消分享，可以再按一次「分享」。');
      else finish('無法分享這個檔案。可以改按「下載檔案」，或再試一次「分享」。', true);
    },
  );
});

downloadButton.addEventListener('click', () => {
  if (!job?.file) return;
  const url = URL.createObjectURL(job.file);
  addresses.add(url);
  const link = document.createElement('a');
  link.href = url;
  link.download = job.file.name;
  dialog.append(link); // 對話框以外的元素在開啟期間是停用的
  link.click();
  link.remove();
  setTimeout(revoke, REVOKE_MS, url);
  show('export-status', '已開始下載。');
});

function close() {
  end();
  dialog.close();
}
element('export-close').addEventListener('click', close);
// 按 Esc 關閉。事件稍後才到，期間可能已經開了下一次匯出。
dialog.addEventListener('close', () => { if (!dialog.open) end(); });
