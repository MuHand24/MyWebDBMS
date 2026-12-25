// 工作單 06：同步有變動的檔案。
import {
  test, expect, back, cacheNames, fastForwardUntil, noteFrame, noteHeading, noteState, openNote, persistent, row,
  status, synced, syncButton,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const html = (body) => `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${body}`;
const page1 = (version) => html(`<link rel="stylesheet" href="a.css"><h1>首頁 ${version}</h1><a href="two.html">下一頁</a>`);
const page2 = (version) => html(`<h1>第二頁 ${version}</h1><a href="./">回首頁</a><div style="height:3000px"></div>`);

const noteCaches = (page) => cacheNames(page, 'note:');
const summary = (page) => page.locator('#synced-at');
const failures = (page) => page.locator('#sync-failures li');
const update = (page) => page.locator('#reader-update');
const readerSync = (page) => page.locator('#reader-sync');
const readerReload = (page) => page.locator('#reader-reload');
const reauth = (page) => page.getByRole('button', { name: '重新授權', exact: true });
const gisRequests = (page) => page.evaluate(() => window.gisRequests ?? 0);
const noLocks = (page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));

/** 可由測試放行的閘門。 */
function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

/** 資料夾筆記：index.html、two.html、a.css。檔案 ID 是「筆記ID-檔名」。 */
function addNote(google, id = 'n', name = '筆記', extra = {}) {
  google.files.push(entry(id, `${name}/`, FAKE_ROOT_ID));
  const files = {
    'index.html': page1('舊'),
    'two.html': page2('舊'),
    'a.css': 'h1 { color: rgb(1, 1, 1); }',
    ...extra,
  };
  for (const [file, content] of Object.entries(files)) {
    google.files.push(entry(`${id}-${file}`, file, id, {
      content, mimeType: file.endsWith('.css') ? 'text/css' : 'text/html',
    }));
  }
}

/** 同步目錄並下載指定的筆記，清單停在畫面上。 */
async function downloaded(page, site, names = ['筆記']) {
  await synced(page, site);
  for (const name of names) {
    await openNote(page, name);
    await back(page);
    await expect(noteState(page, name)).toHaveText('已下載');
  }
}

async function sync(page, expected = /^同步完成。/) {
  await syncButton(page).click();
  await expect(status(page)).toHaveText(expected);
  await expect(syncButton(page)).toBeEnabled();
}

/** 目前版本裡某個路徑的內容；null 代表沒有。 */
const stored = (page, path, id = 'n') => page.evaluate(async (url) => {
  const response = await fetch(url);
  return response.ok ? response.text() : null;
}, `viewer/${id}/${path}`);

/** 在閱讀中的頁面抓一個相對網址（代表之後才載入的資源）。 */
const fromNote = (page, path) => noteFrame(page).locator(':root')
  .evaluate(async (root, url) => (await fetch(url)).text(), path);

test('sync updates the catalog and downloads only what changed, adds and removes included', async ({ page, site, google }) => {
  addNote(google);
  await page.clock.setFixedTime(new Date('2026-03-01T08:00:00'));
  await downloaded(page, site);
  const first = await summary(page).textContent();
  const [before] = await noteCaches(page);

  google.change('n-a.css', { content: 'h1 { color: rgb(2, 2, 2); }' });
  google.remove('n-two.html');
  google.files.push(
    entry('n-new', 'new.txt', 'n', { content: '新增' }),
    entry('later', '新單檔.html', FAKE_ROOT_ID),
  );
  google.requests.length = 0;
  await page.clock.setFixedTime(new Date('2026-03-02T09:30:00'));
  await sync(page, '同步完成。已更新 1 份筆記。');

  expect(google.fetched()).toEqual(['n-a.css', 'n-new']); // 目錄更新，但沒下載過的不抓
  await expect(noteState(page, '新單檔')).toHaveText('未下載');
  await expect(noteState(page, '筆記')).toHaveText('已下載');
  await expect(summary(page)).not.toHaveText(first);
  await expect(summary(page)).not.toContainText('（');
  expect(await stored(page, 'a.css')).toContain('rgb(2, 2, 2)');
  expect(await stored(page, 'new.txt')).toBe('新增');
  expect(await stored(page, 'two.html')).toBeNull();
  expect(await stored(page, '')).toContain('首頁 舊');
  const after = await noteCaches(page);
  expect(after).toHaveLength(1);
  expect(after).not.toContain(before);

  // 完全沒有變動：不建立新版本，只更新同步時間。
  google.requests.length = 0;
  await page.clock.setFixedTime(new Date('2026-03-03T10:00:00'));
  await sync(page, '同步完成。');
  expect(google.fetched()).toEqual([]);
  expect(await noteCaches(page)).toEqual(after);
});

test('renamed, moved and re-uploaded files with the same content are not downloaded', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  google.files.push(entry('n-sub', 'sub/', 'n'));
  google.change('n-two.html', { name: '2.html', parents: ['n-sub'] });
  google.remove('n-a.css');
  google.files.push(entry('again', 'b.css', 'n', { content: 'h1 { color: rgb(1, 1, 1); }', mimeType: 'text/css' }));
  google.requests.length = 0;
  await sync(page);
  expect(google.fetched()).toEqual([]);
  expect(await stored(page, 'sub/2.html')).toContain('第二頁 舊');
  expect(await stored(page, 'b.css')).toContain('rgb(1, 1, 1)');
  expect(await stored(page, 'two.html')).toBeNull();
  expect(await stored(page, 'a.css')).toBeNull();
});

test('without an MD5 the modified time and size decide', async ({ page, site, google }) => {
  addNote(google);
  for (const file of google.files) if (file.id.startsWith('n-')) file.noMd5 = true;
  await downloaded(page, site);
  google.requests.length = 0;
  await sync(page);
  expect(google.fetched()).toEqual([]);

  google.change('n-two.html', {}); // 內容相同，只有修改時間變了
  google.change('n-a.css', { name: 'b.css', modifiedTime: '2026-01-01T00:00:00.000Z' }); // 只改名
  await sync(page);
  expect(google.fetched()).toEqual(['n-two.html']);
  expect(await stored(page, 'b.css')).toContain('rgb(1, 1, 1)');
});

test('a note renamed or moved in the cloud is the same note; a removed one is kept', async ({ page, site, google }) => {
  addNote(google);
  addNote(google, 'm', '另一份');
  await downloaded(page, site, ['筆記', '另一份']);
  google.change('n', { name: '改名', parents: ['code'] });
  google.remove('m');
  google.requests.length = 0;
  await sync(page, '同步完成。');
  expect(google.fetched()).toEqual([]);
  await expect(failures(page)).toHaveCount(0);
  expect(google.listed()).not.toContain('m');
  // 本機副本仍在，也仍可閱讀。
  expect(await noteCaches(page)).toHaveLength(2);
  expect(await stored(page, '', 'm')).toContain('首頁 舊');
  await page.locator('#entries').getByRole('button', { name: '程式筆記' }).click();
  await expect(noteState(page, '改名')).toHaveText('已下載');
});

test('a failed catalog scan leaves every note alone', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  google.change('n-a.css', { content: 'h1 {}' });
  google.fault = ({ kind, id }) => (kind === 'list' && id === 'code' ? 404 : null);
  google.requests.length = 0;
  await sync(page, /原有的目錄保持不變/);
  expect(google.fetched()).toEqual([]);
  expect(await stored(page, 'a.css')).toContain('rgb(1, 1, 1)');
});

for (const [label, arrange, reason] of [
  ['a connection that drops', (google) => { google.fault = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? 'drop' : null); }, '網路中斷'],
  ['a short file', (google) => { google.fault = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? 'short' : null); }, '大小與 Drive 不一致'],
  ['a missing file', (google) => { google.fault = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? 404 : null); }, '雲端找不到'],
  ['a full device', (google, page) => page.evaluate(() => { window.deviceFull = true; }), '裝置空間不足'],
]) {
  test(`a failed update keeps the old version, is marked and others continue: ${label}`, async ({ page, site, google }) => {
    await page.addInitScript(() => {
      const put = Cache.prototype.put;
      Cache.prototype.put = function full(request, response) {
        if (window.deviceFull && String(request).includes('/viewer/n/')) {
          return Promise.reject(new DOMException('full', 'QuotaExceededError'));
        }
        return put.call(this, request, response);
      };
    });
    addNote(google);
    addNote(google, 'm', '另一份');
    await page.clock.install();
    await downloaded(page, site, ['筆記', '另一份']);
    const before = (await noteCaches(page)).find((name) => name.startsWith('note:n:'));
    for (const id of ['n', 'm']) {
      google.change(`${id}-index.html`, { content: page1('新') });
      google.change(`${id}-two.html`, { content: page2('新') });
    }
    await arrange(google, page);
    await syncButton(page).click();
    await fastForwardUntil(page, status(page), '1 份筆記更新失敗');
    await expect(failures(page)).toHaveCount(1);
    await expect(failures(page)).toContainText('筆記：');
    await expect(failures(page)).toContainText(reason);
    await expect(summary(page)).toContainText('1 份筆記沒有更新成功');
    await expect(noteState(page, '筆記')).toHaveText('有更新');
    await expect(noteState(page, '另一份')).toHaveText('已下載');
    expect(await stored(page, '', 'm')).toContain('首頁 新');
    // 舊版完整，未完成的版本已清除。
    expect(await stored(page, '')).toContain('首頁 舊');
    expect(await stored(page, 'two.html')).toContain('第二頁 舊');
    const after = await noteCaches(page);
    expect(after).toHaveLength(2);
    expect(after).toContain(before);

    // 重新開啟 App 後仍標示，點開立即看本機版本。
    await page.reload();
    await expect(noteState(page, '筆記')).toHaveText('有更新');
    await expect(summary(page)).toContainText('1 份筆記沒有更新成功');
    google.requests.length = 0;
    await openNote(page, '筆記');
    await expect(noteHeading(page)).toHaveText('首頁 舊');
    expect(google.requests).toEqual([]);
    await back(page);

    google.fault = () => null;
    await sync(page, '同步完成。已更新 1 份筆記。');
    await expect(noteState(page, '筆記')).toHaveText('已下載');
    await expect(failures(page)).toHaveCount(0);
    await expect(summary(page)).not.toContainText('（');
    expect(await stored(page, '')).toContain('首頁 新');
  });
}

test('a note that lost its index.html keeps its local copy', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  google.change('n-index.html', { name: 'home.html' });
  // 沒有 index.html 就不再是筆記：目錄裡成了分類，本機副本原樣保留。
  await sync(page, '同步完成。');
  expect(await stored(page, '')).toContain('首頁 舊');
});

test('401 pauses the update and reauthorizing continues without refetching', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  google.change('n-index.html', { content: page1('新') });
  google.change('n-two.html', { content: page2('新') });
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? held.promise : null);
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? 401 : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toHaveLength(2);
  await expect.poll(() => google.active).toBe(1);
  await page.waitForFunction(async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('note:n:') && (await (await caches.open(name)).keys()).length === 2) return true;
    }
    return false;
  });
  held.release();
  await expect(status(page)).toContainText('授權已失效');
  await expect(summary(page)).toContainText('筆記尚未全部更新');
  await expect(noteState(page, '筆記')).toHaveText('有更新');
  expect(await stored(page, '')).toContain('首頁 舊');

  google.fault = () => null;
  google.requests.length = 0;
  await reauth(page).click();
  await expect(status(page)).toHaveText('同步完成。已更新 1 份筆記。');
  expect(google.fetched()).toEqual(['n-two.html']);
  await expect(noteState(page, '筆記')).toHaveText('已下載');
  await expect(summary(page)).not.toContainText('（');
  expect(await stored(page, '')).toContain('首頁 新');
  expect(await noteCaches(page)).toHaveLength(1);
});

test('changing the folder cancels the update and keeps the old version', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  google.change('n-index.html', { content: page1('新') });
  google.change('n-two.html', { content: page2('新') });
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? 'hang' : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toHaveLength(2);
  expect(await noteCaches(page)).toHaveLength(2);
  await page.getByRole('button', { name: '設定' }).click();
  await page.getByLabel('筆記根資料夾連結或 ID').fill('code');
  await page.getByRole('button', { name: '儲存並同步' }).click();
  await expect(status(page)).toHaveText('同步完成。');
  await expect.poll(() => noteCaches(page)).toHaveLength(1);
  expect(await stored(page, '')).toContain('首頁 舊');
});

test('closing the app mid-update leaves the old version readable offline', async ({ playwright, browserName, site, google }) => {
  addNote(google);
  await persistent({ playwright, browserName }, async (launch) => {
    const page = await launch();
    await downloaded(page, site);
    google.change('n-index.html', { content: page1('新') });
    google.change('n-two.html', { content: page2('新') });
    google.fault = ({ kind, id }) => (kind === 'media' && id === 'n-two.html' ? 'hang' : null);
    google.requests.length = 0;
    await syncButton(page).click();
    await expect.poll(() => google.fetched()).toHaveLength(2);
    expect(await noteCaches(page)).toHaveLength(2);
    await site.stop();
    await google.stop();

    const offline = await launch();
    await offline.goto(site.url);
    await expect.poll(() => noteCaches(offline)).toHaveLength(1); // 啟動時清掉未完成的版本
    await expect(noteState(offline, '筆記')).toHaveText('有更新');
    await expect(summary(offline)).toContainText('筆記尚未全部更新');
    await openNote(offline, '筆記');
    await expect(noteHeading(offline)).toHaveText('首頁 舊');
    await noteFrame(offline).getByRole('link', { name: '下一頁' }).click();
    await expect(noteHeading(offline)).toHaveText('第二頁 舊');
  });
});

test('a file missing from the old version is downloaded again', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('note:n:')) await (await caches.open(name)).delete('viewer/n/two.html');
    }
  });
  google.requests.length = 0;
  await sync(page);
  expect(google.fetched()).toEqual(['n-two.html']);
  expect(await stored(page, 'two.html')).toContain('第二頁 舊');
  expect(await noteCaches(page)).toHaveLength(1);
});

test('updating uses at most five requests at once', async ({ page, site, google }) => {
  const extra = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}.html`, `舊 ${i}`]));
  addNote(google, 'n', '筆記', extra);
  await downloaded(page, site);
  for (const name of Object.keys(extra)) google.change(`n-${name}`, { content: `新 ${name}` });
  const held = gate();
  google.delay = ({ kind }) => (kind === 'media' ? held.promise : null);
  google.maxActive = 0;
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched().length).toBe(5);
  held.release();
  await expect(status(page)).toHaveText('同步完成。已更新 1 份筆記。');
  expect(google.maxActive).toBe(5);
  expect(google.fetched()).toHaveLength(12);
});

/** 開著筆記的第二頁、捲到中間，雲端同時改了內容。 */
async function reading(page, site, google) {
  addNote(google);
  await downloaded(page, site);
  await openNote(page, '筆記');
  await noteFrame(page).getByRole('link', { name: '下一頁' }).click();
  await expect(noteHeading(page)).toHaveText('第二頁 舊');
  await noteFrame(page).locator(':root').evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
  google.change('n-index.html', { content: page1('新') });
  google.change('n-two.html', { content: page2('新') });
  google.change('n-a.css', { content: 'h1 { color: rgb(2, 2, 2); }' });
}

/** 更新後、重新載入前：這一頁、之後載入的資源和跳轉的頁面都是舊版。 */
async function stillOld(page) {
  await expect(noteHeading(page)).toHaveText('第二頁 舊');
  expect(await fromNote(page, 'a.css')).toContain('rgb(1, 1, 1)');
  await noteFrame(page).getByRole('link', { name: '回首頁' }).click();
  await expect(noteHeading(page)).toHaveText('首頁 舊');
  await expect(noteHeading(page)).toHaveCSS('color', 'rgb(1, 1, 1)');
  await noteFrame(page).getByRole('link', { name: '下一頁' }).click();
  await expect(noteHeading(page)).toHaveText('第二頁 舊');
  await expect(update(page)).toContainText('內容已更新');
}

/** 重新載入後是新版，停在原本的頁面與位置。 */
async function reloadToNew(page) {
  await noteFrame(page).locator(':root').evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
  await expect(page.locator('#reader-bar')).toHaveClass(/collapsed/);
  await readerReload(page).press('Enter');
  await expect(noteHeading(page)).toHaveText('第二頁 新');
  await expect.poll(() => noteFrame(page).locator(':root').evaluate(() => Math.round(window.scrollY))).toBe(1200);
  await expect(update(page)).toBeHidden();
  await expect.poll(() => noteCaches(page)).toHaveLength(1); // 舊版沒人用了
}

test('syncing from the reader keeps the old version until reloaded', async ({ page, site, google }) => {
  await reading(page, site, google);
  google.requests.length = 0;
  await readerSync(page).press('Enter');
  await expect(update(page)).toContainText('內容已更新');
  await expect(readerReload(page)).toBeVisible();
  expect(google.fetched()).toEqual(['n-a.css', 'n-index.html', 'n-two.html']);
  expect(await noteCaches(page)).toHaveLength(2);
  await stillOld(page);
  await reloadToNew(page);
});

test('reopening after leaving the reader uses the new version', async ({ page, site, google }) => {
  await reading(page, site, google);
  await readerSync(page).press('Enter');
  await expect(readerReload(page)).toBeVisible();
  await page.locator('#reader-back').press('Enter');
  await expect.poll(() => noteCaches(page)).toHaveLength(1);
  await openNote(page, '筆記');
  await expect(noteHeading(page)).toHaveText('第二頁 新');
  await expect(update(page)).toBeHidden();
});

test('another tab updating the note does not disturb the one reading it', async ({ context, page, site, google }) => {
  await reading(page, site, google);
  const other = await context.newPage();
  await other.goto(site.url);
  await sync(other, '同步完成。已更新 1 份筆記。');
  await expect(readerReload(page)).toBeVisible();
  // 新分頁啟動時的清理也不會刪掉正在閱讀的版本。
  const third = await context.newPage();
  await third.goto(site.url);
  await openNote(third, '筆記');
  await expect(noteHeading(third)).toHaveText('第二頁 新');
  expect(await noteCaches(page)).toHaveLength(2);
  await stillOld(page);
  await reloadToNew(page);
});

test('the version being read survives a service worker restart', async ({ browserName, context, page, site, google }) => {
  test.skip(browserName !== 'chromium', '只有 Chromium 能由測試停掉 Service Worker');
  await reading(page, site, google);
  await readerSync(page).press('Enter');
  await expect(readerReload(page)).toBeVisible();
  const session = await context.newCDPSession(page);
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.stopAllWorkers');
  await stillOld(page);
});

test('after the app is killed while reading, the old version is cleaned up', async ({ playwright, browserName, site, google }) => {
  await persistent({ playwright, browserName }, async (launch) => {
    const page = await launch();
    await reading(page, site, google);
    await readerSync(page).press('Enter');
    await expect(readerReload(page)).toBeVisible();
    expect(await noteCaches(page)).toHaveLength(2);
    const next = await launch();
    await next.goto(site.url);
    await expect.poll(() => noteCaches(next)).toHaveLength(1);
    await openNote(next, '筆記');
    await expect(noteHeading(next)).toContainText('新');
  });
});

test('without Web Locks the replaced version is kept for other tabs for a day', async ({ context, page, site, google }) => {
  await noLocks(page);
  await reading(page, site, google);
  const other = await context.newPage();
  await noLocks(other);
  await other.goto(site.url);
  await sync(other, '同步完成。已更新 1 份筆記。');
  await other.reload();
  await expect(noteState(other, '筆記')).toHaveText('已下載');
  expect(await noteCaches(other)).toHaveLength(2);
  await expect(readerReload(page)).toBeVisible();
  await stillOld(page);

  await other.clock.setFixedTime(new Date(Date.now() + 25 * 3600 * 1000));
  await other.reload();
  await expect.poll(() => noteCaches(other)).toHaveLength(1);
});

test('the reader sync button reports when nothing changed or it is offline', async ({ context, page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  await openNote(page, '筆記');
  google.requests.length = 0;
  await readerSync(page).click();
  await expect(update(page)).toContainText('已是最新版本');
  await expect(readerReload(page)).toBeHidden();
  expect(google.fetched()).toEqual([]);
  expect(google.listed()).toEqual(['n', 'n']); // 只看這一份（兩頁清單）
  await page.locator('#reader-update-close').click();
  await expect(update(page)).toBeHidden();

  await context.setOffline(true);
  await readerSync(page).click();
  await expect(update(page)).toContainText('目前離線');
});

test('the reader sync button signs in from the click and recovers from 401', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  await page.reload();
  await expect(syncButton(page)).toBeEnabled();
  await openNote(page, '筆記');
  google.change('n-index.html', { content: page1('新') });
  google.fault = ({ kind }) => (kind === 'media' ? 401 : null);
  expect(await gisRequests(page)).toBe(0);
  await readerSync(page).click();
  expect(await gisRequests(page)).toBe(1); // 假 GIS 只接受點擊事件內同步發出的要求
  await expect(update(page)).toContainText('授權已失效');
  await expect(noteHeading(page)).toHaveText('首頁 舊');

  google.fault = () => null;
  await reauth(page).click();
  await expect(readerReload(page)).toBeVisible();
  await expect(reauth(page)).toBeHidden();
  await readerReload(page).click();
  await expect(noteHeading(page)).toHaveText('首頁 新');
});

test('a failed update from the reader is explained and leaves the page alone', async ({ page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  await openNote(page, '筆記');
  google.change('n-index.html', { content: page1('新') });
  google.fault = ({ kind }) => (kind === 'media' ? 404 : null);
  await readerSync(page).click();
  await expect(update(page)).toContainText('雲端找不到');
  await expect(noteHeading(page)).toHaveText('首頁 舊');
  await back(page);
  await expect(noteState(page, '筆記')).toHaveText('有更新');
  expect(await noteCaches(page)).toHaveLength(1);
});

for (const locks of [true, false]) {
  test(`two tabs syncing at once end with one complete version${locks ? '' : ' without Web Locks'}`, async ({ context, page, site, google }) => {
    if (!locks) await noLocks(page);
    addNote(google);
    await downloaded(page, site);
    const other = await context.newPage();
    if (!locks) await noLocks(other);
    await other.goto(site.url);
    await expect(syncButton(other)).toBeEnabled();
    google.change('n-index.html', { content: page1('新') });
    const held = gate();
    google.delay = ({ kind }) => (kind === 'media' ? held.promise : null);
    google.requests.length = 0;
    await syncButton(page).click();
    await expect.poll(() => google.fetched()).toHaveLength(1);
    await syncButton(other).click();
    // 第二個分頁比對完，停在更新這一步。
    await expect(status(other)).toContainText('正在更新筆記');
    if (!locks) await expect.poll(() => google.fetched()).toHaveLength(2);
    held.release();
    await expect(status(page)).toContainText('同步完成');
    await expect(status(other)).toContainText('同步完成');
    expect(google.fetched()).toHaveLength(locks ? 1 : 2);
    expect(await stored(page, '')).toContain('首頁 新');
    await expect(noteState(other, '筆記')).toHaveText('已下載');
    // 沒有 Web Locks 時，換下的舊版保留一天，但不會留下輸掉的那一份。
    await expect.poll(() => noteCaches(page)).toHaveLength(locks ? 1 : 2);
  });
}

test('the reader only checks every frame while something is changing', async ({ page, site, google }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const real = window.requestAnimationFrame.bind(window);
    window.frames_ = 0;
    window.requestAnimationFrame = (callback) => {
      window.frames_ += 1;
      return real(callback);
    };
  });
  addNote(google);
  await downloaded(page, site);
  await openNote(page, '筆記');
  await expect(noteHeading(page)).toHaveText('首頁 舊');
  const frames = () => page.evaluate(() => window.frames_);
  await page.clock.runFor(2000);
  const idle = await frames();
  await page.clock.runFor(10_000);
  expect(await frames() - idle).toBeLessThan(5);
  // 換頁仍立即接手。
  await noteFrame(page).getByRole('link', { name: '下一頁' }).click();
  await expect(noteHeading(page)).toHaveText('第二頁 舊');
  await page.clock.runFor(2000);
  const after = await frames();
  await page.clock.runFor(10_000);
  expect(await frames() - after).toBeLessThan(5);
});

test('resuming a paused sync never writes back an older listing', async ({ context, page, site, google }) => {
  addNote(google);
  await downloaded(page, site);
  google.change('n-two.html', { content: page2('中') });
  google.fault = ({ kind }) => (kind === 'media' ? 401 : null);
  await syncButton(page).click();
  await expect(status(page)).toContainText('授權已失效');
  // 暫停期間雲端又改了，另一個分頁已經更新到最新。
  google.fault = () => null;
  google.files.push(entry('n-new', 'new.txt', 'n', { content: '最新' }));
  const other = await context.newPage();
  await other.goto(site.url);
  await sync(other, '同步完成。已更新 1 份筆記。');
  await reauth(page).click();
  await expect(status(page)).toHaveText('同步完成。');
  expect(await stored(page, 'new.txt')).toBe('最新');
});

test('a reader that is already outdated can still sync without a stuck message', async ({ context, page, site, google }) => {
  await reading(page, site, google);
  const other = await context.newPage();
  await other.goto(site.url);
  await sync(other, '同步完成。已更新 1 份筆記。');
  await expect(readerReload(page)).toBeVisible();
  await readerSync(page).press('Enter');
  await expect(page.locator('#reader-update-text')).toHaveText('內容已更新。');
});

const DOWNLOADS = '156a3d9'; // 使用者正在用的已部署版本

test('notes downloaded by the deployed release are updated file by file', async ({ playwright, browserName, site, google }) => {
  addNote(google);
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = DOWNLOADS;
    const old = await launch();
    await downloaded(old, site);

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '重新載入' }).click()]);
    await expect(noteState(page, '筆記')).toHaveText('已下載');
    google.change('n-two.html', { content: page2('新') });
    google.requests.length = 0;
    await sync(page, '同步完成。已更新 1 份筆記。');
    expect(google.fetched()).toEqual(['n-two.html']);
    await openNote(page, '筆記');
    await expect(noteHeading(page)).toHaveText('首頁 舊');
    await noteFrame(page).getByRole('link', { name: '下一頁' }).click();
    await expect(noteHeading(page)).toHaveText('第二頁 新');
  });
});
