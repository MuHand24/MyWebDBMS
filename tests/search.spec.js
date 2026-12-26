// 工作單 09：搜尋與最近開啟。
import {
  test, expect, addNote, back, noteHeading, openNote, persistent, row, synced, syncButton, status,
  goTab,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const search = (page) => page.getByLabel('搜尋筆記名稱');
const results = (page) => page.locator('#result-entries .entry');
const resultNames = (page) => results(page).locator('.name');
const summary = (page) => page.locator('#results-summary');
const clearSearch = (page) => page.getByRole('button', { name: '清除搜尋' });
const recent = (page) => page.locator('#recent');
const recentNames = (page) => page.locator('#recent-entries .name');
const location = (page) => page.locator('#location');
const category = (page, name) => page.locator('#entries .entry.category').filter({ hasText: name });

test('search covers every category and this device, ignoring case and width, offline', async ({ context, page, site, google }) => {
  google.files = [google.files[0], entry('course', '課程/', FAKE_ROOT_ID), entry('deep', '進階/', 'course')];
  addNote(google, 'a', 'React 入門筆記', 'deep');
  addNote(google, 'b', 'ＡＰＩ　設計', 'course'); // 全形英文與全形空白
  addNote(google, 'old', 'react 舊版');
  google.files.push(entry('single', 'Redux.html', FAKE_ROOT_ID));
  for (let i = 0; i < 30; i += 1) google.files.push(entry(`m${i}`, `項目${i}.html`, 'course'));
  google.pageSize = 100;
  await page.setViewportSize({ width: 375, height: 667 });
  await synced(page, site);
  await openNote(page, 'react 舊版');
  await back(page);
  google.files = google.files.filter((file) => file.id !== 'old' && !file.parents.includes('old'));
  await syncButton(page).click();
  await expect(status(page)).toHaveText('同步完成。');
  await category(page, '課程').click();
  await context.setOffline(true);
  await page.reload();
  await category(page, '課程').click();
  google.requests.length = 0;

  await search(page).fill('REACT');
  await expect(resultNames(page)).toHaveText(['React 入門筆記', 'react 舊版']);
  await expect(results(page).locator('.path')).toHaveText(['我的筆記 / 課程 / 進階', '只存在這台裝置']);
  await expect(results(page).locator('.state')).toHaveText(['未下載', '雲端已移除']);
  await expect(page.locator('#browser')).toBeHidden();
  await expect(page.locator('#device')).toBeHidden();
  await expect(recent(page)).toBeHidden();

  await search(page).fill('  筆記　ｒｅａ '); // 多個詞都要符合
  await expect(resultNames(page)).toHaveText(['React 入門筆記']);
  await search(page).fill('api 設計');
  await expect(resultNames(page)).toHaveText(['ＡＰＩ　設計']);
  await search(page).fill('react html'); // 副檔名與分類名稱不算
  await expect(summary(page)).toContainText('找不到名稱符合的筆記');
  await expect(summary(page)).toContainText('不包含內文');
  await expect(results(page)).toHaveCount(0);

  // 中文輸入法組字期間不篩選、不改寫輸入框。
  await search(page).fill('redux');
  await search(page).focus();
  const composed = await search(page).evaluate((box) => {
    box.value = 'reduxㄅ';
    box.dispatchEvent(new CompositionEvent('compositionstart'));
    box.dispatchEvent(new InputEvent('input', { isComposing: true, bubbles: true }));
    return [box.value, document.activeElement === box, document.querySelector('#result-entries').textContent];
  });
  expect(composed).toEqual(['reduxㄅ', true, expect.stringContaining('Redux')]);
  await search(page).evaluate((box) => {
    box.value = '項目';
    box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  await expect(results(page)).toHaveCount(30);

  // 從筆記返回後，搜尋與捲動位置保留。
  await search(page).fill('react');
  await page.setViewportSize({ width: 375, height: 260 });
  await results(page).nth(1).scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await results(page).nth(1).click();
  await expect(noteHeading(page)).toHaveText('react 舊版 舊');
  await back(page);
  await expect(search(page)).toHaveValue('react');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);

  // 未下載的結果和清單一樣，點了進下載畫面。
  await results(page).first().click();
  await expect(page.locator('#download-message')).toContainText('下載筆記需要網路連線');
  await page.getByRole('button', { name: '返回清單' }).click();
  await clearSearch(page).click();
  await expect(search(page)).toHaveValue('');
  await expect(search(page)).toBeFocused();
  await expect(page.locator('#results')).toBeHidden();
  await expect(location(page)).toHaveText('目前位置：我的筆記 / 課程');
  expect(google.requests).toEqual([]);
});

test('recent notes are ordered, unique, limited, survive restarts and never break', async ({ playwright, browserName, site, google }) => {
  google.files = [google.files[0]];
  google.pageSize = 100;
  const ids = Array.from({ length: 11 }, (_, i) => `n${i}`);
  for (const id of ids) addNote(google, id);
  await persistent({ playwright, browserName }, async (launch) => {
    const first = await launch();
    await synced(first, site);
    await expect(recent(first)).toBeHidden();
    google.fault = ({ kind }) => (kind === 'media' ? 404 : null);
    await row(first, 'n0').click(); // 沒打開成功不記錄
    await expect(first.locator('#download-message')).toContainText('雲端找不到');
    await first.getByRole('button', { name: '返回清單' }).click();
    await expect(recent(first)).toBeHidden();
    google.fault = () => null;
    for (const id of ids) {
      await openNote(first, id);
      await back(first);
    }
    await expect(recentNames(first)).toHaveText([...ids].reverse().slice(0, 10));
    await openNote(first, 'n5');
    await back(first);

    const page = await launch();
    google.change('n5', { name: '改名後' });
    await page.goto(site.url);
    await expect(recentNames(page)).toHaveText(['n5', 'n10', 'n9', 'n8', 'n7', 'n6', 'n4', 'n3', 'n2', 'n1']);
    // n9 雲端移除但本機還在；n8 刪掉本機副本但仍在目錄；n7 兩邊都沒有。
    await page.getByRole('button', { name: '設定' }).click();
    for (const id of ['n8', 'n7']) {
      await page.getByRole('button', { name: `清除本機筆記：${id}`, exact: true }).click();
      await page.getByRole('button', { name: '清除', exact: true }).click();
      await expect(page.locator('#space-message')).toContainText(`「${id}」`);
    }
    await goTab(page, '首頁');
    google.files = google.files.filter((file) => !['n7', 'n9'].includes(file.id) && !['n7', 'n9'].includes(file.parents[0]));
    await syncButton(page).click();
    await expect(status(page)).toHaveText('同步完成。');
    await expect(recentNames(page)).toHaveText(['改名後', 'n10', 'n9', 'n8', 'n6', 'n4', 'n3', 'n2', 'n1']);
    await expect(recent(page).locator('.state').nth(2)).toHaveText('雲端已移除');
    await expect(recent(page).locator('.state').nth(3)).toHaveText('未下載');
    await page.getByRole('button', { name: /^顯示全部/ }).click();
    await recent(page).locator('.entry').nth(2).click();
    await expect(noteHeading(page)).toHaveText('n9 舊');
    await back(page);
    await expect(recentNames(page).first()).toHaveText('n9');

    await page.getByRole('button', { name: '清除最近紀錄' }).click();
    await expect(recent(page)).toBeHidden();
    await page.reload();
    await expect(row(page, 'n1')).toBeVisible();
    await expect(recent(page)).toBeHidden();
  });
});
