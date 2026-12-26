// 工作單 15：全文搜尋。
import {
  test, expect, addNote, back, cacheNames, goTab, html, noteFrame, noteHeading, openNote, persistent, row, status,
  synced, syncButton, toggleKeep,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const search = (page) => page.getByLabel('搜尋筆記名稱與內容');
const nameResults = (page) => page.locator('#result-entries .name');
const hits = (page) => page.locator('#content-entries .hit');
const groups = (page) => page.locator('#content-entries .hit-group');
const groupNames = (page) => page.locator('#content-entries .hit-note');
const marks = (page) => page.locator('#content-entries mark');
const summary = (page) => page.locator('#content-summary');
const reload = (page) => page.getByRole('button', { name: '重新載入' });

/** 單檔筆記。 */
const single = (google, id, body, name = id) => google.files
  .push(entry(id, `${name}.html`, FAKE_ROOT_ID, { content: html(body) }));

/** 資料夾筆記，pages 是 { 相對路徑（不含子資料夾）: 內容 }。 */
function folder(google, id, pages, label = id) {
  google.files.push(entry(id, `${label}/`, FAKE_ROOT_ID), ...Object.entries(pages)
    .map(([name, body], i) => entry(`${id}-${i}`, name, id, { content: html(body) })));
}

function empty(google) {
  google.files = [google.files[0]];
  google.pageSize = 100;
}

/** 以「全部筆記」離線保留一次下載全部。 */
async function downloadAll(page, timeout = 60_000) {
  await toggleKeep(page, '全部筆記');
  await syncButton(page).click();
  await expect(status(page)).toContainText('同步完成。', { timeout });
  await goTab(page, '首頁');
}

/** 裝置上索引的鍵。 */
const indexed = (page) => page.evaluate(() => new Promise((resolve) => {
  indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
    const request = target.result.transaction('settings').objectStore('settings').getAllKeys();
    request.onsuccess = () => {
      target.result.close();
      resolve(request.result.filter((key) => key.startsWith('text:')).map((key) => key.slice(5)).sort());
    };
  };
}));

/** 讓建索引停在讀取筆記頁面之前，直到 window.releaseIndex()。只影響主程式頁面。 */
const holdIndex = (context) => context.addInitScript(() => {
  if (window !== window.top) return;
  let gate = new Promise((resolve) => { window.releaseIndex = resolve; });
  const original = CacheStorage.prototype.match;
  CacheStorage.prototype.match = async function match(request, options) {
    if (options?.cacheName?.startsWith('note:') && !sessionStorage.getItem('release')) await gate;
    return original.call(this, request, options);
  };
});

test('results are split into names and contents, per page, with marked context', async ({ context, page, site, google }) => {
  empty(google);
  single(google, 'apple', '<h1>水果</h1><p>這裡只談香蕉。</p>', '蘋果手冊');
  folder(google, 'jia', {
    'index.html': '<title>首頁標題</title><p>開頭。</p><p>我喜歡吃蘋果，每天一顆。</p>',
    'two.html': '<title>第二頁</title><p>蘋果派的做法</p>',
    'none.html': '<p>沒有關係</p>',
  }, '筆記甲');
  single(google, 'absent', '<p>蘋果</p>', '沒下載');
  await synced(page, site);
  for (const name of ['蘋果手冊', '筆記甲']) {
    await openNote(page, name);
    await back(page);
  }
  await context.setOffline(true);
  await page.reload();
  google.requests.length = 0;

  await search(page).fill('蘋果');
  await expect(page.locator('#results h2')).toHaveText(['名稱符合', '內容符合']);
  await expect(nameResults(page)).toHaveText(['蘋果手冊']);
  await expect(groupNames(page)).toHaveText(['筆記甲']);
  await expect(hits(page).locator('.hit-page')).toHaveText(['首頁標題', '第二頁']);
  await expect(hits(page).locator('.hit-snippet').first()).toContainText('我喜歡吃蘋果，每天一顆');
  await expect(marks(page)).toHaveText(['蘋果', '蘋果']);
  await expect(summary(page)).toContainText('另有 1 份尚未下載，沒有搜尋');
  await expect(summary(page)).not.toContainText('準備中');
  // 找不到時照實說。
  await search(page).fill('榴槤');
  await expect(summary(page)).toContainText('已下載筆記的內容中找不到');
  await expect(hits(page)).toHaveCount(0);
  await expect(page.locator('#results-summary')).toHaveText('找不到名稱符合的筆記。');
  await goTab(page, '離線');
  await expect(page.locator('#results')).toBeHidden();
  expect(google.requests).toEqual([]);
});

test('matching ignores case and width, needs every word on one page and marks the original text', async ({ page, site, google }) => {
  empty(google);
  folder(google, 'n', {
    // ㍿ 正規化後從 1 個字變 4 個字；ｶﾞ 由 2 個字變 1 個字。
    'index.html': '<title>甲</title><p>㍿㍿㍿ ｶﾞｲﾄﾞ 之後是 ＡＰＩ　Design 與 re<b>act</b>。</p>',
    'b.html': '<title>乙</title><p>只有 api</p>',
    'c.html': '<title>丙</title><p>只有 design</p>',
  });
  single(google, 'greek', '<p>ΟΔΟΣ</p>');
  await synced(page, site);
  await downloadAll(page);

  await search(page).fill('api design');
  await expect(hits(page).locator('.hit-page')).toHaveText(['甲']);
  await expect(marks(page)).toHaveText(['ＡＰＩ', 'Design']);
  await search(page).fill('React');
  await expect(marks(page)).toHaveText(['react']);
  await search(page).fill('ガイド');
  await expect(marks(page)).toHaveText(['ｶﾞｲﾄﾞ']);
  await search(page).fill('株式会社');
  await expect(marks(page)).toHaveText(['㍿', '㍿', '㍿']);
  await search(page).fill('οδοσ');
  await expect(groupNames(page)).toHaveText(['greek']);

  // 組字期間不搜尋。
  await search(page).fill('react');
  await expect(marks(page)).toHaveText(['react']);
  await search(page).evaluate((box) => {
    box.value = 'reactㄅ';
    box.dispatchEvent(new CompositionEvent('compositionstart'));
    box.dispatchEvent(new InputEvent('input', { isComposing: true, bubbles: true }));
  });
  await expect(marks(page)).toHaveText(['react']);
  await search(page).evaluate((box) => {
    box.value = 'design';
    box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  await expect(hits(page)).toHaveCount(2);
});

test('many matching pages are capped and counted', async ({ page, site, google }) => {
  empty(google);
  folder(google, 'big', Object.fromEntries(['index', 'p1', 'p2', 'p3', 'p4']
    .map((name) => [`${name}.html`, `<title>${name}</title><p>共同詞</p>`])));
  await synced(page, site);
  await downloadAll(page);
  await search(page).fill('共同詞');
  await expect(hits(page).locator('.hit-page')).toHaveText(['index', 'p1', 'p2']);
  await expect(page.locator('#content-entries .hit-more')).toHaveText('另有 2 頁也符合');
});

test('note contents are only ever plain text and run nothing', async ({ context, page, site, google, external }) => {
  empty(google);
  const evil = `${external.origin}/leak`;
  single(google, 'evil', `<title><img src=x onerror="top.pwned=1">標題</title>
    <script>window.top.pwned = 'script'; fetch('${evil}script')</script>
    <style>@import url(${evil}css);</style>
    <link rel="stylesheet" href="${evil}link">
    <img src="${evil}img" onerror="window.top.pwned = 'img'">
    <iframe src="${evil}frame"></iframe><svg onload="window.top.pwned = 'svg'"></svg>
    <p>危險字 &lt;img src="${evil}text" onerror="alert(1)"&gt; &lt;b&gt;不是粗體&lt;/b&gt;</p>`);
  await synced(page, site);
  await openNote(page, 'evil'); // 閱讀時筆記自己的程式受 CSP 限制
  await back(page);
  await page.reload();
  await page.evaluate(() => { delete window.pwned; });
  external.paths.length = 0;
  const dialogs = [];
  context.on('page', (opened) => dialogs.push(opened));
  page.on('dialog', (dialog) => { dialogs.push(dialog); dialog.dismiss(); });

  await search(page).fill('危險字');
  await expect(hits(page).locator('.hit-snippet')).toContainText('<img src="');
  await expect(hits(page).locator('.hit-snippet')).toContainText('危險字 <img');
  await expect(hits(page).locator('.hit-page')).toContainText('<img src=x onerror=');
  await expect(page.locator('#content-entries :is(img, script, iframe, b, svg, style, link)')).toHaveCount(0);
  await search(page).fill('fetch'); // 程式碼不算內容
  await expect(summary(page)).toContainText('內容中找不到');
  await search(page).fill('<b>');
  await expect(marks(page)).toHaveText(['<b>']);
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
  expect(external.paths).toEqual([]);
  expect(dialogs).toEqual([]);
});

test('a content result opens its page at the match and returning keeps the results', async ({ page, site, google }) => {
  empty(google);
  const gap = '<div style="height:2000px"></div>';
  folder(google, 'long', {
    'index.html': `<title>首頁</title><h1>首頁</h1>${gap}`,
    'two words.html': `<title>第二頁</title><h1>第二頁</h1>${gap}<p id="t">藏在 <b>深</b>處的寶藏</p>${gap}`,
  });
  single(google, 'inner', `<style>html,body{margin:0;height:100%;overflow:hidden}main{height:100%;overflow:auto}</style>
    <main><h1>內層</h1>${gap}<p id="t">另一個寶藏</p>${gap}</main>`);
  single(google, 'gone', `<h1>消失</h1>${gap}<p id="t">短暫寶藏</p>${gap}
    <script>document.getElementById('t').textContent = 'x';</script>`);
  for (let i = 0; i < 12; i += 1) single(google, `filler${i}`, '<p>寶藏</p>');
  await synced(page, site);
  await downloadAll(page);
  const where = () => noteFrame(page).locator('#t').evaluate((node) => {
    const { top, bottom } = node.getBoundingClientRect();
    const bar = window.parent.document.getElementById('reader-bar').getBoundingClientRect().bottom;
    const frame = window.frameElement.getBoundingClientRect().top;
    return top + frame >= bar - 1 && bottom <= window.innerHeight;
  });
  const dom = () => noteFrame(page).locator('body').evaluate((body) => body.querySelectorAll('mark').length);

  await page.reload(); // 清掉同步訊息：它稍後自己收起時頁面高度會變
  // 上次讀到別的位置，搜尋位置仍優先。
  await openNote(page, 'long');
  await noteFrame(page).locator('body').evaluate(() => window.scrollTo(0, 500));
  await page.locator('#reader-back').press('Enter'); // 工具列已隨捲動收起

  await search(page).fill('寶藏');
  await expect(hits(page)).toHaveCount(15);
  const target = hits(page).filter({ hasText: '藏在 深處的寶藏' });
  await target.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  const before = await page.evaluate(() => Math.round(window.scrollY));
  expect(before).toBeGreaterThan(0);
  await target.click();
  await expect(noteHeading(page)).toHaveText('第二頁');
  await expect.poll(where).toBe(true);
  expect(await dom()).toBe(0);
  await back(page);
  await expect(search(page)).toHaveValue('寶藏');
  await expect(hits(page)).toHaveCount(15);
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(before);
  await expect(target).toBeFocused();

  await hits(page).filter({ hasText: '另一個寶藏' }).click();
  await expect(noteHeading(page)).toHaveText('內層');
  await expect.poll(where).toBe(true);
  await back(page);

  // 畫面上找不到時停在頁首。
  await hits(page).filter({ hasText: '短暫寶藏' }).click();
  await expect(noteHeading(page)).toHaveText('消失');
  await expect(noteFrame(page).locator('#t')).toHaveText('x');
  await page.waitForTimeout(1500);
  expect(await noteFrame(page).locator('body').evaluate(() => window.scrollY)).toBe(0);
});

test('the index follows note versions, deletions and clearing', async ({ page, site, google }) => {
  empty(google);
  single(google, 'a', '<p>舊詞彙</p>');
  single(google, 'b', '<p>保留詞彙</p>');
  await synced(page, site);
  await downloadAll(page);
  await search(page).fill('詞彙');
  await expect(groupNames(page)).toHaveText(['a', 'b']);
  await expect.poll(() => indexed(page)).toEqual(['a', 'b']);

  google.change('a', { content: html('<p>新詞彙</p>') });
  await syncButton(page).click();
  await expect(status(page)).toContainText('已更新 1 份筆記');
  await search(page).fill('新詞');
  await expect(groupNames(page)).toHaveText(['a']);
  await search(page).fill('舊詞');
  await expect(summary(page)).toContainText('內容中找不到');

  await goTab(page, '設定');
  await expect(page.locator('#space-usage')).toContainText('搜尋索引');
  await page.getByRole('button', { name: '清除本機筆記：a', exact: true }).click();
  await page.getByRole('button', { name: '清除', exact: true }).click();
  await expect.poll(() => indexed(page)).toEqual(['b']);
  await goTab(page, '首頁');
  await search(page).fill('詞彙');
  await expect(groupNames(page)).toHaveText(['b']);
  await expect(summary(page)).toContainText('另有 1 份尚未下載');

  await goTab(page, '設定');
  await page.getByRole('button', { name: '清除全部本機筆記' }).click();
  await page.getByRole('button', { name: '全部清除', exact: true }).click();
  await expect.poll(() => indexed(page)).toEqual([]);
});

test('signing out with clearing stops the indexing in progress', async ({ context, page, site, google }) => {
  empty(google);
  for (let i = 0; i < 6; i += 1) single(google, `n${i}`, '<p>秘密內容</p>');
  await holdIndex(context);
  await synced(page, site);
  await downloadAll(page);
  await search(page).fill('秘密');
  await expect(summary(page)).toContainText('還有 6 份準備中');
  await expect(hits(page)).toHaveCount(0);
  await goTab(page, '設定');
  await page.getByRole('checkbox', { name: /同時清除這台裝置上的筆記/ }).check();
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await page.getByRole('button', { name: '登出並清除', exact: true }).click();
  await expect(page.locator('#signout-status')).toContainText('本機資料已清除');
  await page.evaluate(() => window.releaseIndex());
  await page.waitForTimeout(1000);
  expect(await indexed(page)).toEqual([]);
});

test('indexing resumes after closing the app, and pending notes are announced', async ({ playwright, browserName, site, google }) => {
  empty(google);
  for (let i = 0; i < 4; i += 1) single(google, `n${i}`, '<p>接續內容</p>');
  await persistent({ playwright, browserName }, async (launch) => {
    const first = await launch();
    await holdIndex(first.context());
    await synced(first, site);
    await downloadAll(first);
    await search(first).fill('接續');
    await expect(summary(first)).toContainText('還有 4 份準備中');
    expect(await indexed(first)).toEqual([]);

    const page = await launch();
    await page.goto(site.url);
    await search(page).fill('接續');
    await expect(hits(page)).toHaveCount(4);
    await expect(summary(page)).not.toContainText('準備中');
    await expect.poll(() => indexed(page)).toHaveLength(4);
  });
});

test('a failing index write never affects reading, and search still works for this visit', async ({ context, page, site, google }) => {
  empty(google);
  single(google, 'a', '<h1>可讀</h1><p>滿了</p>');
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function put(value, key) {
      if (String(key).startsWith('text:')) throw new DOMException('full', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await synced(page, site);
  await openNote(page, 'a');
  await expect(noteHeading(page)).toHaveText('可讀');
  await back(page);
  await search(page).fill('滿了');
  await expect(groupNames(page)).toHaveText(['a']);
  await expect(summary(page)).not.toContainText('準備中');
  expect(await indexed(page)).toEqual([]);
});

test('text beyond the per-note limit is left out and said so', async ({ page, site, google }) => {
  empty(google);
  single(google, 'huge', `<p>開頭詞</p><p>${'字'.repeat(600_000)}</p><p>結尾詞</p>`);
  await synced(page, site);
  await openNote(page, 'huge');
  await back(page);
  await search(page).fill('開頭詞');
  await expect(groupNames(page)).toHaveText(['huge']);
  await expect(summary(page)).toContainText('1 份筆記內容太長，只搜尋前面的部分');
  await search(page).fill('結尾詞');
  await expect(summary(page)).toContainText('內容中找不到');
});

const DEPLOYED = 'b49c313'; // 已部署的卡片式新介面

test('after upgrading, notes downloaded by the deployed version are searchable offline', async ({ playwright, browserName, site, google }) => {
  google.change('trip', { content: html('<h1>旅行</h1><p>京都的行程</p>') });
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = DEPLOYED;
    const old = await launch();
    await synced(old, site);
    await openNote(old, '旅行 清單');
    await back(old);
    const [oldShell] = await cacheNames(old, 'shell-');

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await expect(page.locator('#update')).toBeVisible();
    await Promise.all([page.waitForEvent('load'), reload(page).click()]);
    await expect.poll(() => cacheNames(page, 'shell-')).not.toContain(oldShell);
    google.requests.length = 0;

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await search(offline).fill('京都');
    await expect(groupNames(offline)).toHaveText(['旅行 清單']);
    await hits(offline).click();
    await expect(noteHeading(offline)).toHaveText('旅行');
    expect(google.requests).toEqual([]);
  });
});

test('100 notes of about 50 KB stay responsive', async ({ page, site, google, browserName }) => {
  test.setTimeout(300_000); // WebKit 下載 100 份本身就要近一分鐘，整組一起跑時更久
  empty(google);
  const filler = '這是一段用來填充內容的文字，包含 English words 與標點。'.repeat(20);
  for (let i = 0; i < 100; i += 1) {
    single(google, `m${String(i).padStart(3, '0')}`, `${`<p>${filler}</p>`.repeat(25)}<p>尾端記號${i} needle</p>`);
  }
  await synced(page, site);
  await downloadAll(page, 180_000);
  await expect.poll(() => indexed(page), { timeout: 60_000 }).toHaveLength(100);
  // 清掉索引後重新開啟，量從頭補建到可全部搜尋的時間。
  await page.evaluate(() => new Promise((resolve) => {
    indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
      const transaction = target.result.transaction('settings', 'readwrite');
      transaction.objectStore('settings').delete(IDBKeyRange.bound('text:', 'text:\uffff'));
      transaction.oncomplete = () => { target.result.close(); resolve(); };
    };
  }));
  await page.reload();
  const started = Date.now();
  await search(page).fill('needle');
  await expect(summary(page)).toContainText('在 100 份筆記的內容找到', { timeout: 60_000 });
  const indexing = Date.now() - started;
  await expect(groups(page)).toHaveCount(50);

  // 逐字輸入：每個按鍵在畫面上的處理時間，以及到結果出現的時間。
  const timings = await page.evaluate(async () => {
    const box = document.getElementById('search');
    const list = document.getElementById('content-entries');
    const done = () => new Promise((resolve) => {
      const check = () => (list.getAttribute('aria-busy') === 'true' ? setTimeout(check, 4) : resolve());
      check();
    });
    const measured = [];
    for (const value of ['n', 'ne', 'nee', '填充', '填充內容', '尾端記號77', '沒有這個詞', 'needle']) {
      const start = performance.now();
      box.value = value;
      box.dispatchEvent(new InputEvent('input', { bubbles: true }));
      const blocked = performance.now() - start;
      await done();
      measured.push({ value, blocked: Math.round(blocked), shown: Math.round(performance.now() - start) });
    }
    // 連續輸入：舊的搜尋被取消，只留最後一個結果。
    for (const value of ['填', '填充', '尾端記號42']) {
      box.value = value;
      box.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
    await done();
    return { measured, marks: [...list.querySelectorAll('mark')].map((node) => node.textContent) };
  });
  console.log(`[${browserName}] 100 份索引約 ${indexing} ms；${JSON.stringify(timings.measured)}`);
  expect(timings.marks).toEqual(['尾端記號42']);
  for (const { blocked, shown } of timings.measured) {
    expect(blocked).toBeLessThan(200);
    expect(shown).toBeLessThan(1500);
  }
});

test('content results fit 320px and 200% text without sideways scrolling, in both themes', async ({ page, site, google }) => {
  empty(google);
  single(google, 'wide', `<title>${'T'.repeat(120)}</title><p>${'z'.repeat(100)}目標${'y'.repeat(100)}</p>`, `很長很長的筆記名稱${'x'.repeat(60)}`);
  await page.setViewportSize({ width: 320, height: 640 });
  await synced(page, site);
  await downloadAll(page);
  await search(page).fill('目標');
  await expect(hits(page)).toHaveCount(1);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const font of ['', '200%']) {
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, font);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect((await hits(page).boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  }
});
