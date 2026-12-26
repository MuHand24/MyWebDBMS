// 工作單 16：收藏。
import {
  test, expect, addNote, back, closeMenu, goTab, html, inMenu, keepSwitch, noteFrame, noteHeading, noteState, openMore,
  openNote, persistent, row, savedPosition, status, synced, syncButton, toggleKeep,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const section = (page) => page.locator('#favorites');
const names = (page) => page.locator('#favorites-entries .name');
const card = (page, name) => page.locator('#favorites-entries .entry')
  .filter({ has: page.locator('.name').getByText(name, { exact: true }) });
const star = (page) => page.locator('#reader-bar').getByRole('button', { name: '收藏', exact: true });
const more = (page) => page.getByRole('button', { name: '更多動作', exact: true });
const menuFavorite = (page) => page.locator('#menu-favorite');
const scrollY = (page) => page.evaluate(() => Math.round(window.scrollY));
const top = async (locator) => (await locator.boundingBox()).y;

/** 從卡片的「⋯」加入或取消收藏。 */
async function toggle(page, name, text = '加入收藏') {
  await openMore(page, name);
  await page.getByRole('button', { name: text, exact: true }).click();
}

/** 分類「物理」裡有一份筆記「乙」，根資料夾有「甲」與「丙」。 */
function tree(google) {
  google.files = [google.files[0], entry('physics', '物理/', FAKE_ROOT_ID)];
  addNote(google, 'a', '甲');
  addNote(google, 'b', '乙', 'physics');
  addNote(google, 'c', '丙');
}

const marks = (page) => page.evaluate(() => new Promise((resolve) => {
  indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
    const keys = target.result.transaction('settings').objectStore('settings')
      .getAllKeys(IDBKeyRange.bound('favorite:', 'favorite:\uffff'));
    keys.onsuccess = () => {
      target.result.close();
      resolve(keys.result);
    };
  };
}));

test('a card menu adds and removes a favorite without signing in, downloading or a network', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await expect(section(page)).toBeHidden();
  await page.reload(); // 重新開啟後記憶體裡沒有授權
  await expect(row(page, '甲')).toBeVisible();
  await site.stop();
  await google.stop();
  await page.context().setOffline(true);
  google.requests.length = 0;

  await toggle(page, '甲');
  await expect(names(page)).toHaveText(['甲']);
  await expect(page.getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
  await expect(row(page, '甲').locator('.badge.favorite')).toHaveText('收藏');
  await expect(row(page, '甲').locator('.badge.favorite svg.filled')).toBeVisible();
  await expect(row(page, '甲')).toHaveAccessibleName(/收藏/);
  await expect(row(page, '丙').locator('.badge.favorite')).toHaveCount(0);
  await expect(noteState(page, '甲')).toHaveText('未下載');
  await expect(page.locator('#note-message')).toContainText('收藏不會下載筆記');
  expect(google.requests).toEqual([]);

  await toggle(page, '甲', '取消收藏');
  await expect(section(page)).toBeHidden();
  await expect(row(page, '甲').locator('.badge.favorite')).toHaveCount(0);
  await expect.poll(() => marks(page)).toEqual([]);
});

test('favorites sit between recent and categories, sorted by name, and fold when there are many', async ({ page, site, google }) => {
  google.files = [google.files[0], entry('cat', '分類甲/', FAKE_ROOT_ID)];
  for (const [id, name] of [['n3', '3'], ['n1', '1'], ['n10', '10'], ['n2', '2']]) addNote(google, id, name);
  await synced(page, site);
  await openMore(page, '分類甲');
  await expect(menuFavorite(page)).toBeHidden(); // 分類不能收藏
  await closeMenu(page);
  for (const name of ['10', '3', '1', '2']) await toggle(page, name);
  await openNote(page, '3');
  await back(page);

  await expect(names(page)).toHaveText(['1', '2', '3', '10']);
  const order = await Promise.all([
    '#searchbar', '#recent', '#favorites', '#entries h2 >> nth=0', '#entries h2 >> nth=1',
  ].map((selector) => top(page.locator(selector))));
  expect(order).toEqual([...order].sort((a, b) => a - b));

  const all = page.locator('#favorites-all');
  await expect(all).toHaveText('顯示全部（4）');
  await expect(card(page, '3')).toBeHidden();
  await all.click();
  await expect(card(page, '10')).toBeVisible();
  await expect(all).toHaveAttribute('aria-expanded', 'true');
  await all.click();
  await expect(card(page, '3')).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(card(page, '10')).toBeVisible();
  await expect(all).toBeHidden();

  // 只在首頁，搜尋時讓位給結果。
  await page.getByLabel('搜尋筆記名稱').fill('1');
  await expect(section(page)).toBeHidden();
  await page.getByRole('button', { name: '清除搜尋' }).click();
  for (const tab of ['檔案', '離線', '設定']) {
    await goTab(page, tab);
    await expect(section(page)).toBeHidden();
  }
});

test('the reader star toggles the favorite offline and returning focuses the card it was opened from', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await openNote(page, '甲');
  await back(page);
  await site.stop();
  await google.stop();
  await page.context().setOffline(true);

  await openNote(page, '甲');
  await expect(star(page)).toHaveAttribute('aria-pressed', 'false');
  const box = await star(page).boundingBox();
  expect([box.width, box.height]).toEqual([44, 44]);
  const fill = () => star(page).locator('svg').evaluate((svg) => getComputedStyle(svg).fill);
  expect(await fill()).toBe('none');
  await star(page).press('Enter');
  await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await fill()).not.toBe('none'); // 空心與實心，不只靠顏色
  await more(page).click();
  await expect(menuFavorite(page)).toBeHidden(); // 閱讀中直接按星號
  await closeMenu(page);
  await back(page);
  await expect(names(page)).toHaveText(['甲']);

  await card(page, '甲').press('Enter');
  await expect(page.locator('#reader iframe')).toBeVisible();
  await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#reader-back').press('Enter');
  await expect(card(page, '甲')).toBeFocused();

  // 在閱讀中取消：回到分類裡的那一張。
  await card(page, '甲').press('Enter');
  await star(page).press('Enter');
  await page.locator('#reader-back').press('Enter');
  await expect(section(page)).toBeHidden();
  await expect(row(page, '甲')).toBeFocused();
});

test('the list stays where it was when favorites and recent change above it', async ({ page, site, google }) => {
  google.files = [google.files[0]];
  google.pageSize = 100;
  for (let i = 10; i < 40; i += 1) google.files.push(entry(`m${i}`, `${i}.html`, FAKE_ROOT_ID));
  await synced(page, site);

  // 在清單中段加入第一個收藏：上方多出一整區，眼前的卡片不動。
  await row(page, '30').evaluate((node) => node.scrollIntoView({ block: 'center' }));
  const place = await top(row(page, '30'));
  await toggle(page, '30');
  await expect(names(page)).toHaveText(['30']);
  await expect.poll(() => top(row(page, '30'))).toBeCloseTo(place, 0);

  // 從收藏開啟，「繼續閱讀」出現在它上方，返回後收藏卡片仍在原處。
  await toggle(page, '31');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate((y) => window.scrollTo(0, y), await top(section(page)) + 10);
  const before = await top(card(page, '31'));
  const scrolled = await scrollY(page);
  expect(scrolled).toBeGreaterThan(0);
  await card(page, '31').click();
  await expect(page.locator('#reader iframe')).toBeVisible();
  await back(page);
  await expect(page.locator('#recent')).toBeVisible();
  await expect.poll(() => top(card(page, '31'))).toBeCloseTo(before, 0);
});

test('removing a favorite from its own card keeps keyboard focus on the note', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggle(page, '甲');
  await page.getByRole('button', { name: '更多動作：甲（收藏）', exact: true }).press('Enter');
  await page.getByRole('button', { name: '取消收藏', exact: true }).press('Enter');
  await expect(section(page)).toBeHidden();
  await expect(page.getByRole('button', { name: '更多動作：甲', exact: true })).toBeFocused();
});

test('favorite and keep are independent', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggle(page, '甲');
  await inMenu(page, '甲', () => expect(keepSwitch(page, '甲')).toHaveAttribute('aria-pressed', 'false'));
  await goTab(page, '離線');
  await expect(page.locator('#kept')).toBeHidden();
  await goTab(page, '首頁');
  await toggleKeep(page, '丙');
  await expect(names(page)).toHaveText(['甲']);
  await toggleKeep(page, '甲');
  await toggle(page, '甲', '取消收藏');
  await inMenu(page, '甲', () => expect(keepSwitch(page, '甲')).toHaveAttribute('aria-pressed', 'true'));
  await expect(row(page, '甲').locator('.badge.kept')).toHaveText('保留');
});

test('an undownloaded favorite downloads when opened and stays after its local copy is deleted', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggle(page, '甲');
  await expect(card(page, '甲').locator('.thumb')).toHaveText('點一下下載');
  await card(page, '甲').click();
  await expect(noteHeading(page)).toHaveText('甲 舊');
  await back(page);
  await expect(card(page, '甲').locator('.state')).toHaveText('已下載');

  await openMore(page, '甲（收藏）');
  await page.getByRole('button', { name: '刪除本機副本' }).click();
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(card(page, '甲').locator('.state')).toHaveText('未下載');

  await expect(names(page)).toHaveText(['甲']);
});

test('clearing all local notes keeps the favorites', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggle(page, '甲');
  await openNote(page, '甲');
  await back(page);
  await goTab(page, '設定');
  await page.getByRole('button', { name: '清除全部本機筆記' }).click();
  await page.getByRole('button', { name: '全部清除' }).click();
  await expect(page.locator('#space-message')).toHaveText('已清除 1 份本機筆記。');
  await goTab(page, '首頁');
  await expect(names(page)).toHaveText(['甲']);
  await expect(card(page, '甲').locator('.state')).toHaveText('未下載');
});

test('a favorite follows rename and move, hides when removed without a copy and returns when restored', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggle(page, '甲');
  await toggle(page, '丙');
  await openNote(page, '丙');
  await back(page);

  google.change('a', { name: '新甲', parents: ['physics'] });
  google.change('c', { name: '新丙' });
  await syncButton(page).click();
  await expect(status(page)).toHaveText(/^同步完成。/);
  await expect(names(page)).toHaveText(['新丙', '新甲'].sort((a, b) => a.localeCompare(b, 'zh-Hant')));

  const saved = google.files;
  google.files = saved.filter((file) => !['a', 'c'].includes(file.id) && !['a', 'c'].includes(file.parents[0]));
  await syncButton(page).click();
  await expect(card(page, '新丙').locator('.state')).toHaveText('雲端已移除');
  await expect(names(page)).toHaveText(['新丙']); // 沒有本機副本的不顯示
  expect((await marks(page)).sort()).toEqual(['favorite:a', 'favorite:c']);

  google.files = saved;
  await syncButton(page).click();
  await expect(names(page)).toHaveCount(2);
});

test('two tabs see each other\'s favorites, on the list and in the reader', async ({ context, page, site, google }) => {
  tree(google);
  await synced(page, site);
  await openNote(page, '甲');
  const other = await context.newPage();
  await other.goto(site.url);
  await toggle(other, '甲');
  await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
  await star(page).click();
  await expect(section(other)).toBeHidden();
  await toggle(other, '丙');
  await back(page);
  await expect(names(page)).toHaveText(['丙']);
});

test('a favorite that cannot be saved is put back and says so', async ({ page, site, google }) => {
  tree(google);
  await synced(page, site);
  await openNote(page, '甲');
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function failing(value, key) {
      if (String(key).startsWith('favorite:')) throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await star(page).click();
  await expect(page.locator('#reader-update-text')).toContainText('無法把收藏保存到裝置');
  await expect(star(page)).toHaveAttribute('aria-pressed', 'false');
  await back(page);
  await toggle(page, '丙');
  await expect(page.locator('#note-message')).toContainText('無法把收藏保存到裝置');
  await expect(section(page)).toBeHidden();
});

test('signing out keeps favorites unless the local data is cleared too', async ({ context, page, site, google }) => {
  tree(google);
  await synced(page, site);
  await toggle(page, '甲');
  const other = await context.newPage();
  await other.goto(site.url);
  await expect(names(other)).toHaveText(['甲']);

  await goTab(page, '設定');
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await expect(page.locator('#signout-status')).toContainText('已登出');
  expect(await marks(page)).toEqual(['favorite:a']);

  const option = page.getByRole('checkbox', { name: /同時清除這台裝置上的筆記.*收藏/ });
  await option.check();
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('收藏');
  await page.getByRole('button', { name: '登出並清除' }).click();
  await expect(page.locator('#signout-status')).toContainText('本機資料已清除');
  expect(await marks(page)).toEqual([]);
  await expect(other.locator('#signout-status')).toContainText('清除本機資料');

  // 同一個資料夾重新設定，不會冒出舊的收藏。
  await synced(page, site);
  await expect(row(page, '甲')).toBeVisible();
  await expect(section(page)).toBeHidden();
  await expect(row(page, '甲').locator('.badge.favorite')).toHaveCount(0);
});

test('the reader toolbar fits a 320px screen with large text', async ({ page, site, google }) => {
  google.files = [google.files[0]];
  const long = '這是一份名稱相當長的筆記-abcdefghijklmnopqrstuvwxyz0123456789';
  addNote(google, 'a', long);
  await synced(page, site);
  await openNote(page, long);
  await page.setViewportSize({ width: 320, height: 568 });
  for (const font of ['', '200%']) {
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, font);
    const boxes = [];
    for (const id of ['#reader-back', '#reader-title', '#reader-favorite', '#reader-sync', '#reader-more']) {
      boxes.push(await page.locator(id).boundingBox());
    }
    boxes.reduce((left, box) => {
      expect(box.x).toBeGreaterThanOrEqual(left);
      return box.x + box.width - 0.5;
    }, 0);
    expect(boxes.at(-1).x + boxes.at(-1).width).toBeLessThanOrEqual(320);
    for (const box of boxes.filter((_, index) => index !== 1)) expect([box.width, box.height]).toEqual([44, 44]);
    expect(boxes[1].width).toBeGreaterThanOrEqual(60);
    expect(await page.locator('#reader-bar .bar-row').first().evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await expect(page.locator('#reader-title')).toHaveCSS('text-overflow', 'ellipsis');
  }
});

const BEFORE_FAVORITES = 'f3ba4ec'; // 目前已部署的版本

test('upgrading from the deployed search release keeps everything and offers favorites offline', async ({ playwright, browserName, site, google }) => {
  google.change('trip', { content: html('<h1>旅行</h1><p>獨特詞彙</p><div style="height:3000px"></div>') });
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = BEFORE_FAVORITES;
    const old = await launch();
    await synced(old, site);
    await toggleKeep(old, '旅行 清單');
    await openNote(old, '旅行 清單');
    await expect(noteHeading(old)).toHaveText('旅行');
    await noteFrame(old).locator(':root').evaluate(() => window.scrollTo(0, 900));
    await old.locator('#reader-back').press('Enter');
    await expect.poll(() => savedPosition(old, 'trip')).toBe(900); // 寫完才關閉舊版

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '重新載入' }).click()]);
    await expect(page.locator('#favorites')).toBeAttached();

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await expect(noteState(offline, '旅行 清單')).toHaveText('已下載');
    await expect(offline.locator('#recent .name')).toHaveText(['旅行 清單']);
    await expect(section(offline)).toBeHidden();
    await inMenu(offline, '旅行 清單', () => expect(keepSwitch(offline, '旅行 清單')).toHaveAttribute('aria-pressed', 'true'));
    await offline.getByLabel('搜尋筆記名稱').fill('獨特詞彙');
    await expect(offline.locator('#content-entries .hit')).toHaveCount(1);
    await offline.getByRole('button', { name: '清除搜尋' }).click();
    await toggle(offline, '旅行 清單');
    await expect(names(offline)).toHaveText(['旅行 清單']);
    await card(offline, '旅行 清單').click();
    await expect.poll(() => noteFrame(offline).locator(':root').evaluate(() => window.scrollY)).toBe(900);
    await offline.locator('#reader-back').press('Enter');
    await goTab(offline, '設定');
    await expect(offline.getByLabel('筆記根資料夾連結或 ID')).toHaveValue(FAKE_ROOT_ID);
  });
});
