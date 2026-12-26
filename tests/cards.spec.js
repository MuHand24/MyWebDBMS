// 工作單 14：卡片式介面。
import {
  test, expect, addNote, back, cacheNames, entryNames, goTab, html, inMenu, keepSwitch, noteFrame, noteHeading, noteState,
  openMore, openNote, persistent, row, savedPosition, synced, syncButton, status, toggleKeep,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const nav = (page) => page.locator('#nav');
const current = (page) => page.locator('#nav [aria-current="page"]');
const thumb = (page, name) => row(page, name).locator('.thumb');
const category = (page, name) => page.locator('#entries .entry.category')
  .filter({ has: page.locator('.name').getByText(name, { exact: true }) });
const scrollY = (page) => page.evaluate(() => Math.round(window.scrollY));

async function download(page, ...names) {
  for (const name of names) {
    await openNote(page, name);
    await back(page);
    await expect(noteState(page, name)).toHaveText('已下載');
  }
}

/** 分類「物理」裡有子分類「力學」，各一份筆記；根資料夾另有筆記「甲」。 */
function tree(google) {
  google.files = [google.files[0], entry('physics', '物理/', FAKE_ROOT_ID), entry('mechanics', '力學/', 'physics')];
  addNote(google, 'a', '甲');
  addNote(google, 'b', '乙', 'physics');
  addNote(google, 'c', '丙', 'mechanics');
}

test('the bottom bar appears after setup, marks the current tab and leaves while reading', async ({ page, site, google }) => {
  tree(google);
  await page.goto(site.url);
  await expect(page.getByRole('heading', { name: '首次設定' })).toBeVisible();
  await expect(nav(page)).toBeHidden();
  await expect(syncButton(page)).toHaveCount(0);
  await synced(page, site);
  await expect(nav(page).getByRole('button')).toHaveText(['首頁', '離線', '檔案', '設定']);
  for (const tab of ['離線', '檔案', '設定', '首頁']) {
    await goTab(page, tab);
    await expect(current(page)).toHaveText(tab);
    await expect(current(page)).toHaveCount(1);
  }
  await goTab(page, '設定');
  await expect(page.locator('#setup h3')).toHaveText(['筆記資料夾', '空間管理', '登出']);
  await expect(page.locator('#searchbar')).toBeHidden();
  await goTab(page, '首頁');
  await openNote(page, '甲');
  await expect(nav(page)).toBeHidden();
  await expect(syncButton(page)).toHaveCount(1); // 只剩閱讀器的
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '34px'));
  await back(page);
  const last = await nav(page).getByRole('button').last().boundingBox();
  expect(last.y + last.height).toBeLessThanOrEqual(844 - 34);
});

test('home shows recent notes, top categories with their note counts and top notes', async ({ page, site, google }) => {
  google.files = [google.files[0]];
  await synced(page, site);
  await expect(page.getByText('這個分類沒有筆記或子分類')).toBeVisible();
  await goTab(page, '離線');
  await expect(page.getByText('還沒有保留任何分類或筆記')).toBeVisible();
  await goTab(page, '首頁');

  tree(google);
  await syncButton(page).click();
  await expect(status(page)).toHaveText('同步完成。');
  await expect(entryNames(page)).toHaveText(['物理', '甲']);
  await expect(category(page, '物理').locator('.count')).toHaveText('2 份筆記');
  await expect(category(page, '物理').locator('svg')).toHaveCount(1);
  await expect(page.locator('#entries h2')).toHaveText(['分類', '筆記']);
  await expect(page.locator('#recent')).toBeHidden();
  await download(page, '甲');
  await expect(page.getByRole('heading', { name: '繼續閱讀' })).toBeVisible();
  await expect(page.locator('#recent .name')).toHaveText(['甲']);
  await page.getByRole('button', { name: '清除最近紀錄' }).click();
  await expect(page.locator('#recent')).toBeHidden();
});

test('files browse level by level, switch order and view and remember both', async ({ page, site, google }) => {
  tree(google);
  addNote(google, 'd', '丁', 'physics');
  await synced(page, site);
  await category(page, '物理').click();
  await expect(current(page)).toHaveText('檔案');
  await expect(entryNames(page)).toHaveText(['力學', '乙', '丁']);
  const up = page.getByRole('button', { name: '返回上層' });

  await page.getByRole('button', { name: /^排序：名稱升冪/ }).click();
  await expect(entryNames(page)).toHaveText(['力學', '丁', '乙']);
  await expect(page.getByRole('button', { name: /^排序：名稱降冪/ })).toBeVisible();
  await page.getByRole('button', { name: '改用清單顯示' }).click();
  await expect(thumb(page, '乙')).toBeHidden();
  const rows = await Promise.all(['乙', '丁'].map((name) => row(page, name).boundingBox()));
  expect(rows[0].x).toBe(rows[1].x);
  await expect(noteState(page, '乙')).toHaveText('未下載');

  // 首頁不受排序與檢視影響；切回「檔案」仍在原本的分類。
  await goTab(page, '首頁');
  await expect(entryNames(page)).toHaveText(['物理', '甲']);
  await expect(thumb(page, '甲')).toBeVisible();
  await goTab(page, '檔案');
  await expect(page.locator('#location')).toHaveText('目前位置：我的筆記 / 物理');
  await up.click();
  await expect(up).toBeHidden();

  await page.reload();
  await goTab(page, '檔案');
  await expect(page.getByRole('button', { name: /^排序：名稱降冪/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '改用卡片顯示' })).toBeVisible();
  await expect(thumb(page, '甲')).toBeHidden();
});

test('offline lists what the user chose to keep', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggleKeep(page, '物理');
  await toggleKeep(page, '甲');
  await expect(category(page, '物理').locator('.badge.kept')).toHaveText('保留');
  await expect(row(page, '甲').locator('.badge.kept')).toHaveText('保留');
  await goTab(page, '離線');
  await expect(page.locator('#kept .name')).toHaveText(['物理', '甲']);
  await page.locator('#kept .entry.category').click();
  await expect(current(page)).toHaveText('檔案');
  await expect(entryNames(page)).toHaveText(['力學', '乙']);
  await inMenu(page, '乙', () => expect(keepSwitch(page, '乙（因上層分類「物理」而保留，不能單獨取消）')).toBeDisabled());
  await goTab(page, '離線');
  await toggleKeep(page, '甲');
  await expect(page.locator('#kept .name')).toHaveText(['物理']);
});

test('search works on home and files and returning from a note restores tab, category and scroll', async ({ page, site, google }) => {
  tree(google);
  for (let i = 0; i < 20; i += 1) google.files.push(entry(`m${i}`, `項目${i}.html`, 'physics'));
  google.pageSize = 100;
  await synced(page, site);
  await category(page, '物理').click();
  await page.getByLabel('搜尋筆記名稱').fill('丙');
  await expect(page.locator('#result-entries .name')).toHaveText(['丙']);
  await page.getByRole('button', { name: '清除搜尋' }).click();

  await row(page, '項目9').scrollIntoViewIfNeeded();
  const before = await scrollY(page);
  expect(before).toBeGreaterThan(100);
  const place = (await row(page, '項目9').boundingBox()).y;
  await openNote(page, '項目9');
  await back(page);
  await expect(current(page)).toHaveText('檔案');
  await expect(page.locator('#location')).toHaveText('目前位置：我的筆記 / 物理');
  await expect.poll(async () => (await row(page, '項目9').boundingBox()).y).toBe(place);
  // 各分頁記住自己的位置。
  await goTab(page, '首頁');
  expect(await scrollY(page)).toBe(0);
  await goTab(page, '檔案');
  expect(await scrollY(page)).toBe(before);
});

test('cards explain their state and the menu keeps, redownloads and deletes', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await expect(thumb(page, '甲')).toHaveText('點一下下載');
  // 用鍵盤開啟：關閉後焦點回到同一顆「⋯」（WebKit 用滑鼠按按鈕本來就不給焦點）。
  await page.getByRole('button', { name: '更多動作：甲', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: '重新下載全部檔案' })).toBeHidden();
  await expect(page.getByRole('button', { name: '刪除本機副本' })).toBeHidden();
  await page.locator('#menu-close').click();
  await expect(page.getByRole('button', { name: '更多動作：甲', exact: true })).toBeFocused();

  await row(page, '甲').click(); // 點卡片即下載並開啟
  await expect(noteHeading(page)).toHaveText('甲 舊');
  await back(page);
  await expect(noteState(page, '甲')).toHaveText('已下載');
  await expect(row(page, '甲').locator('.state svg')).toBeVisible();

  // 有更新：圖示加文字，不只靠顏色。
  google.change('a-two.html', { content: 'x' });
  google.fault = ({ kind, id }) => (kind === 'media' && id === 'a-two.html' ? 404 : null);
  await syncButton(page).click();
  await expect(noteState(page, '甲')).toHaveText('有更新');
  await expect(row(page, '甲').locator('.state .badge-text')).toBeVisible();
  await expect(syncButton(page)).toBeEnabled();
  google.fault = () => null;

  await toggleKeep(page, '甲');
  await openMore(page, '甲');
  await expect(page.getByRole('button', { name: '重新下載全部檔案' })).toBeVisible();
  await page.getByRole('button', { name: '刪除本機副本' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('設為離線保留，下次同步會重新下載');
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(noteState(page, '甲')).toHaveText('未下載');
  await expect(row(page, '甲').locator('.badge.kept')).toHaveText('保留');
  await expect.poll(() => cacheNames(page, 'note:')).toEqual([]);
});

test('the reader menu keeps the note or downloads it again', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await openNote(page, '甲');
  const more = page.getByRole('button', { name: '更多動作', exact: true });
  await more.click();
  await expect(page.getByRole('button', { name: '刪除本機副本' })).toBeHidden();
  await keepSwitch(page, '甲').click();
  await expect(page.locator('#reader-update-text')).toContainText('已將「甲」設為離線保留');
  await more.click();
  await expect(keepSwitch(page, '甲')).toHaveAttribute('aria-pressed', 'true');
  google.requests.length = 0;
  await page.getByRole('button', { name: '重新下載全部檔案' }).click();
  await expect(page.locator('#note-message')).toHaveText('「甲」已重新下載。');
  await expect(page.locator('#reader iframe')).toHaveCount(0);
  expect(google.fetched()).toEqual(['a-index.html', 'a-two.html']);
});

/** 預覽與底色存在裝置上的資料。 */
const stored = (page) => page.evaluate(() => new Promise((resolve) => {
  indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
    const store = target.result.transaction('settings').objectStore('settings');
    const keys = store.getAllKeys(IDBKeyRange.bound('preview:', 'preview:\uffff'));
    keys.onsuccess = () => {
      target.result.close();
      resolve(keys.result);
    };
  };
}));
const background = (locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor);

test('a preview shows the opening text and background, follows updates and goes with the note', async ({ page, site, google }) => {
  tree(google);
  google.change('a-index.html', {
    content: html('<style>body{background:rgb(20, 38, 60);color:white}</style><h1>三大正規化</h1><p>1NF 欄位<br>2NF 相依</p><script>document.title = "x";</script>'),
  });
  await synced(page, site);
  await download(page, '甲');
  await expect(thumb(page, '甲').locator('span')).toHaveText(['三大正規化', '1NF 欄位', '2NF 相依']);
  await expect.poll(() => background(thumb(page, '甲'))).toBe('rgb(20, 38, 60)');
  await expect(thumb(page, '甲')).toHaveCSS('color', 'rgb(220, 233, 248)');
  await expect(thumb(page, '甲')).toHaveAttribute('aria-hidden', 'true');
  expect(await stored(page)).toEqual(['preview:a']);
  await page.reload();
  await expect.poll(() => background(thumb(page, '甲'))).toBe('rgb(20, 38, 60)');

  // 更新後預覽跟著更新；還沒再開啟前用預設底色。
  google.change('a-index.html', { content: html('<h2>新標題</h2><div>新內文</div>') });
  await syncButton(page).click();
  await expect(status(page)).toHaveText('同步完成。已更新 1 份筆記。');
  await expect(thumb(page, '甲').locator('span')).toHaveText(['新標題', '新內文']);
  expect(await background(thumb(page, '甲'))).toBe('rgb(255, 255, 255)');

  await openMore(page, '甲');
  await page.getByRole('button', { name: '刪除本機副本' }).click();
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(thumb(page, '甲')).toHaveText('點一下下載');
  await expect.poll(() => stored(page)).toEqual([]);

  await download(page, '甲');
  await expect.poll(() => stored(page)).toEqual(['preview:a']);
  await goTab(page, '設定');
  await page.getByRole('button', { name: '清除全部本機筆記' }).click();
  await page.getByRole('button', { name: '全部清除' }).click();
  await expect.poll(() => stored(page)).toEqual([]);
});

test('only an opaque rgb colour from storage is used for a preview', async ({ page, site, google }) => {
  tree(google);
  google.change('a-index.html', { content: html('<style>body{background:rgba(1, 2, 3, 0.5)}</style><p>半透明</p>') });
  await synced(page, site);
  await download(page, '甲');
  await expect(thumb(page, '甲')).toHaveText('半透明');
  expect(await background(thumb(page, '甲'))).toBe('rgb(255, 255, 255)');
});

test('making a preview never runs the note or loads anything from it', async ({ page, site, google, external }) => {
  const evil = external.origin;
  google.files = [google.files[0]];
  google.files.push(entry('evil', '惡意.html', FAKE_ROOT_ID, {
    content: html(`<title>x</title><link rel="stylesheet" href="${evil}/a.css"><style>@import "${evil}/b.css";</style>
      <script>parent.pwned = 1; window.pwned = 1; fetch("${evil}/script")</script>
      <script src="${evil}/c.js"></script>
      <p>安全的文字 &lt;img src=x onerror=parent.pwned=2&gt;</p>
      <img src="x" onerror="window.pwned = 3; parent.pwned = 3"><img src="${evil}/d.png">
      <iframe src="${evil}/frame"></iframe><video src="${evil}/v.mp4"></video>
      <svg onload="window.pwned = 4"><text>向量文字</text></svg>
      <template><p>樣板文字</p></template><noscript>無腳本文字</noscript><p hidden>隱藏文字</p>`),
  }));
  // 只下載、不開啟：由保留後的同步下載。
  await synced(page, site);
  await toggleKeep(page, '惡意');
  const requested = [];
  page.on('request', (request) => requested.push(request.url()));
  await syncButton(page).click();
  await expect(thumb(page, '惡意').locator('span')).toHaveText(['安全的文字 <img src=x onerror=parent.pwned=2>']);
  await expect(page.locator('#home img, #home iframe, #home script')).toHaveCount(0);
  await (await fetch(`${external.origin}/control`)).arrayBuffer();
  expect(external.paths).toEqual(['/control']);
  expect(requested.filter((url) => url.startsWith(evil) || url.includes('/viewer/'))).toEqual([]);
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});

test('previews are made only for cards near the screen', async ({ page, site, google }) => {
  google.files = [google.files[0]];
  google.pageSize = 100;
  for (let i = 10; i < 40; i += 1) google.files.push(entry(`n${i}`, `${i}.html`, FAKE_ROOT_ID));
  await synced(page, site);
  await toggleKeep(page, '全部筆記');
  await goTab(page, '離線');
  await syncButton(page).click();
  await expect(status(page)).toHaveText(/^同步完成。/, { timeout: 20_000 });
  await goTab(page, '首頁');
  await expect(thumb(page, '10').locator('span')).toHaveText(['10.html']);
  await expect.poll(async () => (await stored(page)).length).toBeGreaterThan(2);
  expect((await stored(page)).length).toBeLessThan(20);
  await row(page, '39').scrollIntoViewIfNeeded();
  await expect(thumb(page, '39').locator('span')).toHaveText(['39.html']);
});

test('the sync button stays clear of the last card and of the messages and banner', async ({ page, site, google }) => {
  google.files = [google.files[0]];
  google.pageSize = 100;
  for (let i = 10; i < 30; i += 1) addNote(google, `n${i}`, `${i}`);
  await synced(page, site);
  const box = (selector) => page.locator(selector).boundingBox();
  const below = (a, b) => a.y + a.height <= b.y + 0.5;
  const last = page.locator('#entries .card').last();
  const bottom = () => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    await page.evaluate(() => { document.getElementById('update').hidden = false; });
    await toggleKeep(page, '10'); // 產生一則訊息
    await expect(page.locator('#sync-panel')).toBeVisible();
    await expect.poll(async () => {
      await bottom();
      return below(await last.boundingBox(), await box('#sync'));
    }).toBe(true);
    expect(below(await box('#sync'), await box('#sync-panel'))).toBe(true);
    expect(below(await box('#sync-panel'), await box('#update'))).toBe(true);
    if (size.width < 744) expect(below(await box('#update'), await box('#nav'))).toBe(true);
    await page.getByRole('button', { name: '收起訊息' }).click();
    await expect(page.locator('#sync-panel')).toBeHidden();
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});

test('progress can be cancelled from the floating panel on any list tab', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggleKeep(page, '全部筆記');
  google.fault = ({ kind }) => (kind === 'media' ? 'hang' : null);
  await syncButton(page).click();
  for (const tab of ['首頁', '離線', '檔案']) {
    await goTab(page, tab);
    await expect(page.locator('#sync-progress')).toBeInViewport();
  }
  await page.getByRole('button', { name: '取消同步' }).click();
  await expect(status(page)).toContainText('已取消同步');
});

const CARDLESS = '8baa2aa'; // 已部署的左右雙欄版本

test('upgrading from the two pane release keeps notes, marks, recent list, position and folder offline', async ({ playwright, browserName, site, google }) => {
  google.change('trip', { content: '<!DOCTYPE html><meta charset="utf-8"><h1>旅行</h1><div style="height:3000px"></div>' });
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = CARDLESS;
    const old = await launch();
    await synced(old, site);
    await old.locator('#entries li').filter({ hasText: '旅行 清單' }).locator('.keep').click();
    await openNote(old, '旅行 清單');
    await expect(noteHeading(old)).toHaveText('旅行');
    await old.frameLocator('#reader iframe').locator(':root').evaluate(() => window.scrollTo(0, 900));
    await old.locator('#reader-back').press('Enter');
    await expect.poll(() => savedPosition(old, 'trip')).toBe(900); // 寫完才關閉舊版

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '重新載入' }).click()]);
    await expect(nav(page)).toBeVisible();

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await expect(noteState(offline, '旅行 清單')).toHaveText('已下載');
    await expect(offline.locator('#recent .name')).toHaveText(['旅行 清單']);
    await expect(thumb(offline, '旅行 清單')).toHaveText('旅行');
    await inMenu(offline, '旅行 清單', () => expect(keepSwitch(offline, '旅行 清單')).toHaveAttribute('aria-pressed', 'true'));
    await openNote(offline, '旅行 清單');
    await expect.poll(() => noteFrame(offline).locator(':root').evaluate(() => window.scrollY)).toBe(900);
    await offline.locator('#reader-back').press('Enter');
    await goTab(offline, '設定');
    await expect(offline.getByLabel('筆記根資料夾連結或 ID')).toHaveValue(FAKE_ROOT_ID);
  });
});
