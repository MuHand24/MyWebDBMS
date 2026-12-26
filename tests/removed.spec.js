// 工作單 08：雲端移除與強制重新下載。
import {
  test, expect, addNote, back, cacheNames, entryNames, html, noteHeading, noteState, openNote, persistent, row, setup,
  status, synced, syncButton,
  goTab, inMenu, keepSwitch, toggleKeep,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const device = (page) => page.locator('#device');
const deviceRow = (page, name) => page.locator('#device-entries li')
  .filter({ has: page.locator('.name').getByText(name, { exact: true }) });
const where = (page, name) => deviceRow(page, name).locator('.state');
const more = (page, name) => page.getByRole('button', { name: `更多動作：${name}`, exact: true });
const redownloadButton = (page) => page.getByRole('button', { name: '重新下載全部檔案' });
const deleteButton = (page) => page.getByRole('button', { name: '刪除本機副本' });
const confirmation = (page) => page.getByRole('alertdialog');
const message = (page) => page.locator('#note-message');
const noteCaches = (page) => cacheNames(page, 'note:');

async function sync(page, expected = /^同步完成。/) {
  await syncButton(page).click();
  await expect(status(page)).toHaveText(expected);
  await expect(syncButton(page)).toBeEnabled();
}

/** 只留根資料夾與指定的筆記，同步後全部下載。 */
async function downloaded(page, site, google, ...ids) {
  google.files = [google.files[0]];
  for (const id of ids) addNote(google, id);
  await synced(page, site);
  for (const id of ids) {
    await openNote(page, id);
    await back(page);
    await expect(noteState(page, id)).toHaveText('已下載');
  }
}

/** 雲端刪掉一份筆記；回傳放回去的函式。 */
function removeNote(google, id) {
  const removed = google.files.filter((file) => file.id === id || file.parents.includes(id));
  google.files = google.files.filter((file) => !removed.includes(file));
  return () => google.files.push(...removed);
}

async function redownload(page, name) {
  await more(page, name).click();
  await redownloadButton(page).click();
}

test('only a complete scan marks notes as removed; they stay readable offline and come back', async ({ context, page, site, google }) => {
  await downloaded(page, site, google, 'a', 'b');
  await expect(device(page)).toBeHidden();
  google.files.push(entry('other', '其他/', FAKE_ROOT_ID));
  await sync(page);
  const restore = removeNote(google, 'a');

  // 掃描失敗或取消都不改變標示。
  google.fault = ({ kind, id }) => (kind === 'list' && id === 'other' ? 404 : null);
  await sync(page, /原有的目錄保持不變/);
  google.fault = ({ kind, id }) => (kind === 'list' && id === 'other' ? 'hang' : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.listed()).toContain('other');
  await page.getByRole('button', { name: '取消同步' }).click();
  await expect(status(page)).toContainText('原有的目錄保持不變');
  await expect(device(page)).toBeHidden();
  await expect(noteState(page, 'a')).toHaveText('已下載');

  google.fault = () => null;
  await sync(page);
  await goTab(page, '離線');
  await expect(page.getByRole('heading', { name: '只存在這台裝置' })).toBeVisible();
  await expect(where(page, 'a')).toHaveText('雲端已移除');
  await expect(entryNames(page)).toHaveText(['其他', 'b']);
  await more(page, 'a').click();
  await expect(redownloadButton(page)).toBeHidden();
  await page.getByRole('button', { name: '關閉', exact: true }).click();

  await context.setOffline(true);
  await page.reload();
  await goTab(page, '離線');
  await expect(where(page, 'a')).toHaveText('雲端已移除');
  await deviceRow(page, 'a').locator('.entry').click();
  await expect(noteHeading(page)).toHaveText('a 舊');
  await back(page);
  await goTab(page, '首頁');
  await context.setOffline(false);

  restore();
  google.change('a-index.html', { content: html('<h1>a 新</h1>') });
  google.change('a', { parents: ['other'], name: '搬家' });
  await sync(page, '同步完成。已更新 1 份筆記。');
  await goTab(page, '離線');
  await expect(device(page)).toBeHidden();
  await goTab(page, '首頁');
  await page.locator('#entries .entry').filter({ hasText: '其他' }).click();
  await expect(noteState(page, '搬家')).toHaveText('已下載');
  await openNote(page, '搬家');
  await expect(noteHeading(page)).toHaveText('a 新');
});

test('a folder note that loses index.html is removed and keeps its local copy', async ({ page, site, google }) => {
  await downloaded(page, site, google, 'a');
  google.change('a-index.html', { name: 'home.html' });
  await sync(page, '同步完成。');
  await goTab(page, '離線');
  await expect(where(page, 'a')).toHaveText('雲端已移除');
  await expect(page.locator('#entries .entry.category')).toContainText('a');
  await deviceRow(page, 'a').locator('.entry').click();
  await expect(noteHeading(page)).toHaveText('a 舊');
});

test('notes of another root are listed as outside the folder, never as removed', async ({ page, site, google }) => {
  await downloaded(page, site, google, 'a');
  google.files.push(entry('root2', '另一個根/'));
  addNote(google, 'z', 'z', 'root2');
  await page.getByRole('button', { name: '設定' }).click();
  await setup(page, 'root2');
  await expect(status(page)).toHaveText('同步完成。');
  await goTab(page, '離線');
  await expect(where(page, 'a')).toHaveText('不在目前資料夾中');
  await sync(page);
  await expect(where(page, 'a')).toHaveText('不在目前資料夾中');
  await deviceRow(page, 'a').locator('.entry').click();
  await expect(noteHeading(page)).toHaveText('a 舊');
  await back(page);

  await more(page, 'a').click();
  await deleteButton(page).click();
  await expect(confirmation(page)).toContainText('刪除後可能無法復原');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await redownload(page, 'a'); // Drive 上還在，可以重抓
  await expect(message(page)).toHaveText('「a」已重新下載。');

  // 換回原本的資料夾，期間被刪掉的才算雲端移除。
  removeNote(google, 'a');
  await page.getByRole('button', { name: '設定' }).click();
  await setup(page, FAKE_ROOT_ID);
  await expect(status(page)).toHaveText('同步完成。');
  await goTab(page, '離線');
  await expect(where(page, 'a')).toHaveText('雲端已移除');
});

test('a download that finishes after the folder changed still belongs to its own folder', async ({ page, site, google }) => {
  google.files = [google.files[0], entry('root2', '另一個根/')];
  addNote(google, 'a');
  await synced(page, site);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  google.delay = ({ kind }) => (kind === 'media' ? held : null);
  await row(page, 'a').click();
  await expect.poll(() => google.fetched()).toHaveLength(2);
  await page.getByRole('button', { name: '返回清單' }).click();
  await page.getByRole('button', { name: '設定' }).click();
  await setup(page, 'root2');
  await expect(status(page)).toHaveText('同步完成。');
  release();
  await goTab(page, '離線');
  await expect(where(page, 'a')).toHaveText('不在目前資料夾中');
  removeNote(google, 'a');
  await page.getByRole('button', { name: '設定' }).click();
  await setup(page, FAKE_ROOT_ID);
  await goTab(page, '離線');
  await expect(where(page, 'a')).toHaveText('雲端已移除');
});

test('deleting asks first with cancel focused, then clears the copy, position and mark', async ({ page, site, google }) => {
  await downloaded(page, site, google, 'a');
  await toggleKeep(page, 'a');
  await openNote(page, 'a');
  await page.frameLocator('#reader iframe').getByRole('link', { name: '下一頁' }).click();
  await expect(noteHeading(page)).toHaveText('a 第二頁');
  await back(page);
  const restore = removeNote(google, 'a');
  await sync(page);
  await goTab(page, '離線');

  await more(page, 'a').click();
  await deleteButton(page).click();
  await expect(confirmation(page)).toContainText('不會影響 Google Drive，但雲端已沒有這份筆記，刪除後無法復原');
  await expect(page.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await page.keyboard.press('Enter'); // 預設是取消
  await expect(confirmation(page)).toBeHidden();
  await expect(deviceRow(page, 'a')).toHaveCount(1);

  await more(page, 'a').click();
  await deleteButton(page).click();
  google.requests.length = 0;
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(message(page)).toHaveText('已刪除「a」的本機副本。');
  await expect(device(page)).toBeHidden();
  expect(await noteCaches(page)).toEqual([]);
  expect(google.requests).toEqual([]);

  // 重新出現：沒有標記所以不會自動下載，重新下載後從首頁開始。
  restore();
  await sync(page, '同步完成。');
  await goTab(page, '首頁');
  await inMenu(page, 'a', () => expect(keepSwitch(page, 'a')).toHaveAttribute('aria-pressed', 'false'));
  await expect(noteState(page, 'a')).toHaveText('未下載');
  await openNote(page, 'a');
  await expect(noteHeading(page)).toHaveText('a 舊');
});

for (const locks of [true, false]) {
  test(`deleting while another tab reads it does not break that tab${locks ? '' : ' without Web Locks'}`, async ({ context, page, site, google }) => {
    const noLocks = (target) => target.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));
    if (!locks) await noLocks(page);
    await downloaded(page, site, google, 'a');
    removeNote(google, 'a');
    await sync(page);
    const other = await context.newPage();
    if (!locks) await noLocks(other);
    await other.goto(site.url);
    await goTab(other, '離線');
    await deviceRow(other, 'a').locator('.entry').click();
    await expect(noteHeading(other)).toHaveText('a 舊');
    // 名稱裡的時間改舊，模擬很久以前下載的版本。
    if (!locks) await page.clock.setFixedTime(new Date(Date.now() + 25 * 3600 * 1000));

    await goTab(page, '離線');
    await more(page, 'a').click();
    await deleteButton(page).click();
    await page.getByRole('button', { name: '刪除', exact: true }).click();
    await expect(device(page)).toBeHidden();
    await expect(other.locator('#reader-update')).toContainText('本機副本已刪除');
    await page.reload(); // 啟動清理也不刪別人正在讀的版本
    await expect(syncButton(page)).toBeEnabled();
    await other.frameLocator('#reader iframe').getByRole('link', { name: '下一頁' }).click();
    await expect(noteHeading(other)).toHaveText('a 第二頁');
    await back(other);
    await expect(device(other)).toBeHidden();
    if (locks) await expect.poll(() => noteCaches(other)).toEqual([]);
  });
}

test('redownloading fetches every file and only switches when all succeed', async ({ page, site, google }) => {
  await downloaded(page, site, google, 'a');
  const before = await noteCaches(page);
  await more(page, 'a').click();
  await expect(deleteButton(page)).toBeVisible();
  await expect(redownloadButton(page)).toBeVisible();
  await page.getByRole('button', { name: '關閉', exact: true }).click();

  // 快取內容壞了但大小相同：差異比對看不出來，重新下載才修得好。
  await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find((name) => name.startsWith('note:a:')));
    const stored = await cache.match('viewer/a/index.html');
    const broken = (await stored.text()).replace('舊', '壞');
    await cache.put('viewer/a/index.html', new Response(broken, { headers: stored.headers }));
  });

  google.fault = ({ kind, id }) => (kind === 'media' && id === 'a-two.html' ? 404 : null);
  await redownload(page, 'a');
  await expect(page.locator('#download-message')).toContainText('原本的版本仍可閱讀');
  await page.getByRole('button', { name: '返回清單' }).click();
  await expect(noteState(page, 'a')).toHaveText('已下載');
  await expect.poll(() => noteCaches(page)).toEqual(before);

  google.fault = () => null;
  google.requests.length = 0;
  await redownload(page, 'a');
  await expect(message(page)).toHaveText('「a」已重新下載。');
  expect(google.fetched()).toEqual(['a-index.html', 'a-two.html']);
  const after = await noteCaches(page);
  expect(after).toHaveLength(1);
  expect(after).not.toEqual(before);
  await openNote(page, 'a');
  await expect(noteHeading(page)).toHaveText('a 舊');
});

test('redownload shows progress, can be cancelled, resumes after 401 and tells an open reader', async ({ page, site, google }) => {
  await downloaded(page, site, google, 'a');
  const before = await noteCaches(page);
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'a-two.html' ? 'hang' : null);
  await redownload(page, 'a');
  await expect(page.locator('#download-progress')).toContainText('已完成 1 / 2 個檔案');
  await page.getByRole('button', { name: '取消下載' }).click();
  await expect(message(page)).toHaveText('已取消重新下載「a」，仍保留原本的版本。');
  await expect.poll(() => noteCaches(page)).toEqual(before);

  google.fault = ({ kind, id }) => (kind === 'media' && id === 'a-two.html' ? 401 : null);
  google.requests.length = 0;
  await redownload(page, 'a');
  await expect(page.locator('#download-message')).toContainText('授權已失效');
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  google.fault = () => null;
  google.delay = ({ kind }) => (kind === 'media' ? held : null);
  await page.getByRole('button', { name: '重新授權', exact: true }).click();
  await page.getByRole('button', { name: '返回清單' }).click();
  await openNote(page, 'a'); // 重新下載中仍可閱讀舊版
  release();
  await expect(page.locator('#reader-update')).toContainText('內容已更新');
});

test('the deployed download release upgrades without losing notes, positions or removal status', async ({ playwright, browserName, site, google }) => {
  google.files = [google.files[0]];
  addNote(google, 'a');
  addNote(google, 'b');
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = '156a3d9';
    const old = await launch();
    await synced(old, site);
    for (const id of ['a', 'b']) {
      await openNote(old, id);
      await back(old);
    }

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '重新載入' }).click()]);
    await expect(noteState(page, 'a')).toHaveText('已下載');
    removeNote(google, 'a');
    await sync(page, '同步完成。');
    await goTab(page, '離線');
    await expect(where(page, 'a')).toHaveText('雲端已移除');
    await goTab(page, '首頁');
    await expect(noteState(page, 'b')).toHaveText('已下載');
    await row(page, 'b').click();
    await expect(noteHeading(page)).toHaveText('b 舊');
  });
});
