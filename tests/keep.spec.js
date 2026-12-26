// 工作單 07：離線保留與批次同步。
import {
  test, expect, addNote, back, cacheNames, entryNames, html, noteHeading, noteState, openNote, persistent, row, status,
  synced, syncButton,
  goTab, inMenu, keepSwitch, openMore, toggleKeep,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const inherited = (page, name, by) => page.getByRole('button', {
  name: `離線保留：${name}（因上層分類「${by}」而保留，不能單獨取消）`, exact: true,
});
const category = (page, name) => page.locator('#entries .entry.category').filter({ hasText: name });
const message = (page) => page.locator('#note-message');
const failures = (page) => page.locator('#sync-failures li');
const retry = (page) => page.getByRole('button', { name: '重試失敗項目' });
const cancel = (page) => page.getByRole('button', { name: '取消同步' });
const progress = (page) => page.locator('#sync-progress');
const summary = (page) => page.locator('#synced-at');
const up = (page) => page.getByRole('button', { name: '返回上層' });
const noteCaches = (page) => cacheNames(page, 'note:');
const gisRequests = (page) => page.evaluate(() => window.gisRequests ?? 0);

async function sync(page, expected = /^同步完成。/) {
  await syncButton(page).click();
  await expect(status(page)).toHaveText(expected);
  await expect(syncButton(page)).toBeEnabled();
}

/** 根資料夾下的分類「課程」（ID course）。 */
const addCategory = (google, id = 'course', name = '課程', parent = FAKE_ROOT_ID) => {
  google.files.push(entry(id, `${name}/`, parent));
};

/** 只留根資料夾與指定的筆記，讓「全部保留」的數量固定。 */
function onlyNotes(google, ...ids) {
  google.files = [google.files[0]];
  for (const id of ids) addNote(google, id);
}

function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

test('notes and categories are kept by touch targets apart from opening, without downloading or signing in', async ({ context, page, site, google }) => {
  addCategory(google);
  addNote(google, 'in', '課內', 'course');
  addNote(google, 'solo', '單獨');
  await page.setViewportSize({ width: 375, height: 667 });
  await synced(page, site);
  await context.setOffline(true);
  google.requests.length = 0;
  const signIns = await gisRequests(page);

  const more = page.getByRole('button', { name: '更多動作：單獨', exact: true });
  await more.press('Enter');
  await expect(keepSwitch(page, '單獨')).toHaveAttribute('aria-pressed', 'false');
  await keepSwitch(page, '單獨').press('Enter');
  await expect(more).toBeFocused(); // 重畫後焦點回到同一顆「⋯」
  await inMenu(page, '單獨', () => expect(keepSwitch(page, '單獨')).toHaveAttribute('aria-pressed', 'true'));
  await expect(message(page)).toContainText('尚未下載的 1 份筆記會在下次同步時下載');
  await expect(page.locator('#library')).toBeVisible();
  await expect(page.locator('#download')).toBeHidden();

  const dots = page.getByRole('button', { name: '更多動作：課程', exact: true });
  const boxes = await Promise.all([category(page, '課程').locator('.name'), dots].map((each) => each.boundingBox()));
  expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
  expect(Math.min(boxes[1].width, boxes[1].height)).toBeGreaterThanOrEqual(44);
  await toggleKeep(page, '課程'); // 只切換標記，沒有進入分類
  await expect(page.locator('#location')).toHaveText('目前位置：我的筆記');
  await expect(page.locator('#nav [aria-current]')).toHaveText('首頁');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await category(page, '課程').click();
  await inMenu(page, '課內', async () => {
    await expect(inherited(page, '課內', '課程')).toBeDisabled();
    await expect(inherited(page, '課內', '課程')).toHaveText('隨上層分類保留');
  });
  await expect(keepSwitch(page, '課程')).toHaveAttribute('aria-pressed', 'true'); // 目前分類自己的開關

  // 根分類：全部保留。
  await up(page).click();
  await keepSwitch(page, '全部筆記').click();
  await inMenu(page, '單獨', () => expect(inherited(page, '單獨', '我的筆記')).toBeDisabled());
  await inMenu(page, '課程', () => expect(inherited(page, '課程', '我的筆記')).toBeDisabled());
  await keepSwitch(page, '全部筆記').click();
  await expect(message(page)).toContainText('已下載的筆記仍保留');
  await inMenu(page, '單獨', async () => {
    await expect(keepSwitch(page, '單獨')).toHaveAttribute('aria-pressed', 'true'); // 自己的標記還在
    await expect(keepSwitch(page, '單獨')).toBeEnabled();
  });

  expect(google.requests).toEqual([]);
  expect(await gisRequests(page)).toBe(signIns);
});

test('sync downloads covered notes, including later additions, and moving in or out follows the new place', async ({ page, site, google }) => {
  addCategory(google);
  addCategory(google, 'sub', '子分類', 'course');
  addNote(google, 'a', '甲', 'sub');
  addNote(google, 'b', '乙');
  await synced(page, site);
  await toggleKeep(page, '課程');
  google.requests.length = 0;
  await sync(page, '同步完成。已下載 1 份筆記。');
  expect(google.fetched()).toEqual(['a-index.html', 'a-two.html']);
  await expect(progress(page)).toBeHidden();

  // 新增的筆記、搬進被標記分類的筆記會下載；搬出去的保留本機副本。
  addNote(google, 'c', '丙', 'course');
  google.change('b', { parents: ['sub'] });
  google.change('a', { parents: [FAKE_ROOT_ID], name: '甲改名' });
  google.requests.length = 0;
  await sync(page, '同步完成。已下載 2 份筆記。');
  expect(google.fetched()).toEqual(['b-index.html', 'b-two.html', 'c-index.html', 'c-two.html']);
  await expect(noteState(page, '甲改名')).toHaveText('已下載');
  await inMenu(page, '甲改名', () => expect(keepSwitch(page, '甲改名')).toHaveAttribute('aria-pressed', 'false'));

  // 取消標記不刪除已下載的內容，新筆記也不再下載。
  await toggleKeep(page, '課程');
  addNote(google, 'd', '丁', 'course');
  google.requests.length = 0;
  await sync(page, '同步完成。');
  expect(google.fetched()).toEqual([]);
  expect(await noteCaches(page)).toHaveLength(3);
});

test('a mark survives renaming, disappearing and reappearing, and restarting the app', async ({ playwright, browserName, site, google }) => {
  onlyNotes(google, 'a');
  await persistent({ playwright, browserName }, async (launch) => {
    const first = await launch();
    await synced(first, site);
    await toggleKeep(first, 'a');
    const saved = google.files;
    google.files = [saved[0]];
    await sync(first, '同步完成。'); // 標記的項目暫時不在目錄裡

    const page = await launch();
    await page.goto(site.url);
    await expect(syncButton(page)).toBeEnabled();
    google.files = saved;
    google.change('a', { name: '新名字' });
    await sync(page, '同步完成。已下載 1 份筆記。');
    await inMenu(page, '新名字', () => expect(keepSwitch(page, '新名字')).toHaveAttribute('aria-pressed', 'true'));
  });
});

test('progress is shown and cancelling keeps finished notes and drops the unfinished one', async ({ page, site, google }) => {
  onlyNotes(google, 'a', 'b', 'c');
  await synced(page, site);
  await toggleKeep(page, '全部筆記');
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'b-two.html' ? 'hang' : null);
  await syncButton(page).click();
  await expect(progress(page)).toContainText('已完成 1 / 3 份');
  await expect(progress(page)).toContainText('目前：b');
  await expect(progress(page)).toContainText(/已下載 [1-9][\d.]* (B|KB)/);
  await cancel(page).click();

  await expect(status(page)).toHaveText('已取消同步。已完成 1 / 3 份筆記，其餘 2 份尚未更新或下載。');
  await expect(cancel(page)).toBeHidden();
  await expect(progress(page)).toBeHidden();
  await expect(summary(page)).toContainText('筆記尚未全部更新');
  await expect(noteState(page, 'a')).toHaveText('已下載');
  await expect(noteState(page, 'b')).toHaveText('未下載');
  await expect.poll(() => noteCaches(page)).toHaveLength(1);

  google.fault = () => null;
  google.requests.length = 0;
  await retry(page).click();
  await expect(status(page)).toHaveText('同步完成。已下載 2 份筆記。');
  expect(google.fetched()).toEqual(['b-index.html', 'b-two.html', 'c-index.html', 'c-two.html']);
  await expect(summary(page)).not.toContainText('（');
});

test('cancelling an update keeps the old version; a mark removed mid-sync is not downloaded', async ({ page, site, google }) => {
  onlyNotes(google, 'a', 'b');
  await synced(page, site);
  await openNote(page, 'a');
  await back(page);
  await toggleKeep(page, 'b');
  google.change('a-two.html', { content: html('新') });
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'a-two.html' ? 'hang' : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toContain('a-two.html');
  await cancel(page).click();
  await expect(status(page)).toContainText('已完成 0 / 2 份');
  await expect.poll(() => noteCaches(page)).toHaveLength(1);
  await expect(noteState(page, 'a')).toHaveText('有更新');

  // 掃描中取消：目錄不變。
  google.fault = ({ kind }) => (kind === 'list' ? 'hang' : null);
  await syncButton(page).click();
  await cancel(page).click();
  await expect(status(page)).toHaveText('已取消同步，原有的目錄保持不變。');

  google.fault = () => null;
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'a-two.html' ? held.promise : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toContain('a-two.html');
  await toggleKeep(page, 'b'); // 還沒輪到它
  held.release();
  await expect(status(page)).toHaveText('同步完成。已更新 1 份筆記。');
  await expect(noteState(page, 'b')).toHaveText('未下載');
});

test('failures are listed with reasons and only they are retried; a later single success clears the count', async ({ page, site, google }) => {
  onlyNotes(google, 'a', 'b', 'c');
  await synced(page, site);
  await toggleKeep(page, '全部筆記');
  google.fault = ({ kind, id }) => (kind === 'media' && (id === 'b-two.html' || id === 'c-two.html') ? 404 : null);
  await sync(page, '目錄已更新，但有 2 份筆記沒有下載或更新成功。已下載 1 份筆記。');
  await expect(failures(page)).toHaveText([/^b：雲端找不到/, /^c：雲端找不到/]);
  await expect(summary(page)).toContainText('2 份筆記沒有更新成功');
  await expect(noteState(page, 'b')).toHaveText('未下載');

  // 單獨下載成功一份：清單與摘要跟著更新。
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'c-two.html' ? 404 : null);
  await openNote(page, 'b');
  await back(page);
  await expect(failures(page)).toHaveText([/^c：/]);
  await expect(summary(page)).toContainText('1 份筆記沒有更新成功');
  await page.reload();
  await expect(summary(page)).toContainText('1 份筆記沒有更新成功');

  await sync(page, /1 份筆記沒有下載或更新成功/);
  google.fault = () => null;
  google.requests.length = 0;
  await retry(page).click();
  await expect(status(page)).toHaveText('同步完成。已下載 1 份筆記。');
  expect(google.fetched()).toEqual(['c-index.html', 'c-two.html']);
  expect(google.listed()).toEqual(['c']); // 不重掃目錄，只處理失敗的
  await expect(failures(page)).toHaveCount(0);
  await expect(retry(page)).toBeHidden();
  await expect(summary(page)).not.toContainText('（');
});

test('a full device stops new downloads but still finishes updates that need no space', async ({ page, site, google }) => {
  await page.addInitScript(() => {
    const put = Cache.prototype.put;
    Cache.prototype.put = function full(request, response) {
      if (window.deviceFull && !String(request).includes('/viewer/a/')) {
        return Promise.reject(new DOMException('full', 'QuotaExceededError'));
      }
      return put.call(this, request, response);
    };
  });
  onlyNotes(google, 'a', 'b', 'c', 'd');
  await synced(page, site);
  await openNote(page, 'a');
  await back(page);
  await toggleKeep(page, '全部筆記');
  await page.evaluate(() => { window.deviceFull = true; });
  google.requests.length = 0;
  await sync(page, /^裝置空間不足，已停止下載新筆記，有 3 份筆記沒有完成。/);
  await expect(failures(page)).toHaveText([/^b：裝置空間不足/, /^c：裝置空間不足，尚未下載/, /^d：裝置空間不足，尚未下載/]);
  expect(google.fetched().filter((id) => /^[cd]-/.test(id))).toEqual([]);
  await expect(noteState(page, 'a')).toHaveText('已下載');
  await expect.poll(() => noteCaches(page)).toHaveLength(1);

  await page.evaluate(() => { window.deviceFull = false; });
  await retry(page).click();
  await expect(status(page)).toHaveText('同步完成。已下載 3 份筆記。');
});

test('401 pauses a batch download and reauthorizing continues without refetching; pausing can be cancelled', async ({ page, site, google }) => {
  onlyNotes(google, 'a', 'b');
  await synced(page, site);
  await toggleKeep(page, '全部筆記');
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'b-two.html' ? 401 : null);
  const held = gate();
  google.delay = ({ kind, id }) => (kind === 'media' && id === 'b-two.html' ? held.promise : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toHaveLength(4);
  await page.waitForFunction(async () => (await Promise.all((await caches.keys())
    .filter((name) => name.startsWith('note:b:'))
    .map(async (name) => (await (await caches.open(name)).keys()).length))).includes(1));
  held.release();
  await expect(status(page)).toContainText('授權已失效');
  await expect(cancel(page)).toBeVisible();
  await expect(noteState(page, 'b')).toHaveText('未下載');

  google.fault = () => null;
  google.delay = () => null;
  google.requests.length = 0;
  await page.getByRole('button', { name: '重新授權', exact: true }).click();
  await expect(status(page)).toHaveText('同步完成。已下載 2 份筆記。');
  expect(google.fetched()).toEqual(['b-two.html']);

  google.change('a-two.html', { content: html('新') });
  google.fault = ({ kind }) => (kind === 'media' ? 401 : null);
  await syncButton(page).click();
  await expect(status(page)).toContainText('授權已失效');
  await cancel(page).click();
  await expect(status(page)).toContainText('已取消同步');
  await expect(page.getByRole('button', { name: '重新授權', exact: true })).toBeHidden();
  await expect.poll(() => noteCaches(page)).toHaveLength(2);
});

for (const first of ['sync', 'tap']) {
  test(`a note downloading in ${first === 'sync' ? 'the sync' : 'the foreground'} is not downloaded twice by the other`, async ({ page, site, google }) => {
    onlyNotes(google, 'a');
    await synced(page, site);
    await toggleKeep(page, 'a');
    const held = gate();
    google.delay = ({ kind }) => (kind === 'media' ? held.promise : null);
    google.requests.length = 0;
    if (first === 'sync') {
      await syncButton(page).click();
      await expect.poll(() => google.fetched()).toHaveLength(2);
      await row(page, 'a').click();
      await expect(page.locator('#download-message')).toContainText('同步正在下載這份筆記');
    } else {
      await row(page, 'a').click();
      await expect.poll(() => google.fetched()).toHaveLength(2);
      await page.getByRole('button', { name: '返回清單' }).click();
      await syncButton(page).click();
      await expect(status(page)).toContainText('正在下載筆記');
    }
    held.release();
    await expect(status(page)).toContainText('同步完成');
    await expect(noteState(page, 'a')).toHaveText('已下載');
    expect(google.fetched()).toEqual(['a-index.html', 'a-two.html']);
    await expect.poll(() => noteCaches(page)).toHaveLength(1);
    if (first === 'sync') await expect(noteHeading(page)).toHaveText('a 舊');
  });
}

test('another tab sees marks and downloads', async ({ context, page, site, google }) => {
  onlyNotes(google, 'a');
  await synced(page, site);
  const other = await context.newPage();
  await other.goto(site.url);
  await expect(entryNames(other)).toHaveText(['a']);
  await toggleKeep(page, 'a');
  await openMore(other, 'a');
  await expect(keepSwitch(other, 'a')).toHaveAttribute('aria-pressed', 'true');
  await other.getByRole('button', { name: '關閉', exact: true }).click();
  await toggleKeep(other, '全部筆記');
  await goTab(other, '首頁');
  await inMenu(page, 'a', () => expect(inherited(page, 'a', '我的筆記')).toBeDisabled());
  await sync(page, '同步完成。已下載 1 份筆記。');
  await expect(noteState(other, 'a')).toHaveText('已下載');
});
