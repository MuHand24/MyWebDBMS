// 工作單 03：首次設定與瀏覽分類。
import { test, expect, entryNames, folderField, saveButton, setup, syncButton } from './fixtures.js';
import { entry, FAKE_ROOT_ID, FAKE_TOKEN } from './server.js';

const ROOT_NAMES = ['<b>不是粗體</b>', '程式筆記', '旅行 清單'];
const status = (page) => page.locator('#sync-status');
const syncedAt = (page) => page.locator('#synced-at');
const reauthButton = (page) => page.getByRole('button', { name: '重新授權' });
const openCategory = (page, name) => page.locator('#entries').getByRole('button', { name }).click();
const gisRequests = (page) => page.evaluate(() => window.gisRequests ?? 0);

async function synced(page, site, value) {
  await page.goto(site.url);
  await setup(page, value);
  await expect(status(page)).toHaveText('同步完成。');
}

async function resync(page) {
  await syncButton(page).click();
  await expect(syncButton(page)).toBeEnabled();
}

async function changeFolder(page, value) {
  await page.getByRole('button', { name: '設定' }).click();
  await setup(page, value);
}

for (const [label, input] of [
  ['bare id', `  ${FAKE_ROOT_ID}  `],
  ['folder link', `https://drive.google.com/drive/folders/${FAKE_ROOT_ID}`],
  ['account folder link', `https://drive.google.com/drive/u/0/folders/${FAKE_ROOT_ID}`],
  ['link with query', `https://drive.google.com/drive/folders/${FAKE_ROOT_ID}?usp=sharing&resourcekey=x`],
  ['open link', `https://drive.google.com/open?id=${FAKE_ROOT_ID}&usp=drive_fs`],
  ['link without scheme', `drive.google.com/drive/folders/${FAKE_ROOT_ID}/`],
]) {
  test(`first setup accepts a ${label}`, async ({ page, site, google }) => {
    const elsewhere = [];
    page.on('request', (request) => {
      const { protocol, hostname } = new URL(request.url());
      if (protocol.startsWith('http') && hostname !== '127.0.0.1') elsewhere.push(request.url());
    });
    await page.goto(site.url);
    await expect(page.getByRole('heading', { name: '首次設定' })).toBeVisible();
    await setup(page, input);
    await expect(entryNames(page)).toHaveText(ROOT_NAMES);
    expect(google.requests[0].path).toBe(`/drive/v3/files/${FAKE_ROOT_ID}`);
    expect(elsewhere).toEqual([]);
  });
}

test('unusable input is explained and nothing is requested', async ({ page, site, google }) => {
  await page.goto(site.url);
  await expect(saveButton(page)).toBeEnabled();
  for (const [input, message] of [
    ['', '請先輸入'],
    ['我的筆記 資料夾', '無法辨識'],
    ['https://drive.google.com/drive/my-drive', '無法辨識'],
    ['javascript:alert(1)', '無法辨識'],
    ['https://example.com/drive/folders/abc', '只接受 drive.google.com'],
    ['https://drive.google.com.example.com/drive/folders/abc', '只接受 drive.google.com'],
    ['https://drive.google.com/file/d/abc/view', '這是檔案連結'],
    ['https://docs.google.com/document/d/abc/edit', '這是檔案連結'],
  ]) {
    await setup(page, input);
    await expect(page.locator('#input-error'), input).toContainText(message);
    await expect(folderField(page)).toBeVisible();
  }
  expect(google.requests).toEqual([]);
  expect(await gisRequests(page)).toBe(0);
});

for (const [label, prepare, value, message] of [
  ['unknown or unshared id', () => {}, 'no-such-folder', '找不到這個資料夾'],
  ['a file', () => {}, 'trip', '指向的是檔案，不是資料夾'],
  ['a trashed folder', (google) => { google.files[0].trashed = true; }, FAKE_ROOT_ID, '在垃圾桶中'],
  ['api disabled or forbidden', (google) => { google.fault = () => 403; }, FAKE_ROOT_ID, '啟用 Google Drive API'],
  ['server error', (google) => { google.fault = () => 500; }, FAKE_ROOT_ID, 'HTTP 500'],
]) {
  test(`root folder problem is explained: ${label}`, async ({ page, site, google }) => {
    prepare(google);
    await page.goto(site.url);
    await setup(page, value);
    await expect(status(page)).toContainText(message);
    await expect(syncedAt(page)).toContainText('尚未同步');
    expect(google.listed()).toEqual([]); // 確認資料夾之前不掃描
  });
}

test('tree is browsed level by level and folder notes are not expanded', async ({ page, site, google }) => {
  await synced(page, site);
  const location = page.locator('#location');
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
  await expect(location).toHaveText('目前位置：我的筆記');
  await expect(page.locator('#entries b')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '返回上層' })).toBeHidden();
  await expect(page.locator('#notice')).toBeEmpty();
  // 筆記還不能開啟：不是按鈕，且有說明。
  await expect(page.locator('#entries').getByRole('button', { name: '旅行 清單' })).toHaveCount(0);
  await expect(page.getByText('筆記的下載與閱讀尚未支援')).toBeVisible();

  await openCategory(page, '程式筆記');
  await expect(entryNames(page)).toHaveText(['進階', '手冊']);
  await expect(page.locator('#entries li').nth(1)).toContainText('筆記');
  await expect(page.locator('#entries').getByRole('button', { name: '手冊' })).toHaveCount(0);

  await openCategory(page, '進階');
  await expect(entryNames(page)).toHaveText(['ch2', 'ch10']);
  await expect(location).toHaveText('目前位置：我的筆記 / 程式筆記 / 進階');

  await page.getByRole('button', { name: '返回上層' }).click();
  await page.getByRole('button', { name: '返回上層' }).click();
  await openCategory(page, '<b>不是粗體</b>');
  await expect(location).toHaveText('目前位置：我的筆記 / <b>不是粗體</b>');
  await expect(page.getByText('這個分類沒有筆記或子分類')).toBeVisible();
  await expect(entryNames(page)).toHaveCount(0);

  expect(google.listed()).toContain('book');
  expect(google.listed()).not.toContain('book-assets');
});

test('syncing keeps the current category while it exists', async ({ page, site, google }) => {
  await synced(page, site);
  await openCategory(page, '程式筆記');
  await openCategory(page, '進階');
  google.files.push(entry('ch3', 'ch3.html', 'deep'));
  await resync(page);
  await expect(entryNames(page)).toHaveText(['ch2', 'ch3', 'ch10']);
  google.files.find((file) => file.id === 'deep').trashed = true;
  await resync(page);
  await expect(page.locator('#location')).toHaveText('目前位置：我的筆記 / 程式筆記');
});

test('a folder named index.html does not make a folder note', async ({ page, site, google }) => {
  google.files.push(
    entry('odd', '怪分類/', FAKE_ROOT_ID),
    entry('odd-index', 'index.html/', 'odd'),
    entry('odd-page', 'page.html', 'odd'),
  );
  await synced(page, site);
  await openCategory(page, '怪分類');
  await expect(entryNames(page)).toHaveText(['index.html', 'page']);
});

test('root with index.html stays a category and suggests the parent folder', async ({ page, site, google }) => {
  google.files.push(entry('root-index', 'index.html', FAKE_ROOT_ID));
  await synced(page, site);
  await expect(page.locator('#notice')).toContainText('改填它的上一層資料夾');
  await expect(entryNames(page)).toHaveText(['<b>不是粗體</b>', '程式筆記', '旅行 清單', 'index']);
});

test('duplicate single files keep the newest and warn; same-named folders are all kept', async ({ page, site, google }) => {
  const older = '2025-01-01T00:00:00.000Z';
  const newer = '2026-06-01T00:00:00.000Z';
  google.files.push(
    entry('same-new', '重複.html', FAKE_ROOT_ID, { modifiedTime: newer }),
    entry('same-old', '重複.html', FAKE_ROOT_ID, { modifiedTime: older }),
    entry('twice-old', '兩次.html', FAKE_ROOT_ID, { modifiedTime: older }),
    entry('twice-new', '兩次.html', FAKE_ROOT_ID, { modifiedTime: newer }),
    entry('dir-a', '同名/', FAKE_ROOT_ID),
    entry('dir-b', '同名/', FAKE_ROOT_ID),
    entry('in-a', '甲.html', 'dir-a'),
    entry('in-b', '乙.html', 'dir-b'),
  );
  await synced(page, site);
  await expect(entryNames(page)).toContainText(['<b>不是粗體</b>', '同名', '同名', '程式筆記']);
  await expect(entryNames(page)).toHaveCount(7);
  await expect(entryNames(page).filter({ hasText: '重複' })).toHaveCount(1);
  await expect(entryNames(page).filter({ hasText: '兩次' })).toHaveCount(1);
  await expect(page.locator('#warnings li')).toHaveText([/「重複\.html」/, /「兩次\.html」/]);

  // 畫面上分不出是哪一個檔案，改查裝置上保存的 ID。
  const ids = await page.evaluate((rootId) => new Promise((resolve) => {
    indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
      const request = target.result.transaction('settings').objectStore('settings').get('catalog');
      request.onsuccess = () => resolve(request.result.categories.get(rootId).entries.map((item) => item.id));
    };
  }), FAKE_ROOT_ID);
  expect(ids).toEqual(expect.arrayContaining(['same-new', 'twice-new']));
  expect(ids).not.toContain('same-old');
  expect(ids).not.toContain('twice-old');

  const seen = [];
  for (const index of [1, 2]) {
    await page.locator('#entries li').nth(index).getByRole('button').click();
    await expect(page.locator('#warnings li')).toHaveCount(0);
    seen.push(...await entryNames(page).allTextContents());
    await page.getByRole('button', { name: '返回上層' }).click();
  }
  expect(seen.sort()).toEqual(['乙', '甲'].sort());
});

test('all pages are read and a folder reachable twice is listed once', async ({ page, site, google }) => {
  for (let i = 1; i <= 7; i += 1) google.files.push(entry(`p${i}`, `page${i}.html`, 'empty'));
  google.files.push(entry('both', '共用/', 'code', { parents: ['code', 'deep'] }));
  google.files[0].parents = ['deep']; // 根資料夾又出現在自己的子分類中
  await synced(page, site);
  await openCategory(page, '<b>不是粗體</b>');
  await expect(entryNames(page)).toHaveText([1, 2, 3, 4, 5, 6, 7].map((i) => `page${i}`));
  const firstPages = google.requests
    .map(({ search }) => new URLSearchParams(search))
    .filter((params) => params.has('q') && !params.has('pageToken'))
    .map((params) => params.get('q').split("'")[1]);
  expect(firstPages.sort()).toEqual([...new Set(firstPages)].sort());
  expect(firstPages).toContain('both');
});

test('at most five requests run at once', async ({ page, site, google }) => {
  for (let i = 0; i < 12; i += 1) google.files.push(entry(`many${i}`, `分類${i}/`, FAKE_ROOT_ID));
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  google.delay = ({ kind, id }) => (kind === 'list' && id !== FAKE_ROOT_ID ? gate : null);
  await page.addInitScript(() => {
    const original = window.fetch;
    let active = 0;
    window.maxActive = 0;
    window.fetch = async (input, init) => {
      if (!String(input).includes('/drive/v3/')) return original(input, init);
      active += 1;
      window.maxActive = Math.max(window.maxActive, active);
      try {
        return await original(input, init);
      } finally {
        active -= 1;
      }
    };
  });
  await page.goto(site.url);
  await setup(page);
  await expect.poll(() => google.listed().filter((id) => id !== FAKE_ROOT_ID).length).toBe(5);
  await expect(status(page)).toContainText('正在同步');
  release();
  await expect(status(page)).toHaveText('同步完成。');
  expect(await page.evaluate(() => window.maxActive)).toBe(5);
  expect(new Set(google.listed()).size).toBe(17); // 根、程式筆記、空分類、進階、手冊與 12 個
});

for (const [label, fault, message] of [
  ['a later page fails', ({ id, start }) => (id === 'code' && start > 0 ? 500 : null), 'HTTP 500'],
  ['a folder is forbidden', ({ id }) => (id === 'deep' ? 403 : null), '拒絕讀取'],
  ['a folder returns 404', ({ id }) => (id === 'deep' ? 404 : null), '找不到'],
]) {
  test(`failed scan keeps the old catalog and sync time: ${label}`, async ({ page, site, google }) => {
    await page.clock.install({ time: new Date('2026-03-01T08:00:00') });
    await synced(page, site);
    const before = await syncedAt(page).textContent();
    await page.clock.fastForward('05:00');
    google.files.push(entry('n1', '新增一.html', 'code'), entry('n2', '新增二.html', 'code'), entry('n3', '新增.html', FAKE_ROOT_ID));
    google.fault = fault;
    await resync(page);
    await expect(status(page)).toContainText(message);
    await expect(status(page)).toContainText('原有的目錄保持不變');
    for (let round = 0; round < 2; round += 1) {
      await expect(syncedAt(page)).toHaveText(before);
      await expect(entryNames(page)).toHaveText(ROOT_NAMES);
      await page.reload();
    }
    // 排除問題後，新目錄與新時間一起出現。
    google.fault = () => null;
    await resync(page);
    await expect(entryNames(page)).toContainText(['新增']);
    await expect(syncedAt(page)).not.toHaveText(before);
  });
}

test('a new root folder replaces the catalog only after it scans', async ({ page, site, google }) => {
  google.files.push(entry('other', '另一個/'), entry('other-note', '別的.html', 'other'));
  await synced(page, site);

  await page.getByRole('button', { name: '設定' }).click();
  await expect(folderField(page)).toHaveValue(FAKE_ROOT_ID);
  await page.getByRole('button', { name: '取消' }).click();
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);

  await changeFolder(page, 'no-such-folder');
  await expect(status(page)).toContainText('找不到這個資料夾');
  await expect(page.locator('#notice')).toContainText('仍是先前資料夾的目錄');
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);

  await changeFolder(page, 'https://drive.google.com/drive/folders/other');
  await expect(entryNames(page)).toHaveText(['別的']);
  await expect(page.locator('#notice')).toBeEmpty();
  await page.reload();
  await expect(entryNames(page)).toHaveText(['別的']);
});

test('changing the folder during a scan discards the old scan', async ({ page, site, google }) => {
  google.files.push(entry('other', '另一個/'), entry('other-note', '別的.html', 'other'));
  google.fault = ({ id }) => (id === 'deep' ? 'hang' : null);
  await page.goto(site.url);
  await setup(page);
  await expect.poll(() => google.listed()).toContain('deep');
  await changeFolder(page, 'other');
  await expect(status(page)).toHaveText('同步完成。');
  await expect(entryNames(page)).toHaveText(['別的']);
});

test('401 during a scan asks for reauthorization and then finishes', async ({ page, site, google }) => {
  google.fault = ({ id }) => (id === 'deep' ? 401 : null);
  await page.goto(site.url);
  await setup(page);
  await expect(status(page)).toContainText('授權已失效');
  await expect(status(page)).toContainText('已掃描');
  await expect(reauthButton(page)).toBeVisible();
  await expect(entryNames(page)).toHaveCount(0);

  // 取消登入時說明原因，按鈕仍在。
  await page.evaluate(() => { window.fakePopupError = 'popup_closed'; });
  await reauthButton(page).click();
  await expect(page.locator('#auth-status')).toContainText('登入視窗已關閉');
  await expect(reauthButton(page)).toBeVisible();

  google.fault = () => null;
  await page.evaluate(() => { window.fakePopupError = null; });
  await reauthButton(page).click();
  await expect(status(page)).toHaveText('同步完成。');
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
  await expect(reauthButton(page)).toBeHidden();
  expect(await gisRequests(page)).toBe(3);
});

test('the token is reused until it expires', async ({ page, site }) => {
  await page.clock.install();
  await synced(page, site);
  await resync(page);
  await expect(status(page)).toHaveText('同步完成。');
  expect(await gisRequests(page)).toBe(1);
  await page.clock.fastForward('01:00:00');
  await resync(page);
  await expect(status(page)).toHaveText('同步完成。');
  expect(await gisRequests(page)).toBe(2);
});

test('repeated clicks start only one scan', async ({ page, site, google }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  google.delay = ({ kind }) => (kind === 'get' ? gate : null);
  await page.goto(site.url);
  await expect(saveButton(page)).toBeEnabled();
  await folderField(page).fill(FAKE_ROOT_ID);
  await saveButton(page).click();
  // 尚未回應時按鈕停用；強制觸發點擊也不會再掃描一次。
  await expect(syncButton(page)).toBeDisabled();
  await syncButton(page).dispatchEvent('click');
  release();
  await expect(status(page)).toHaveText('同步完成。');
  expect(google.requests.filter(({ path }) => path.endsWith(FAKE_ROOT_ID))).toHaveLength(1);

  // 沒有 token 時連點兩下：兩次登入回呼也只掃描一次。
  await page.reload();
  await expect(syncButton(page)).toBeEnabled();
  google.requests.length = 0;
  await page.evaluate(() => {
    document.getElementById('sync').click();
    document.getElementById('sync').click();
  });
  await expect(status(page)).toHaveText('同步完成。');
  expect(google.requests.filter(({ path }) => path.endsWith(FAKE_ROOT_ID))).toHaveLength(1);
});

test('a hung request times out instead of syncing forever', async ({ page, site, google }) => {
  await page.clock.install();
  await synced(page, site);
  google.fault = ({ id }) => (id === 'deep' ? 'hang' : null);
  google.requests.length = 0;
  await syncButton(page).click();
  await expect.poll(() => google.listed()).toContain('deep');
  await expect(syncButton(page)).toBeDisabled();
  await page.clock.fastForward(21_000);
  await expect(status(page)).toContainText('太久沒有回應');
  await expect(syncButton(page)).toBeEnabled();
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
});

test('a lost connection is explained and keeps the catalog', async ({ page, site, google }) => {
  await synced(page, site);
  await google.stop();
  await resync(page);
  await expect(status(page)).toContainText('無法連線到 Google Drive');
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
});

test('syncing while offline is explained without opening the popup', async ({ page, context, site }) => {
  await synced(page, site);
  await page.reload();
  await expect(syncButton(page)).toBeEnabled();
  await context.setOffline(true);
  await syncButton(page).click();
  await expect(status(page)).toContainText('目前離線');
  expect(await gisRequests(page)).toBe(0);
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
});

test('a token without the read permission is not reused', async ({ page, site, google }) => {
  google.fault = () => 403;
  google.forbiddenReason = 'insufficientPermissions';
  await page.goto(site.url);
  await setup(page);
  await expect(status(page)).toContainText('同意唯讀權限');
  google.fault = () => null;
  await resync(page);
  await expect(status(page)).toHaveText('同步完成。');
  expect(await gisRequests(page)).toBe(2);
});

test('the saved catalog is browsable after an offline relaunch', async ({ playwright, browserName, site, google }, testInfo) => {
  const launch = () => playwright[browserName].launchPersistentContext(testInfo.outputPath('profile'));
  let context = await launch();
  try {
    const first = await context.newPage();
    await synced(first, site);
    const before = await syncedAt(first).textContent();
    expect(before).toContain('上次同步：');
    await context.close();

    await site.stop();
    await google.stop();
    context = await launch();
    const page = await context.newPage();
    await page.goto(site.url);
    await expect(syncedAt(page)).toHaveText(before);
    await expect(entryNames(page)).toHaveText(ROOT_NAMES);
    await openCategory(page, '程式筆記');
    await openCategory(page, '進階');
    await expect(entryNames(page)).toHaveText(['ch2', 'ch10']);
    await expect(page.locator('#gis-status')).toContainText('無法載入 Google 登入');
    await expect(syncButton(page)).toBeDisabled();
  } finally {
    await context.close();
  }
});

test('the catalog shows without waiting for google', async ({ page, site, google }) => {
  await synced(page, site);
  google.holdGis();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
  await expect(syncButton(page)).toBeDisabled();
});

test('the token is never stored or put in an address', async ({ page, site, google }) => {
  await synced(page, site);
  const stored = await page.evaluate(async () => {
    const text = [location.href, document.cookie, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    const done = (request) => new Promise((resolve) => { request.onsuccess = () => resolve(request.result); });
    for (const { name } of await indexedDB.databases()) {
      const database = await done(indexedDB.open(name));
      for (const storeName of database.objectStoreNames) {
        const store = database.transaction(storeName).objectStore(storeName);
        const values = await done(store.getAll());
        text.push(JSON.stringify(values, (key, value) => (value instanceof Map ? [...value] : value)));
      }
      database.close();
    }
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        text.push(request.url, JSON.stringify([...response.headers]), await response.text());
      }
    }
    return text.join('\n');
  });
  expect(stored).toContain('我的筆記'); // 確實讀到了保存的內容
  // 假 GIS 的程式含有 token，但它不在任何儲存中。
  expect(stored).not.toContain(FAKE_TOKEN);
  for (const request of google.requests) expect(request.path + request.search).not.toContain(FAKE_TOKEN);
});

test('an installed app keeps its folder and sample note after updating', async ({ page, site, google }) => {
  site.changes['sw.js'] = (body) => body.replace("'shell-v2'", "'shell-v1'");
  await page.goto(site.url);
  await expect(page.getByRole('button', { name: '開啟範例筆記' })).toBeEnabled();
  // 原型版本只在版本 1 的 settings 裡存了 folderId。
  await expect(folderField(page)).toBeVisible();
  await page.evaluate((rootId) => new Promise((resolve) => {
    indexedDB.open('mywebdbms', 1).onsuccess = ({ target }) => {
      const transaction = target.result.transaction('settings', 'readwrite');
      transaction.objectStore('settings').put(rootId, 'folderId');
      transaction.oncomplete = () => { target.result.close(); resolve(); };
    };
  }), FAKE_ROOT_ID);

  delete site.changes['sw.js'];
  await page.reload();
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('shell-'))))
    .toEqual(['shell-v2']);
  await expect(syncedAt(page)).toContainText('尚未同步');
  await resync(page);
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);

  await site.stop();
  await google.stop();
  await page.reload();
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
  await page.getByRole('button', { name: '開啟範例筆記' }).click();
  await expect(page.frameLocator('#reader iframe').getByRole('heading', { level: 1 })).toHaveText('範例筆記：第一頁');
});

test('long names wrap on a phone and controls are large enough', async ({ page, site, google }) => {
  const long = 'VeryLongUnbrokenName'.repeat(10);
  google.files.push(entry('long', `${long}/`, FAKE_ROOT_ID), entry('long-note', `${long}.html`, 'long'));
  await page.setViewportSize({ width: 375, height: 667 });
  const check = async () => {
    const [overflow, small] = await page.evaluate(() => [
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      [...document.querySelectorAll('button, input')]
        .filter((element) => element.offsetParent && element.getBoundingClientRect().height < 44)
        .map((element) => element.id || element.textContent),
    ]);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(small).toEqual([]);
  };
  await page.goto(site.url);
  await expect(folderField(page)).toBeVisible();
  await check();
  await setup(page);
  await expect(status(page)).toHaveText('同步完成。');
  await check();
  await openCategory(page, long);
  await expect(entryNames(page)).toHaveText([long]);
  await check();
});
