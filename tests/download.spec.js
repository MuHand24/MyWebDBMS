// 工作單 04：下載並開啟筆記。
import {
  test, expect, back, cacheNames, fastForward, fastForwardUntil, noteFrame, noteHeading, noteState, openNote, persistent,
  pinned, row, status, synced, unpinned,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const message = (page) => page.locator('#download-message');
const progress = (page) => page.locator('#download-progress');
const noteMessage = (page) => page.locator('#note-message');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const gisRequests = (page) => page.evaluate(() => window.gisRequests ?? 0);
const noteCaches = (page) => cacheNames(page, 'note');
const media = (google) => google.requests.filter(({ search }) => search === '?alt=media').length;

const html = (body, title = '標題') => `<!DOCTYPE html><meta charset="utf-8"><title>${title}</title>${body}`;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** 在根資料夾加入資料夾筆記「筆記」。files 是 { 相對路徑: 內容或 entry 的額外屬性 }。 */
function addNote(google, files, { id = 'n', name = '筆記' } = {}) {
  google.files.push(entry(id, `${name}/`, FAKE_ROOT_ID));
  const folders = new Map([['', id]]);
  let count = 0;
  const folder = (dir) => {
    if (!folders.has(dir)) {
      const cut = dir.lastIndexOf('/');
      const key = `${id}-d${folders.size}`;
      google.files.push(entry(key, `${dir.slice(cut + 1)}/`, folder(cut < 0 ? '' : dir.slice(0, cut))));
      folders.set(dir, key);
    }
    return folders.get(dir);
  };
  for (const [file, value] of Object.entries(files)) {
    const cut = file.lastIndexOf('/');
    const extra = typeof value === 'string' || Buffer.isBuffer(value) ? { content: value } : value;
    count += 1;
    google.files.push(entry(`${id}-f${count}`, file.slice(cut + 1), folder(cut < 0 ? '' : file.slice(0, cut)), extra));
  }
}

/** index.html 與另外 count - 1 個檔案。 */
function addManyFiles(google, count, options) {
  const files = { 'index.html': html('<h1>很多檔案</h1>') };
  for (let i = 1; i < count; i += 1) files[`f${i}.txt`] = `內容 ${i}`;
  addNote(google, files, options);
}

/** 可由測試放行的閘門。 */
function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

/** 在筆記的位置抓取一個網址。 */
const get = (page, url) => page.evaluate(async (target) => {
  const response = await fetch(`viewer/n/${target}`);
  return {
    status: response.status,
    text: await response.text(),
    url: response.url.split('/viewer/n/')[1],
    type: response.headers.get('content-type'),
    csp: response.headers.get('content-security-policy'),
    nosniff: response.headers.get('x-content-type-options'),
    cache: response.headers.get('cache-control'),
  };
}, url);

test('a folder note shows progress, opens itself and lets pages link to each other', async ({ page, site, google }) => {
  addNote(google, {
    'index.html': html('<link rel="stylesheet" href="css/a.css"><h1>第一頁</h1><img src="img/dot.png" alt="圖">'
      + '<a href="pages/two.html">下一頁</a><p id="from-js"></p><script src="js/a.js"></script>', '第一頁'),
    'css/a.css': { content: 'h1 { color: rgb(1, 2, 3); }', mimeType: 'text/css' },
    'js/a.js': { content: "document.getElementById('from-js').textContent = 'JS 正常';", mimeType: 'text/javascript' },
    'img/dot.png': { content: PNG, mimeType: 'image/png' },
    'pages/two.html': html('<h1>第二頁</h1><a href="../">回首頁</a>', '第二頁'),
  });
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'n-f5' ? held.promise : null);
  await synced(page, site);
  await expect(noteState(page, '筆記')).toHaveText('未下載');

  await row(page, '筆記').click();
  await expect(progress(page)).toContainText('已完成 4 / 5 個檔案');
  await expect(progress(page)).toContainText(' B');
  await expect(button(page, '取消下載')).toBeVisible();
  await expect(page.locator('#reader iframe')).toHaveCount(0);
  held.release();

  const heading = noteHeading(page);
  await expect(heading).toHaveText('第一頁');
  await expect(heading).toHaveCSS('color', 'rgb(1, 2, 3)');
  await expect(noteFrame(page).locator('#from-js')).toHaveText('JS 正常');
  await expect.poll(() => noteFrame(page).locator('img').evaluate((image) => image.naturalWidth)).toBe(1);
  await noteFrame(page).getByRole('link', { name: '下一頁' }).click();
  await expect(heading).toHaveText('第二頁');
  await expect(page.locator('#reader-title')).toHaveText('第二頁');
  await noteFrame(page).getByRole('link', { name: '回首頁' }).click();
  await expect(heading).toHaveText('第一頁');
  await back(page);
  await expect(noteState(page, '筆記')).toHaveText('已下載');
  await expect(row(page, '旅行 清單').locator('.state')).toHaveText('未下載');
});

test('a single file note opens as index.html and later opens without google', async ({ page, site, google }) => {
  google.files.find((file) => file.id === 'trip').content = html('<h1>旅行</h1>', '旅行');
  await synced(page, site);
  await openNote(page, '旅行 清單');
  await expect(noteHeading(page)).toHaveText('旅行');
  await expect(page.locator('#reader iframe')).toHaveAttribute('src', pinned('trip'));
  await back(page);

  // 重新載入後沒有 token：開啟不登入，也不發出任何請求。
  await page.reload();
  await expect(noteState(page, '旅行 清單')).toHaveText('已下載');
  google.requests.length = 0;
  await openNote(page, '旅行 清單');
  await expect(noteHeading(page)).toHaveText('旅行');
  expect(google.requests).toEqual([]);
  expect(await gisRequests(page)).toBe(0);
});

test('tapping a note without a token signs in from that click and continues', async ({ page, site, google }) => {
  await synced(page, site);
  await page.reload();
  await expect(button(page, '同步')).toBeEnabled();
  expect(await gisRequests(page)).toBe(0);
  await openNote(page, '旅行 清單'); // 假 GIS 只接受點擊事件內同步發出的要求
  expect(await gisRequests(page)).toBe(1);
});

test('a closed login window is explained and can be retried', async ({ page, site }) => {
  await synced(page, site);
  await page.reload();
  await expect(button(page, '同步')).toBeEnabled();
  await page.evaluate(() => { window.fakePopupError = 'popup_closed'; });
  await row(page, '旅行 清單').click();
  await expect(page.locator('#auth-status')).toContainText('登入視窗已關閉');
  await expect(message(page)).toContainText('需要登入');
  await page.evaluate(() => { window.fakePopupError = null; });
  await button(page, '重新授權').click();
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
});

test('paths with special characters, directories and query strings', async ({ page, site, google }) => {
  addNote(google, {
    'index.html': html('<h1>首頁</h1>'),
    '子 資料夾/中文 #1 100% 好?.txt': '特殊',
    // Drive 給的名稱是分解形式（NFD），連結用組合形式。
    ['café.txt'.normalize('NFD')]: '咖啡',
    'sub/index.html': html('<h1>子目錄</h1>'),
    'a+b & c=d;e.txt': '符號',
  });
  await synced(page, site);
  await openNote(page, '筆記');
  await expect(noteHeading(page)).toHaveText('首頁');

  const special = `${encodeURIComponent('子 資料夾')}/${encodeURIComponent('中文 #1 100% 好?.txt')}`;
  expect((await get(page, special)).text).toBe('特殊');
  expect((await get(page, `${special}?v=2&x=%E4%B8%AD#part`)).text).toBe('特殊');
  expect((await get(page, '子 資料夾/中文 %231 100%25 好%3F.txt')).text).toBe('特殊');
  expect((await get(page, encodeURIComponent('café.txt'.normalize('NFC')))).text).toBe('咖啡');
  expect((await get(page, encodeURIComponent('café.txt'.normalize('NFD')))).text).toBe('咖啡');
  expect((await get(page, 'a+b%20&%20c=d;e.txt')).text).toBe('符號');
  expect((await get(page, 'sub/?q=1')).text).toContain('子目錄');

  const redirected = await get(page, 'sub?q=1&r=%E4%B8%AD');
  expect(redirected.url).toBe('sub/?q=1&r=%E4%B8%AD');
  expect(redirected.text).toContain('子目錄');

  for (const bad of ['%E4%B8.txt', '%zz', 'sub%2Findex.html', 'sub//index.html', 'nope/']) {
    const response = await get(page, bad);
    expect(response.status, bad).toBe(404);
    expect(response.text, bad).toContain('找不到這個頁面或檔案');
  }

  // 在框架裡直接走目錄網址，相對連結以目錄為基準。
  await page.locator('#reader iframe').evaluate((frame) => {
    frame.src = new URL('sub?from=nav', frame.contentWindow.location.href).href;
  });
  await expect(noteHeading(page)).toHaveText('子目錄');
  expect(unpinned(await noteFrame(page).locator('body').evaluate(() => window.location.href)))
    .toBe(`${site.url}viewer/n/sub/?from=nav`);
});

test('responses carry the MIME type, note CSP and no-cache headers', async ({ page, site, google }) => {
  const types = {
    html: 'text/html; charset=utf-8',
    HTM: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    csv: 'text/csv; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    wasm: 'application/wasm',
  };
  const files = { 'index.html': html('<h1>型別</h1>') };
  for (const extension of Object.keys(types)) files[`a.${extension}`] = { content: 'x', mimeType: 'application/x-from-drive' };
  files['unknown.xyz'] = { content: 'x', mimeType: 'application/x-from-drive' };
  files['noextension'] = { content: 'x', mimeType: 'application/x-from-drive' };
  files['a.constructor'] = { content: 'x', mimeType: 'application/x-from-drive' };
  addNote(google, files);
  await synced(page, site);
  await openNote(page, '筆記');

  const expected = Object.entries(types).map(([extension, type]) => [`a.${extension}`, type])
    .concat([['unknown.xyz'], ['noextension'], ['a.constructor']].map(([name]) => [name, 'application/x-from-drive']));
  for (const [name, type] of expected) {
    const response = await get(page, name);
    expect(response.type, name).toBe(type);
    expect(response.csp, name).toContain("default-src 'none'");
    expect(response.csp, name).toContain(`connect-src ${site.url}viewer/n/ data: blob:`);
    expect([response.nosniff, response.cache], name).toEqual(['nosniff', 'no-store']);
  }
});

test('unusable items are skipped with warnings and the newest duplicate wins', async ({ page, site, google }) => {
  addNote(google, {
    'index.html': html('<h1>首頁</h1>'),
    '.DS_Store': 'junk',
    'sub/Thumbs.db': 'junk',
    'doc': { mimeType: 'application/vnd.google-apps.document' },
    'link.html': { mimeType: 'application/vnd.google-apps.shortcut' },
  });
  google.files.push(
    entry('slash', 'a-b.txt', 'n', { name: 'a/b.txt' }),
    entry('dot', '.', 'n'),
    entry('dots', 'x', 'n', { name: '..' }),
    entry('dots-folder', 'x/', 'n', { name: '..' }),
    entry('escape', 'escape.html', 'dots-folder'),
    entry('new', '重複.txt', 'n', { content: '新的', modifiedTime: '2026-06-01T00:00:00.000Z' }),
    entry('old', '重複.txt', 'n', { content: '舊的', modifiedTime: '2025-01-01T00:00:00.000Z' }),
  );
  await synced(page, site);
  await openNote(page, '筆記');
  await expect(noteHeading(page)).toHaveText('首頁');

  const warnings = page.locator('#reader-warnings');
  await expect(warnings.locator('summary')).toHaveText('下載時有 7 項警告');
  await warnings.locator('summary').click();
  for (const text of ['「doc」是 Google 文件', '「link.html」是捷徑', '「a/b.txt」的名稱', '「.」的名稱', '「..」的名稱', '同名檔案「重複.txt」']) {
    await expect(warnings.locator('li').filter({ hasText: text }).first()).toBeVisible();
  }
  await expect(warnings).not.toContainText('DS_Store');
  await expect(warnings).not.toContainText('Thumbs');
  expect((await get(page, '%E9%87%8D%E8%A4%87.txt')).text).toBe('新的');
  expect(google.attempts.has('old')).toBe(false);
  expect(google.listed()).not.toContain('dots-folder');
});

test('metadata and file downloads together use at most five requests', async ({ page, site, google }) => {
  const files = { 'index.html': html('<h1>並行</h1>') };
  for (let i = 0; i < 8; i += 1) files[`d${i}/f.txt`] = 'x';
  for (let i = 0; i < 10; i += 1) files[`f${i}.txt`] = 'x';
  addNote(google, files);
  await synced(page, site);
  const listing = gate();
  const content = gate();
  google.delay = ({ kind, id }) => {
    if (kind === 'list' && id !== 'n') return listing.promise;
    return kind === 'media' ? content.promise : null;
  };
  google.maxActive = 0;
  await row(page, '筆記').click();
  await expect.poll(() => google.active).toBe(5);
  listing.release();
  await expect.poll(() => [google.attempts.size, google.active]).toEqual([5, 5]);
  content.release();
  await expect(noteHeading(page)).toHaveText('並行');
  expect(google.maxActive).toBe(5);
  expect(google.attempts.size).toBe(19);
});

for (const [label, fault] of [
  ['429', 429],
  ['503', 503],
  ['500', 500],
  ['403 rate limit', { status: 403, reason: 'rateLimitExceeded' }],
  ['403 user rate limit', { status: 403, reason: 'userRateLimitExceeded' }],
  ['a dropped connection', 'drop'],
  ['a short response', 'short'],
]) {
  test(`a temporary problem is retried: ${label}`, async ({ page, site, google }) => {
    addManyFiles(google, 3);
    await page.clock.install();
    await synced(page, site);
    google.fault = ({ kind, id, attempt }) => (kind === 'media' && id === 'n-f2' && attempt <= 2 ? fault : null);
    await row(page, '筆記').click();
    await fastForward(page, () => page.locator('#reader iframe').count(), (poll) => poll.toBe(1));
    expect(google.attempts.get('n-f2')).toBe(3);
    expect(google.attempts.get('n-f1')).toBe(1);
  });
}

test('retries wait longer each time and honour Retry-After', async ({ page, site, google }) => {
  addManyFiles(google, 2);
  await page.clock.install();
  await synced(page, site);
  google.fault = ({ kind, id, attempt }) => {
    if (kind !== 'media' || id !== 'n-f2') return null;
    return attempt === 1 ? { status: 429, headers: { 'Retry-After': '12' } } : null;
  };
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await row(page, '筆記').click();
  await page.clock.runFor(100);
  await expect.poll(() => google.attempts.get('n-f2')).toBe(1);
  await expect.poll(() => google.active).toBe(0);
  await page.waitForTimeout(100); // 讓回應抵達頁面
  await page.clock.runFor(11_000);
  expect(google.attempts.get('n-f2')).toBe(1);
  await page.clock.runFor(2_000);
  await expect.poll(() => google.attempts.get('n-f2')).toBe(2);
});

test('a persistent failure stops after four tries, leaves nothing and can be retried', async ({ page, site, google }) => {
  addManyFiles(google, 4);
  await page.clock.install();
  await synced(page, site);
  google.fault = ({ id }) => (id === 'n-f3' ? 503 : null);
  await row(page, '筆記').click();
  await fastForwardUntil(page, message(page), 'HTTP 503');
  await expect(message(page)).toContainText('檔案：f2.txt');
  expect(google.attempts.get('n-f3')).toBe(4);
  expect(await noteCaches(page)).toEqual([]);
  await button(page, '返回清單').click();
  await expect(noteState(page, '筆記')).toHaveText('未下載');

  google.fault = () => null;
  await row(page, '筆記').click(); // 再點一次就重試
  await expect(noteHeading(page)).toHaveText('很多檔案');
});

for (const [label, fault, text] of [
  ['404', 404, '雲端找不到'],
  ['403', 403, '拒絕下載'],
  ['400', 400, 'HTTP 400'],
]) {
  test(`a permanent error is not retried: ${label}`, async ({ page, site, google }) => {
    addManyFiles(google, 2);
    google.fault = ({ id }) => (id === 'n-f2' ? fault : null);
    await synced(page, site);
    await row(page, '筆記').click();
    await expect(message(page)).toContainText(text);
    await expect(button(page, '重試')).toBeVisible();
    expect(google.attempts.get('n-f2')).toBe(1);
    expect(await noteCaches(page)).toEqual([]);
  });
}

test('a size that does not match Drive never becomes openable', async ({ page, site, google }) => {
  addNote(google, { 'index.html': html('<h1>x</h1>'), 'big.txt': { content: 'short', size: 9999 } });
  await page.clock.install();
  await synced(page, site);
  await row(page, '筆記').click();
  await fastForwardUntil(page, message(page), '大小與 Drive 不一致');
  expect(await noteCaches(page)).toEqual([]);
  await page.reload();
  await expect(noteState(page, '筆記')).toHaveText('未下載');
});

test('a download that receives nothing times out', async ({ page, site, google }) => {
  addManyFiles(google, 2);
  await page.clock.install();
  await synced(page, site);
  google.fault = ({ id }) => (id === 'n-f2' ? 'hang' : null);
  await row(page, '筆記').click();
  await expect.poll(() => google.attempts.get('n-f2')).toBe(1);
  await fastForwardUntil(page, message(page), '太久沒有收到資料');
  expect(google.attempts.get('n-f2')).toBe(2);
  expect(await noteCaches(page)).toEqual([]);
});

test('a slow file that keeps sending data is not cut off', async ({ page, site, google }) => {
  addNote(google, { 'index.html': { content: html('<h1>慢慢來</h1>') } });
  let send;
  google.fault = ({ kind }) => (kind === 'media' ? {
    stream(response, content) {
      let sent = 0;
      send = () => {
        const next = Math.min(sent + 10, content.length);
        const chunk = content.subarray(sent, next);
        sent = next;
        if (next === content.length) response.end(chunk);
        else response.write(chunk);
        return sent;
      };
      send();
    },
  } : null);
  await page.clock.install();
  await synced(page, site);
  await row(page, '筆記').click();
  await expect(progress(page)).toContainText('10 B /');
  // 每隔 15 秒才來一段，總時間遠超過 20 秒。
  for (let received = 20; received <= 60; received += 10) {
    await page.clock.fastForward(15_000);
    send();
    await expect(progress(page)).toContainText(`${received} B /`);
  }
  let sent = 0;
  while (sent < Buffer.byteLength(google.files.find((file) => file.id === 'n-f1').content)) sent = send();
  await expect(noteHeading(page)).toHaveText('慢慢來');
  expect(google.attempts.get('n-f1')).toBe(1);
});

test('cancelling removes the partial download', async ({ page, site, google }) => {
  addManyFiles(google, 3);
  google.fault = ({ id }) => (id === 'n-f3' ? 'hang' : null);
  await synced(page, site);
  await row(page, '筆記').click();
  await expect(progress(page)).toContainText('已完成 2 / 3');
  expect(await noteCaches(page)).toHaveLength(1);
  await button(page, '取消下載').click();
  await expect(noteState(page, '筆記')).toHaveText('未下載');
  await expect.poll(() => noteCaches(page)).toEqual([]);
});

test('a full device is explained and other notes stay usable', async ({ page, site, google }) => {
  addManyFiles(google, 3);
  await page.addInitScript(() => {
    const original = Cache.prototype.put;
    Cache.prototype.put = function put(request, response) {
      if (window.deviceFull && String(request).includes('/viewer/')) {
        return Promise.reject(new DOMException('full', 'QuotaExceededError'));
      }
      return original.call(this, request, response);
    };
  });
  await synced(page, site);
  await openNote(page, '旅行 清單');
  await back(page);
  const before = await noteCaches(page);
  await page.evaluate(() => { window.deviceFull = true; });
  await row(page, '筆記').click();
  await expect(message(page)).toContainText('裝置空間不足');
  expect(await noteCaches(page)).toEqual(before);
  await button(page, '返回清單').click();
  await openNote(page, '旅行 清單');
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
});

test('401 during a download asks to sign in and resumes without refetching', async ({ page, site, google }) => {
  addManyFiles(google, 8);
  await synced(page, site);
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'n-f8' ? held.promise : null);
  google.fault = ({ id }) => (id === 'n-f8' ? 401 : null);
  await row(page, '筆記').click();
  await expect(progress(page)).toContainText('已完成 7 / 8');
  held.release();
  await expect(message(page)).toContainText('授權已失效');
  await button(page, '返回清單').click();
  await expect(noteState(page, '筆記')).toHaveText('已暫停');
  await row(page, '旅行 清單').waitFor();

  google.fault = () => null;
  await row(page, '筆記').click(); // 點擊本身就重新登入
  await expect(noteHeading(page)).toHaveText('很多檔案');
  for (let i = 1; i <= 7; i += 1) expect(google.attempts.get(`n-f${i}`), `n-f${i}`).toBe(1);
  expect(google.attempts.get('n-f8')).toBe(2);
  expect(await noteCaches(page)).toHaveLength(1);
});

test('the reauthorize button resumes a paused download', async ({ page, site, google }) => {
  addManyFiles(google, 2);
  google.fault = ({ id }) => (id === 'n-f2' ? 401 : null);
  await synced(page, site);
  await row(page, '筆記').click();
  await expect(message(page)).toContainText('授權已失效');
  google.fault = () => null;
  await button(page, '重新授權').click();
  await expect(noteHeading(page)).toHaveText('很多檔案');
  expect(await gisRequests(page)).toBe(2);
});

test('leaving the waiting screen prevents a surprise jump', async ({ page, site, google }) => {
  addManyFiles(google, 2);
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'n-f2' ? held.promise : null);
  await synced(page, site);
  await row(page, '筆記').click();
  await button(page, '返回清單').click();
  await expect(noteState(page, '筆記')).toHaveText('下載中');
  await row(page, '筆記').click(); // 回到等待畫面，不重新下載
  await expect(progress(page)).toContainText('已完成 1 / 2');
  await button(page, '返回清單').click();
  held.release();
  await expect(noteMessage(page)).toHaveText('「筆記」下載完成。');
  await expect(noteState(page, '筆記')).toHaveText('已下載');
  await expect(page.locator('#reader iframe')).toHaveCount(0);
  expect(google.attempts.get('n-f1')).toBe(1);
});

test('an undownloaded note explains that it needs the network', async ({ page, context, site, google }) => {
  await synced(page, site);
  await page.reload();
  await expect(button(page, '同步')).toBeEnabled();
  await context.setOffline(true);
  google.requests.length = 0;
  await row(page, '旅行 清單').click();
  await expect(message(page)).toContainText('需要網路');
  expect(await gisRequests(page)).toBe(0);
  expect(google.requests).toEqual([]);
  await context.setOffline(false);
  await button(page, '重試').click();
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
});

test('a note that lost its index.html or went to the trash is explained', async ({ page, site, google }) => {
  addNote(google, { 'index.html': html('<h1>x</h1>') });
  await synced(page, site);
  google.files.find((file) => file.id === 'n-f1').trashed = true;
  await row(page, '筆記').click();
  await expect(message(page)).toContainText('已沒有 index.html');
  await button(page, '返回清單').click();
  google.files.find((file) => file.id === 'trip').trashed = true;
  await row(page, '旅行 清單').click();
  await expect(message(page)).toContainText('垃圾桶');
  expect(await noteCaches(page)).toEqual([]);
});

test('startup removes leftovers but not what another tab is downloading', async ({ context, page, site, google }) => {
  addManyFiles(google, 2);
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'n-f2' ? held.promise : null);
  await synced(page, site);
  await openNote(page, '旅行 清單');
  await back(page);
  await page.evaluate(async () => {
    await caches.open(`note:gone:${Date.now()}:leftover`);
    await caches.open('note-sample');
  });
  await row(page, '筆記').click();
  await expect(progress(page)).toContainText('已完成 1 / 2');
  const downloading = (await noteCaches(page)).find((name) => name.startsWith('note:n:'));

  const other = await context.newPage();
  await other.goto(site.url);
  await expect.poll(async () => (await noteCaches(other)).filter((name) => !name.startsWith('note:n:')).length).toBe(1);
  expect((await noteCaches(other)).find((name) => name.startsWith('note:trip:'))).toBeTruthy();
  expect(await noteCaches(other)).toContain(downloading);
  held.release();
  await expect(noteHeading(page)).toHaveText('很多檔案');
});

test('without Web Locks only old leftovers are removed', async ({ page, site }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));
  await synced(page, site);
  const [old, recent] = await page.evaluate(async () => {
    const names = [`note:gone:${Date.now() - 48 * 3600 * 1000}:a`, `note:gone:${Date.now()}:b`];
    for (const name of names) await caches.open(name);
    return names;
  });
  await page.reload();
  await expect.poll(() => noteCaches(page)).not.toContain(old);
  expect(await noteCaches(page)).toContain(recent);
  await openNote(page, '旅行 清單');
});

test('a copy the system evicted is downloaded again', async ({ page, site }) => {
  await synced(page, site);
  await openNote(page, '旅行 清單');
  await back(page);
  await page.evaluate(async () => {
    for (const name of await caches.keys()) if (name.startsWith('note:')) await caches.delete(name);
  });
  await row(page, '旅行 清單').click();
  await expect(noteMessage(page)).toContainText('本機副本已遺失');
  await expect(noteState(page, '旅行 清單')).toHaveText('未下載');
  await openNote(page, '旅行 清單');
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
});

test('opening waits until the service worker controls the page', async ({ page, site }) => {
  const held = gate();
  // 只有安裝中的 Service Worker 會抓這個檔案：讓頁面在下載完成時仍未受控制。
  site.delay = (name) => (name === 'icons/icon-512.png' ? held.promise : null);
  await synced(page, site);
  await row(page, '旅行 清單').click();
  await expect(noteState(page, '旅行 清單')).toHaveText('已下載');
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(false);
  await expect(page.locator('#reader iframe')).toHaveCount(0);
  held.release();
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
});

test('a note opens after the registration was lost', async ({ playwright, browserName, site }) => {
  await persistent({ playwright, browserName }, async (launch) => {
    const page = await launch();
    await synced(page, site);
    await openNote(page, '旅行 清單');
    await back(page);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).unregister());
    await page.reload();
    await openNote(page, '旅行 清單');
    await expect(noteHeading(page)).toHaveText('旅行 清單.html');
  });
});

test('the service worker does not hang when device storage does not answer', async ({ page, site }) => {
  site.changes['sw.js'] = (body) => `IDBFactory.prototype.open = () => ({});\n${body}`;
  await synced(page, site);
  await openNote(page, '旅行 清單');
  // 閱讀器固定版本，不必讀取紀錄；沒有版本的網址要查紀錄，查不到時放棄並說明。
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
  const response = await page.evaluate(async () => {
    const result = await fetch('viewer/trip/');
    return { status: result.status, text: await result.text() };
  });
  expect(response.status).toBe(503);
  expect(response.text).toContain('裝置儲存沒有回應');
});

test('the upgraded database keeps the folder and catalog even if another tab blocks it', async ({ context, page, site }) => {
  // 另一個分頁占住版本 1，且收到 versionchange 也不關閉。
  const holder = await context.newPage();
  await holder.goto(`${site.url}manifest.webmanifest`);
  await holder.evaluate((rootId) => new Promise((resolve) => {
    const open = indexedDB.open('mywebdbms', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('settings');
    open.onsuccess = () => {
      window.held = open.result;
      const transaction = window.held.transaction('settings', 'readwrite');
      const store = transaction.objectStore('settings');
      store.put(rootId, 'folderId');
      store.put({
        rootId,
        rootName: '舊目錄',
        syncedAt: 0,
        categories: new Map([[rootId, { entries: [{ id: 'trip', name: '舊筆記.html', type: 'file-note' }], duplicates: [] }]]),
      }, 'catalog');
      transaction.oncomplete = resolve;
    };
  }), FAKE_ROOT_ID);

  await page.clock.install();
  await page.goto(site.url);
  await expect(page.locator('#storage-status')).toContainText('請關閉其他');
  await page.clock.fastForward(10_000);
  await expect(page.locator('#setup')).toBeHidden(); // 不要求重新設定

  await holder.evaluate(() => window.held.close());
  await expect(page.locator('#entries .name')).toHaveText(['舊筆記']);
  await expect(page.locator('#storage-status')).toBeEmpty();
});

test('the token is not stored with a downloaded note', async ({ page, site }) => {
  await synced(page, site);
  await openNote(page, '旅行 清單');
  const stored = await page.evaluate(async () => {
    const done = (request) => new Promise((resolve) => { request.onsuccess = () => resolve(request.result); });
    const database = await done(indexedDB.open('mywebdbms'));
    const records = await done(database.transaction('notes').objectStore('notes').getAll());
    database.close();
    const text = [JSON.stringify(records)];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        text.push(request.url, JSON.stringify([...response.headers]), await response.text());
      }
    }
    return { records, text: text.join('\n') };
  });
  expect(stored.text).not.toContain('fake-access-token');
  const [record] = stored.records;
  expect(record).toMatchObject({ id: 'trip', name: '旅行 清單.html', type: 'file-note', warnings: [] });
  expect(record.size).toBeGreaterThan(0);
  expect(record.syncedAt).toBeGreaterThan(0);
  expect(record.files['index.html']).toMatchObject({ fileId: 'trip', size: record.size });
  expect(record.files['index.html'].md5Checksum).toMatch(/^[0-9a-f]{32}$/);
  expect(record.files['index.html'].modifiedTime).toBe('2026-01-01T00:00:00.000Z');
});

test('downloaded notes open offline with nested pages', async ({ playwright, browserName, site, google }) => {
  addNote(google, {
    'index.html': html('<h1>首頁</h1><a href="%E9%A0%81%20%E9%9D%A2/%E4%BA%8C.html">二</a>'),
    '頁 面/二.html': html('<h1>第二頁</h1>'),
  });
  await persistent({ playwright, browserName }, async (launch) => {
    const page = await launch();
    await synced(page, site);
    await openNote(page, '筆記');
    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await openNote(offline, '筆記');
    await noteFrame(offline).getByRole('link', { name: '二' }).click();
    await expect(noteHeading(offline)).toHaveText('第二頁');
  });
});
