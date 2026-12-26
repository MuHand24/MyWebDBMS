// 工作單 17：匯出筆記。系統分享選單以替身模擬，下載的 zip 由這裡自行解析。
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  test, expect, addNote, back, cacheNames, goTab, html, inMenu, noteState, openMore, openNote, status, synced, syncButton,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const dialog = (page) => page.locator('#export');
const shareButton = (page) => dialog(page).getByRole('button', { name: '分享', exact: true });
const downloadButton = (page) => dialog(page).getByRole('button', { name: '下載檔案', exact: true });
const closeButton = (page) => page.locator('#export-close');
const exportStatus = (page) => page.locator('#export-status');
const fileName = (page) => page.locator('#export-name');

async function openExport(page, name) {
  await openMore(page, name);
  await page.locator('#menu').getByRole('button', { name: '匯出', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

/**
 * 必須在開啟網站前呼叫。mode：'yes' 支援分享、'no' 不支援這個檔案、'none' 瀏覽器沒有分享功能。
 * 分享的檔案與呼叫當時的狀態記在 window.__shared；__outcomes 依序指定每次分享失敗的錯誤名稱。
 */
const stubShare = (page, mode = 'yes') => page.addInitScript((kind) => {
  window.__shared = [];
  window.__outcomes = [];
  const define = (name, value) => Object.defineProperty(navigator, name, { configurable: true, value });
  define('canShare', kind === 'none' ? undefined : (data) => kind === 'yes' && data.files.length === 1);
  define('share', kind === 'none' ? undefined : (data) => {
    const [file] = data.files;
    // window.event 只在事件處理的同步呼叫期間存在。
    window.__shared.push({ file, keys: Object.keys(data), during: window.event?.type });
    const failure = window.__outcomes.shift();
    return failure ? Promise.reject(new DOMException('測試', failure)) : Promise.resolve();
  });
}, mode);

/** 必須在開啟網站前呼叫。__hold() 之後讀取筆記快取會停住，直到 __resume()。 */
const stubReading = (page) => page.addInitScript(() => {
  const match = CacheStorage.prototype.match;
  window.__hold = () => {
    window.__gate = new Promise((resolve) => { window.__resume = () => { window.__gate = null; resolve(); }; });
  };
  CacheStorage.prototype.match = async function held(request, options) {
    if (window.__gate) await window.__gate;
    return match.call(this, request, options);
  };
});

const shared = (page) => page.evaluate(async () => Promise.all(window.__shared.map(async ({ file, keys, during }) => ({
  name: file.name, type: file.type, keys, during, bytes: [...new Uint8Array(await file.arrayBuffer())],
}))));

/** 按「下載檔案」並讀回瀏覽器存下的內容。 */
async function downloaded(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton(page).click()]);
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) };
}

/** 依中央目錄讀出 zip（只支援 store），同時檢查各紀錄彼此一致、CRC 正確。 */
function unzip(zip) {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  expect(zip.readUInt16LE(end + 8)).toBe(count);
  let at = zip.readUInt32LE(end + 16);
  expect(at + zip.readUInt32LE(end + 12)).toBe(end);
  const files = new Map();
  let expected = 0; // 各檔案緊接著排列
  for (let i = 0; i < count; i += 1) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const time = zip.readUInt16LE(at + 12);
    const date = zip.readUInt16LE(at + 14);
    const crc = zip.readUInt32LE(at + 16);
    const size = zip.readUInt32LE(at + 20);
    const length = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const nameBytes = zip.subarray(at + 46, at + 46 + length);
    const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    expect([flags & 0x0800, method, zip.readUInt32LE(at + 24)]).toEqual([0x0800, 0, size]);
    expect(local).toBe(expected);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    expect([zip.readUInt16LE(local + 6), zip.readUInt16LE(local + 8)]).toEqual([flags, method]);
    expect([zip.readUInt32LE(local + 14), zip.readUInt32LE(local + 18), zip.readUInt32LE(local + 22)]).toEqual([crc, size, size]);
    expect(zip.subarray(local + 30, local + 30 + length).equals(nameBytes)).toBe(true);
    const start = local + 30 + length + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    expect(zlib.crc32(data)).toBe(crc);
    // DOS 日期時間的每一欄都要合法。
    const month = (date >> 5) & 15;
    const day = date & 31;
    expect(month >= 1 && month <= 12 && day >= 1 && time >> 11 < 24 && ((time >> 5) & 63) < 60 && (time & 31) < 30).toBe(true);
    expect(files.has(name)).toBe(false);
    files.set(name, { data, year: (date >> 9) + 1980 });
    expected = start + size;
    at += 46 + length + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  expect(at).toBe(end);
  return files;
}

const BINARY = Buffer.from(Array.from({ length: 3 * 1024 * 1024 + 7 }, (_, i) => (i * 31 + (i >> 9)) & 255));
const binary = (id, name, parent, content = BINARY) => entry(id, name, parent, { mimeType: 'application/octet-stream', content });

/** 含中文名稱、子資料夾、空檔案與二進位檔的資料夾筆記；回傳 zip 裡應有的內容。 */
function manual(google) {
  const index = html('<h1>手冊</h1><a href="章節/第二章.html">下一章</a>');
  const chapter = html('<h1>第二章</h1>');
  google.files = [
    google.files[0],
    entry('book', '讀書手冊/', FAKE_ROOT_ID),
    entry('index', 'index.html', 'book', { content: index }),
    entry('sub', '章節/', 'book'),
    entry('chapter', '第二章.html', 'sub', { content: chapter }),
    binary('empty', '空白.txt', 'book', ''),
    entry('img', '圖片/', 'sub'),
    binary('image', '照片 1.png', 'img'),
  ];
  return {
    '讀書手冊/index.html': Buffer.from(index),
    '讀書手冊/章節/第二章.html': Buffer.from(chapter),
    '讀書手冊/空白.txt': Buffer.alloc(0),
    '讀書手冊/章節/圖片/照片 1.png': BINARY,
  };
}

async function download(page, name) {
  await openMore(page, name);
  await page.locator('#menu').getByRole('button', { name: '關閉', exact: true }).click();
  await openNote(page, name);
  await back(page);
  await expect(noteState(page, name)).toHaveText('已下載');
}

/** 同步、開一次筆記讓它下載完成。 */
async function ready(page, site, name) {
  await synced(page, site);
  await download(page, name);
}

function contents(files) {
  return Object.fromEntries([...files].map(([name, { data }]) => [name, data]));
}

function expectSame(actual, expected) {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
  for (const [name, data] of Object.entries(expected)) expect(actual[name].equals(data), name).toBe(true);
}

test('a folder note exports as a zip with every file byte for byte, offline and without changing the copy', async ({ page, site, google }) => {
  const expected = manual(google);
  await stubShare(page, 'no');
  await ready(page, site, '讀書手冊');
  const before = await cacheNames(page, 'note:');
  await site.stop();
  await google.stop();
  await page.context().setOffline(true);
  const requests = google.requests.length;

  await openExport(page, '讀書手冊');
  await expect(dialog(page)).toContainText('匯出後的檔案不受 App 保護');
  await expect(fileName(page)).toHaveText('檔名：讀書手冊.zip');
  await expect(downloadButton(page)).toBeVisible();
  await expect(shareButton(page)).toBeHidden();
  await expect(page.locator('#export-size')).toHaveText('大小：3.0 MB');
  await expect(page.locator('#export-renamed')).toBeHidden();
  const file = await downloaded(page);
  expect(file.name).toBe('讀書手冊.zip');
  const files = unzip(file.bytes);
  expectSame(contents(files), expected);
  expect(files.get('讀書手冊/index.html').year).toBe(2026);

  await closeButton(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(noteState(page, '讀書手冊')).toHaveText('已下載');
  expect(await cacheNames(page, 'note:')).toEqual(before);
  expect(google.requests.length).toBe(requests);
});

test('a single-file note exports as the same HTML file', async ({ page, site, google }) => {
  const content = html('<h1>旅行</h1><p>帶傘 ☂ 𠮷</p>\r\n');
  google.change('trip', { name: '旅行 清單.HTM', content });
  await stubShare(page, 'no');
  await ready(page, site, '旅行 清單');
  await openExport(page, '旅行 清單');
  await expect(fileName(page)).toHaveText('檔名：旅行 清單.html');
  const file = await downloaded(page);
  expect(file.name).toBe('旅行 清單.html');
  expect(file.bytes.equals(Buffer.from(content))).toBe(true);
});

test('a device that shares files opens the share sheet straight from the click', async ({ page, site, google }) => {
  const expected = manual(google);
  await stubShare(page);
  await ready(page, site, '讀書手冊');
  await openExport(page, '讀書手冊');
  await expect(exportStatus(page)).toHaveText('檔案準備好了。');
  await expect(downloadButton(page)).toBeHidden();
  expect(await shared(page)).toEqual([]); // 沒有自己開始分享
  await shareButton(page).click();
  await expect(exportStatus(page)).toHaveText('已交給系統分享。');
  const [sent] = await shared(page);
  expect({ ...sent, bytes: undefined }).toEqual({ name: '讀書手冊.zip', type: 'application/zip', keys: ['files'], during: 'click' });
  expectSame(contents(unzip(Buffer.from(sent.bytes))), expected);
});

test('cancelling the share sheet is not an error and the file can be shared again', async ({ page, site }) => {
  await stubShare(page);
  await ready(page, site, '旅行 清單');
  await openExport(page, '旅行 清單');
  await page.evaluate(() => window.__outcomes.push('AbortError'));
  await shareButton(page).click();
  await expect(exportStatus(page)).toHaveText('已取消分享，可以再按一次「分享」。');
  await expect(downloadButton(page)).toBeHidden();
  await shareButton(page).click();
  await expect(exportStatus(page)).toHaveText('已交給系統分享。');
  const sent = await shared(page);
  expect(sent.map(({ name, type, during }) => [name, type, during])).toEqual(Array(2).fill(['旅行 清單.html', 'text/html', 'click']));
});

test('a failed share explains itself and offers a download', async ({ page, site }) => {
  await stubShare(page);
  await ready(page, site, '旅行 清單');
  await openExport(page, '旅行 清單');
  await page.evaluate(() => window.__outcomes.push('NotAllowedError'));
  await shareButton(page).click();
  await expect(exportStatus(page)).toHaveText('無法分享這個檔案。可以改按「下載檔案」，或再試一次「分享」。');
  await expect(shareButton(page)).toBeEnabled();
  expect((await downloaded(page)).name).toBe('旅行 清單.html');
  await expect(exportStatus(page)).toHaveText('已開始下載。');
});

test('a browser without file sharing downloads, and releases the blob address only later', async ({ page, site }) => {
  await stubShare(page, 'none');
  await page.addInitScript(() => {
    window.__revoked = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => { window.__revoked.push(url); revoke(url); };
  });
  await page.clock.install();
  await ready(page, site, '旅行 清單');
  await openExport(page, '旅行 清單');
  await expect(shareButton(page)).toBeHidden();
  await downloaded(page);
  await closeButton(page).click();
  await page.clock.fastForward(10_000);
  expect(await page.evaluate(() => window.__revoked.length)).toBe(0);
  await page.clock.fastForward(60_000);
  expect(await page.evaluate(() => window.__revoked.map((url) => url.slice(0, 5)))).toEqual(['blob:']);
});

test('the share button appears only once the file is ready and preparing can be cancelled', async ({ page, site, google }) => {
  manual(google);
  await stubShare(page);
  await stubReading(page);
  await ready(page, site, '讀書手冊');
  const held = () => page.evaluate(async () => (await navigator.locks.query()).held
    .filter(({ name }) => name.startsWith('note:')).length);

  await page.evaluate(() => window.__hold());
  await openExport(page, '讀書手冊');
  await expect(exportStatus(page)).toHaveText('正在準備檔案…');
  await expect(page.locator('#export-bar')).toBeVisible();
  await expect(dialog(page)).toContainText('匯出後的檔案不受 App 保護');
  await expect(fileName(page)).toHaveText('檔名：讀書手冊.zip');
  await expect(page.locator('#export-size')).toHaveText('大小：約 3.0 MB');
  await expect(shareButton(page)).toBeHidden();
  await expect(downloadButton(page)).toBeHidden();
  await expect(closeButton(page)).toHaveText('取消');
  await expect.poll(held).toBe(1); // 占住正在匯出的版本
  await closeButton(page).click();
  await expect(dialog(page)).toBeHidden();
  await page.evaluate(() => window.__resume());
  await expect.poll(held).toBe(0);
  expect(await shared(page)).toEqual([]);

  await openExport(page, '讀書手冊');
  await expect(shareButton(page)).toBeVisible();
  await expect(page.locator('#export-bar')).toBeHidden();
  await expect(closeButton(page)).toHaveText('關閉');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect.poll(held).toBe(0);
});

test('unsafe and overlong note names become usable file names', async ({ page, site, google }) => {
  const long = `${'很長的名稱'.repeat(7)}ab𠮷𠮷𠮷𠮷𠮷𠮷𠮷𠮷`;
  google.files = [google.files[0]];
  for (const [id, name] of [['bad', 'a<b>:c"d|e?f*g\\h/i\tj. '], ['dots', '...'], ['con', 'con'], ['long', long]]) addNote(google, id, name);
  await stubShare(page, 'no');
  await synced(page, site);
  const expected = [
    ['a<b>:c"d|e?f*g\\h/i\tj. ', 'a_b__c_d_e_f_g_h_i_j'],
    ['...', '筆記'],
    ['con', '_con'],
    // 上限 120 位元組：35 個中文字 105 + ab 2 + 3 個四位元組字 12，第 4 個放不下，不切成一半。
    [long, `${'很長的名稱'.repeat(7)}ab𠮷𠮷𠮷`],
  ];
  const entries = page.locator('#entries .entry.note');
  await expect(entries).toHaveCount(4);
  for (const id of ['bad', 'dots', 'con', 'long']) {
    await page.locator(`#entries .entry.note[data-id="${id}"]`).click();
    await back(page);
  }
  for (const [name, safe] of expected) {
    const id = google.files.find((file) => file.name === name).id;
    await page.locator('#entries li').filter({ has: page.locator(`.entry.note[data-id="${id}"]`) })
      .getByRole('button', { name: /^更多動作/ }).click();
    await page.locator('#menu-export').click();
    await expect.poll(() => fileName(page).textContent()).toBe(`檔名：${safe}.zip`);
    const files = unzip((await downloaded(page)).bytes);
    expect([...files.keys()].sort()).toEqual([`${safe}/index.html`, `${safe}/two.html`]);
    await closeButton(page).click();
  }
});

test('unsafe names inside a note are replaced without colliding, and the dialog says so', async ({ page, site, google }) => {
  google.files = [google.files[0]];
  addNote(google, 'n', '名稱');
  const names = ['a:b.txt', 'a_b.txt', 'a?b.txt', 'CON.txt', 'lpt1', '句點.', '空白 ', 'Same.TXT', 'same.txt', '控\u0001制.txt'];
  google.files.push(...names.map((name, i) => binary(`f${i}`, name, 'n', `內容${i}`)));
  google.files.push(entry('dir', '問?/', 'n'), binary('inner', 'x|y', 'dir', '深'), binary('clash', '問_', 'n', '撞'));
  await stubShare(page, 'no');
  await ready(page, site, '名稱');
  await openExport(page, '名稱');
  const files = contents(unzip((await downloaded(page)).bytes));
  const paths = Object.keys(files);
  expect(paths).toHaveLength(14);
  for (const path of paths) {
    expect(path.startsWith('名稱/')).toBe(true);
    for (const part of path.split('/')) {
      expect(part, path).not.toMatch(/[<>:"\\|?*\u0000-\u001f]|[. ]$|^\.{1,2}$|^$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
    }
  }
  // Windows 與 macOS 不分大小寫。
  expect(new Set(paths.map((path) => path.toLowerCase())).size).toBe(paths.length);
  const text = (path) => files[`名稱/${path}`]?.toString();
  expect(text('a_b.txt')).toBe('內容1'); // 原本就合法的名稱不被擠掉
  expect([text('a_b (2).txt'), text('a_b (3).txt')].sort()).toEqual(['內容0', '內容2']);
  expect([text('_CON.txt'), text('_lpt1'), text('句點_'), text('空白_'), text('控_制.txt')])
    .toEqual(['內容3', '內容4', '內容5', '內容6', '內容9']);
  expect(text('問_')).toBe('撞');
  expect(text('問_ (2)/x_y')).toBe('深');
  await expect(page.locator('#export-renamed')).toContainText('連結可能失效');
});

test('a note that is not downloaded asks to be downloaded first', async ({ page, site, google }) => {
  await synced(page, site);
  const requests = google.requests.length;
  await openExport(page, '旅行 清單');
  await expect(exportStatus(page)).toHaveText('這份筆記還沒下載到這台裝置。請先點開下載，完成後再匯出。');
  for (const button of [shareButton(page), downloadButton(page)]) await expect(button).toBeHidden();
  await expect(page.locator('#export-bar')).toBeHidden();
  await closeButton(page).click();
  await expect(noteState(page, '旅行 清單')).toHaveText('未下載');
  expect(google.requests.length).toBe(requests);
});

test('categories have no export and the reader menu exports the open note', async ({ page, site }) => {
  await stubShare(page, 'no');
  await synced(page, site);
  await inMenu(page, '程式筆記', () => expect(page.locator('#menu-export')).toBeHidden());
  await openNote(page, '旅行 清單');
  await page.getByRole('button', { name: '更多動作', exact: true }).click();
  await page.locator('#menu-export').click();
  await expect(fileName(page)).toHaveText('檔名：旅行 清單.html');
  expect((await downloaded(page)).name).toBe('旅行 清單.html');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#reader iframe')).toBeVisible();
});

test('a sync in another tab does not take away the version being exported', async ({ page, site, google, context }) => {
  addNote(google, 'n', '更新中');
  await stubShare(page, 'no');
  await stubReading(page);
  await ready(page, site, '更新中');
  const [before] = await cacheNames(page, 'note:n:');
  await page.evaluate(() => window.__hold());
  await openExport(page, '更新中');

  google.change('n-two.html', { content: html('<h1>新的第二頁</h1>') });
  const other = await context.newPage();
  await other.goto(site.url);
  await syncButton(other).click();
  await expect(status(other)).toHaveText('同步完成。已更新 1 份筆記。');
  expect(await cacheNames(other, 'note:n:')).toContain(before);

  await page.evaluate(() => window.__resume());
  const files = unzip((await downloaded(page)).bytes);
  expect(files.get('更新中/two.html').data.toString()).toContain('更新中 第二頁');
  await closeButton(page).click();
  await expect.poll(() => cacheNames(page, 'note:n:')).not.toContain(before);
});

test('deleting the copy in another tab stops the export', async ({ page, site, context }) => {
  await stubShare(page);
  await stubReading(page);
  await ready(page, site, '旅行 清單');
  await page.evaluate(() => window.__hold());
  await openExport(page, '旅行 清單');
  const other = await context.newPage();
  await other.goto(site.url);
  await openMore(other, '旅行 清單');
  await other.getByRole('button', { name: '刪除本機副本', exact: true }).click();
  await other.locator('#confirm-delete').click();
  await expect(exportStatus(page)).toHaveText('這份筆記的本機副本已刪除，匯出已中止。');
  await expect(page.locator('#export-bar')).toBeHidden();
  await page.evaluate(() => window.__resume());
  await expect(shareButton(page)).toBeHidden();
  await expect.poll(() => cacheNames(page, 'note:')).toEqual([]);
});

test('signing out and clearing from another tab closes the export', async ({ page, site, context }) => {
  await stubShare(page);
  await ready(page, site, '旅行 清單');
  await openExport(page, '旅行 清單');
  await expect(shareButton(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto(site.url);
  await goTab(other, '設定');
  await other.getByLabel(/同時清除這台裝置上的筆記/).check();
  await other.getByRole('button', { name: '登出', exact: true }).click();
  await other.getByRole('button', { name: '登出並清除', exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(fileName(page)).toHaveText('');
  await expect(page.locator('#export-title')).not.toContainText('旅行');
  await expect.poll(() => cacheNames(page, 'note:')).toEqual([]);
});

/** 改寫裝置上的檔案清單，模擬超出 zip 上限的筆記（真的下載幾 GB 不可行）。 */
const inflate = (page, id, count, size) => page.evaluate(([note, extra, bytes]) => new Promise((resolve) => {
  indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
    const transaction = target.result.transaction('notes', 'readwrite');
    const store = transaction.objectStore('notes');
    const request = store.get(note);
    request.onsuccess = () => {
      const record = request.result;
      for (let i = 0; i < extra; i += 1) record.files[`extra-${i}`] = { size: bytes };
      store.put(record, note);
    };
    transaction.oncomplete = () => { target.result.close(); resolve(); };
  };
}), [id, count, size]);

for (const [title, count, size] of [['too many files', 65535, 0], ['too large', 1, 4 * 1024 ** 3]]) {
  test(`a note with ${title} for a zip is refused with a reason`, async ({ page, site, google }) => {
    addNote(google, 'n', '巨大');
    await stubShare(page);
    await ready(page, site, '巨大');
    await inflate(page, 'n', count, size);
    await openExport(page, '巨大');
    await expect(exportStatus(page)).toHaveText('這份筆記超過 zip 的上限（4 GB 或 65535 個檔案），無法匯出。');
    await expect(shareButton(page)).toBeHidden();
    await expect(downloadButton(page)).toBeHidden();
  });
}

test('a copy with a missing file is not exported partially', async ({ page, site, google }) => {
  addNote(google, 'n', '缺檔');
  await stubShare(page);
  await ready(page, site, '缺檔');
  await page.evaluate(async () => {
    const [name] = (await caches.keys()).filter((key) => key.startsWith('note:n:'));
    const cache = await caches.open(name);
    await cache.delete((await cache.keys()).find((request) => request.url.endsWith('two.html')));
  });
  await openExport(page, '缺檔');
  await expect(exportStatus(page)).toHaveText('這台裝置上的副本不完整，無法匯出。請用「⋯」的「重新下載全部檔案」後再試。');
  await expect(shareButton(page)).toBeHidden();
});
