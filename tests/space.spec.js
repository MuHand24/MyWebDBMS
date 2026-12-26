// 工作單 11：空間管理與登出。
import {
  test, expect, addNote, back, cacheNames, noteHeading, noteState, openNote, row, setup, status, synced, syncButton,
  goTab, inMenu, keepSwitch, toggleKeep,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID, FAKE_TOKEN } from './server.js';

const settings = (page) => page.getByRole('button', { name: '設定', exact: true }).click();
const leaveSettings = (page) => goTab(page, '首頁');
const rows = (page) => page.locator('#space-entries li');
const rowNames = (page) => rows(page).locator('.name');
const spaceMessage = (page) => page.locator('#space-message');
const clearOne = (page, name) => page.getByRole('button', { name: `清除本機筆記：${name}`, exact: true }).click();
const clearAll = (page) => page.getByRole('button', { name: '清除全部本機筆記' }).click();
const dialog = (page) => page.getByRole('alertdialog');
const confirm = (page, name) => dialog(page).getByRole('button', { name, exact: true }).click();
const noteCaches = (page) => cacheNames(page, 'note:');
const signOut = (page) => page.getByRole('button', { name: '登出', exact: true }).click();
const signOutStatus = (page) => page.locator('#signout-status');
const revokeLink = (page) => page.getByRole('link', { name: '到 Google 帳戶檢查或撤銷授權' });

async function sync(page, expected = /^同步完成。/) {
  await syncButton(page).click();
  await expect(status(page)).toHaveText(expected);
}

/** 只留根資料夾與指定的筆記。 */
function onlyNotes(google, ...ids) {
  google.files = [google.files[0]];
  for (const id of ids) addNote(google, id);
}

async function download(page, ...names) {
  for (const name of names) {
    await openNote(page, name);
    await back(page);
    await expect(noteState(page, name)).toHaveText('已下載');
  }
}

/** 裝置上主程式以外還留著什麼。 */
const leftovers = (page) => page.evaluate(async () => {
  const database = await new Promise((resolve) => {
    const open = indexedDB.open('mywebdbms');
    open.onsuccess = () => resolve(open.result);
  });
  const count = (name) => new Promise((resolve) => {
    const request = database.transaction(name).objectStore(name).count();
    request.onsuccess = () => resolve(request.result);
  });
  const result = {
    records: await count('notes') + await count('settings'),
    caches: (await caches.keys()).filter((name) => !name.startsWith('shell-')),
    local: localStorage.length,
  };
  database.close();
  return result;
});

test('sizes are listed and notes can be cleared one by one or all at once', async ({ context, page, site, google }) => {
  onlyNotes(google, 'small', 'gone', 'later');
  google.files.push(entry('course', '課程/', FAKE_ROOT_ID));
  addNote(google, 'in', '課內', 'course');
  google.change('small-two.html', { content: 'x' });
  google.change('gone-two.html', { content: 'x'.repeat(5000) });
  await synced(page, site);
  await download(page, 'small', 'gone');
  await toggleKeep(page, 'small');
  await toggleKeep(page, '課程');
  // 開始同步後，「下次同步時下載」的訊息就清掉。
  await expect(page.locator('#note-message')).toContainText('尚未下載的 1 份筆記會在下次同步時下載');
  const all = google.files;
  google.files = all.filter((file) => file.id !== 'gone' && !file.parents.includes('gone'));
  await sync(page, '同步完成。已下載 1 份筆記。');
  await expect(page.locator('#note-message')).toBeEmpty();

  await settings(page);
  await expect(rowNames(page)).toHaveText(['gone', '課內', 'small']); // 由大到小
  await expect(rows(page).locator('.state')).toHaveText(['5.0 KB', /^\d+ B$/, /^\d+ B$/]);
  await expect(rows(page).locator('.path')).toHaveText(['雲端已移除', '我的筆記 / 課程', '我的筆記']);
  await expect(page.locator('#space-usage')).toContainText(/估計總用量：.+（瀏覽器的估計值/);
  await expect(page.locator('#space-persist')).toContainText(/持久儲存：(已獲准|未獲准)/);
  await page.evaluate(() => {
    // 改原型：WebKit 可能回收 navigator.storage 的包裝物件，掛在上面的屬性會消失。
    StorageManager.prototype.estimate = () => Promise.reject(new Error('no'));
    StorageManager.prototype.persisted = () => Promise.resolve(true);
  });
  await leaveSettings(page);
  await settings(page);
  await expect(page.locator('#space-usage')).toContainText(/估計總用量：[\d.]+ KB（瀏覽器無法提供估計，這是各筆記大小的加總）/);
  await expect(page.locator('#space-persist')).toHaveText('持久儲存：已獲准。');

  // 因分類而保留：說明清楚，沒有取消整個分類的選項；取消時什麼都不做。
  await clearOne(page, '課內');
  await expect(dialog(page)).toContainText('不會影響 Google Drive');
  await expect(dialog(page)).toContainText('分類「課程」，下次同步會重新下載；這裡不會取消分類的保留');
  await expect(dialog(page).getByRole('checkbox')).toBeHidden();
  await expect(dialog(page).getByRole('button', { name: '取消' })).toBeFocused();
  await confirm(page, '取消');
  await expect(rows(page)).toHaveCount(3);

  await clearAll(page);
  await expect(dialog(page)).toContainText('全部 3 份本機筆記，並停止進行中的下載與同步');
  await expect(dialog(page)).toContainText('其中 1 份「雲端已移除」，清除後無法復原');
  await expect(dialog(page)).toContainText('有 1 份筆記本身設為離線保留');
  await expect(dialog(page)).toContainText('有 1 份因分類設為離線保留');
  await confirm(page, '取消');

  await clearOne(page, 'gone');
  await expect(dialog(page)).toContainText('這份筆記「雲端已移除」，清除後無法復原');
  await confirm(page, '清除');
  await expect(rowNames(page)).toHaveText(['課內', 'small']);

  // 不勾選：保留標記還在，下次同步重新下載。
  await clearOne(page, 'small');
  await expect(dialog(page)).toContainText('這份筆記設為離線保留，下次同步會重新下載');
  await confirm(page, '清除');
  await expect(spaceMessage(page)).toHaveText('已清除「small」的本機副本。');
  await leaveSettings(page);
  await sync(page, '同步完成。已下載 1 份筆記。');

  // 勾選：一併取消自己的標記。分類的標記不動。
  await settings(page);
  await clearOne(page, 'small');
  await dialog(page).getByRole('checkbox', { name: '一併取消這份筆記的離線保留' }).check();
  await confirm(page, '清除');
  await expect(rowNames(page)).toHaveText(['課內']);
  await leaveSettings(page);
  await inMenu(page, 'small', () => expect(keepSwitch(page, 'small')).toHaveAttribute('aria-pressed', 'false'));
  await inMenu(page, '課程', () => expect(keepSwitch(page, '課程')).toHaveAttribute('aria-pressed', 'true'));

  // 清除全部時停下進行中的同步與下載。
  await toggleKeep(page, 'later');
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'later-two.html' ? 'hang' : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toContain('later-two.html');
  await settings(page);
  await clearAll(page);
  await confirm(page, '全部清除');
  await expect(spaceMessage(page)).toHaveText('已清除 1 份本機筆記。');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('#space-empty')).toBeVisible();
  await expect.poll(() => noteCaches(page)).toEqual([]);
  await leaveSettings(page);
  await expect(status(page)).toHaveText('已停止進行中的同步。');
  await expect(syncButton(page)).toBeEnabled();

  await context.setOffline(true);
  await page.reload();
  await expect(noteState(page, 'small')).toHaveText('未下載');
  await inMenu(page, 'later', () => expect(keepSwitch(page, 'later')).toHaveAttribute('aria-pressed', 'true'));
  await settings(page);
  await expect(page.locator('#folder-input')).toHaveValue(FAKE_ROOT_ID);
});

test('clearing is safe for another tab that is reading or downloading', async ({ context, page, site, google }) => {
  onlyNotes(google, 'a', 'b');
  await synced(page, site);
  await download(page, 'a');
  const reader = await context.newPage();
  await reader.goto(site.url);
  await openNote(reader, 'a');
  const downloader = await context.newPage();
  await downloader.goto(site.url);
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'b-two.html' ? 'hang' : null);
  await row(downloader, 'b').click();
  await expect.poll(() => google.fetched()).toContain('b-two.html');

  await settings(page);
  await clearAll(page);
  await confirm(page, '全部清除');
  await expect(spaceMessage(page)).toHaveText('已清除 1 份本機筆記。');
  await expect(downloader.locator('#library')).toBeVisible();
  await expect(noteState(downloader, 'b')).toHaveText('未下載');
  // 開著的那一版讀完為止。
  await expect(reader.locator('#reader-update-text')).toContainText('本機副本已刪除');
  await reader.frameLocator('#reader iframe').getByRole('link', { name: '下一頁' }).click();
  await expect(noteHeading(reader)).toHaveText('a 第二頁');
  await back(reader);
  await expect.poll(() => noteCaches(page)).toEqual([]);
});

test('running out of space points to storage management', async ({ page, site, google }) => {
  onlyNotes(google, 'a', 'b');
  await synced(page, site);
  await download(page, 'a');
  await page.evaluate(() => {
    Cache.prototype.put = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));
  });
  const manage = page.getByRole('button', { name: '管理空間' });
  await row(page, 'b').click();
  await expect(page.locator('#download-message')).toContainText('裝置空間不足');
  await manage.click();
  await expect(rowNames(page)).toHaveText(['a']);
  await leaveSettings(page);
  await toggleKeep(page, 'b');
  await sync(page, /裝置空間不足/);
  await manage.click();
  await expect(page.getByRole('heading', { name: '空間管理' })).toBeInViewport();
  await leaveSettings(page);

  google.change('a-two.html', { content: '新' });
  await openNote(page, 'a');
  await page.locator('#reader-sync').click();
  await expect(page.locator('#reader-update-text')).toContainText('裝置空間不足');
  await manage.click();
  await expect(rowNames(page)).toHaveText(['a']); // 既有筆記不受影響
});

test('sign out revokes, drops the token and keeps notes readable; failures are reported', async ({ context, page, site, google }) => {
  onlyNotes(google, 'a', 'b');
  await synced(page, site);
  await download(page, 'a');
  // 需要授權的工作進行中就登出。
  await toggleKeep(page, 'b');
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'b-two.html' ? 'hang' : null);
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toContain('b-two.html');
  await settings(page);
  await expect(revokeLink(page)).toBeHidden();
  await signOut(page);
  await expect(signOutStatus(page)).toContainText('已登出');
  await expect(signOutStatus(page)).toContainText('Google 回報已撤銷授權');
  expect(google.revocations).toEqual([FAKE_TOKEN]);
  await expect(revokeLink(page)).toHaveAttribute('href', 'https://myaccount.google.com/connections');
  await leaveSettings(page);
  await expect(status(page)).toHaveText('已停止進行中的同步。');
  await expect(noteState(page, 'b')).toHaveText('未下載');
  await expect.poll(() => noteCaches(page)).toHaveLength(1);
  google.fault = () => null;
  await openNote(page, 'a');
  await back(page);

  // token 已丟棄：下一次下載要重新登入。
  const signIns = await page.evaluate(() => window.gisRequests);
  await download(page, 'b');
  expect(await page.evaluate(() => window.gisRequests)).toBe(signIns + 1);

  await page.clock.install();
  for (const [mode, message] of [['error', '撤銷授權失敗'], ['silent', '無法確認授權是否已撤銷']]) {
    google.revokeMode = mode;
    await sync(page); // 重新取得 token
    await settings(page);
    google.requests.length = 0;
    await signOut(page);
    if (mode === 'silent') {
      await expect.poll(() => google.revocations.length).toBe(3);
      await page.clock.fastForward(10_000);
    }
    await expect(signOutStatus(page)).toContainText(message);
    await leaveSettings(page);
    const again = await page.evaluate(() => window.gisRequests);
    await sync(page);
    expect(await page.evaluate(() => window.gisRequests)).toBe(again + 1);
  }

  // 離線時 GIS 也會回報成功，不能照抄。
  await context.setOffline(true);
  await settings(page);
  await signOut(page);
  await expect(signOutStatus(page)).toContainText('目前離線，沒有撤銷');
  await context.setOffline(false);
  await leaveSettings(page);

  // 重開後記憶體裡沒有 token：不能假裝已撤銷。
  await page.reload();
  await settings(page);
  await signOut(page);
  await expect(signOutStatus(page)).toContainText('無法在這裡撤銷');
  await expect(revokeLink(page)).toBeVisible();
  expect(google.revocations).toHaveLength(3);
});

test('signing out with cleanup wipes the device and every tab', async ({ context, page, site, google }) => {
  onlyNotes(google, 'a', 'b');
  await synced(page, site);
  await download(page, 'a');
  await toggleKeep(page, 'b');
  const all = google.files;
  google.files = all.filter((file) => file.id !== 'a' && !file.parents.includes('a'));
  google.fault = ({ kind }) => (kind === 'media' ? 'hang' : null);
  await syncButton(page).click();
  await expect.poll(() => google.fetched()).toContain('b-two.html');
  const other = await context.newPage();
  await other.goto(site.url);
  await goTab(other, '離線');
  await other.locator('#device-entries .entry').click();
  await expect(noteHeading(other)).toHaveText('a 舊');
  await other.evaluate(() => localStorage.setItem('note-data', '1'));

  await settings(page);
  await page.getByRole('checkbox', { name: /同時清除這台裝置上的筆記/ }).check();
  await signOut(page);
  await expect(dialog(page)).toContainText('其中 1 份「雲端已移除」，清除後無法復原');
  await confirm(page, '取消');
  expect(google.revocations).toEqual([]);
  await signOut(page);
  await confirm(page, '登出並清除');

  await expect(signOutStatus(page)).toContainText('本機資料已清除');
  await expect(page.locator('#setup-title')).toHaveText('首次設定');
  await expect(page.locator('#folder-input')).toHaveValue('');
  await expect(page.locator('#account')).toBeHidden();
  await expect(other.locator('#setup-title')).toHaveText('首次設定');
  await expect(other.locator('#signout-status')).toContainText('已在另一個分頁登出並清除本機資料');
  await expect(other.locator('#reader iframe')).toHaveCount(0);
  await expect(other.locator('#entries li, #device-entries li, #recent-entries li')).toHaveCount(0);
  await expect.poll(() => leftovers(page)).toEqual({ records: 0, caches: [], local: 0 });

  // 主程式仍可離線啟動。
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#setup-title')).toHaveText('首次設定');
  await context.setOffline(false);
  google.fault = () => null;
  await page.reload();
  await setup(page);
  await expect(status(page)).toHaveText('同步完成。');
  await expect(noteState(page, 'b')).toHaveText('未下載');
  await inMenu(page, 'b', () => expect(keepSwitch(page, 'b')).toHaveAttribute('aria-pressed', 'false'));
});

test('a repeated sign in is not revoked, but one finishing after sign out is', async ({ page, site, google }) => {
  await synced(page, site);
  await page.reload(); // 記憶體裡沒有 token
  await expect(syncButton(page)).toBeEnabled();
  // 連按兩次：兩個登入都會成功，第二個不能撤銷第一個正在使用的授權。
  await page.evaluate(() => {
    document.getElementById('sync').click();
    document.getElementById('sync').click();
  });
  await expect(status(page)).toHaveText(/^同步完成。/);
  expect(await page.evaluate(() => window.gisRequests)).toBe(2);
  expect(google.revocations).toEqual([]);

  await page.reload();
  await expect(syncButton(page)).toBeEnabled();
  await page.evaluate(() => {
    document.getElementById('sync').click();
    document.getElementById('signout').click();
  });
  await expect.poll(() => google.revocations).toEqual([FAKE_TOKEN]);
  await expect(status(page)).not.toHaveText(/同步完成/);
});

test('a slow write in another tab does not survive the cleanup', async ({ context, page, site, google }) => {
  onlyNotes(google, 'a');
  await synced(page, site);
  await download(page, 'a');
  const other = await context.newPage();
  // 另一個分頁的寫入比清除慢：資料庫開啟後 1 秒才繼續。
  await other.addInitScript(() => {
    Object.defineProperty(IDBRequest.prototype, 'onsuccess', {
      set(callback) {
        const wait = this instanceof IDBOpenDBRequest && window.slowStorage ? 1000 : 0;
        this.addEventListener('success', (event) => {
          if (wait) setTimeout(() => callback.call(this, event), wait);
          else callback.call(this, event);
        });
      },
    });
  });
  await other.goto(site.url);
  await goTab(other, '檔案');
  await other.getByRole('button', { name: '更多動作：a', exact: true }).click();

  await settings(page);
  await page.getByRole('checkbox', { name: /同時清除這台裝置上的筆記/ }).check();
  await signOut(page);
  await other.evaluate(() => { window.slowStorage = true; });
  await other.getByRole('button', { name: '離線保留：a', exact: true }).click();
  await confirm(page, '登出並清除');
  await expect(signOutStatus(page)).toContainText('本機資料已清除');
  await other.waitForTimeout(1500); // 慢的寫入此時都已落地
  expect(await leftovers(page)).toEqual({ records: 0, caches: [], local: 0 });
});
