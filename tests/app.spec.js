// 首次設定、登入、安裝到主畫面與離線啟動。
import {
  test, expect, back, entryNames, folderField, noteFrame, noteHeading, noteState, openNote, persistent, row,
  saveButton, setup, status, synced, syncButton, pinned,
} from './fixtures.js';
import { FAKE_ROOT_ID, FAKE_TOKEN, Site } from './server.js';

const ROOT_NAMES = ['<b>不是粗體</b>', '程式筆記', '旅行 清單', '範例筆記'];

/** 範例筆記的本機 CSS、JS 與兩頁跳轉。 */
async function checkNotePages(page) {
  const heading = noteHeading(page);
  const note = noteFrame(page);
  await expect(heading).toHaveText('範例筆記：第一頁');
  await expect(heading).toHaveCSS('color', 'rgb(11, 94, 130)');
  await expect(note.locator('[data-check=local-css]')).toHaveText('正常');
  await expect(note.locator('[data-check=local-js]')).toHaveText('正常');
  await expect(page.locator('#reader-title')).toHaveText('範例筆記：第一頁');

  await note.getByRole('link', { name: '前往第二頁' }).click();
  await expect(heading).toHaveText('範例筆記：第二頁');
  await expect(heading).toHaveCSS('color', 'rgb(11, 94, 130)');
  await expect(page.locator('#reader-title')).toHaveText('範例筆記：第二頁');
  await note.getByRole('link', { name: '回到第一頁' }).click();
  await expect(heading).toHaveText('範例筆記：第一頁');

  await back(page);
  await expect(page.locator('#reader iframe')).toHaveCount(0);
  await expect(row(page, '範例筆記')).toBeVisible();
}

test('login waits for GIS then lists the first level', async ({ page, site, google, sample }) => {
  google.holdGis();
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
  await expect(saveButton(page)).toBeDisabled();
  google.releaseGis();
  await expect(saveButton(page)).toBeEnabled();

  await setup(page);

  // 假服務只接受點擊事件內同步發出的登入要求；每頁 2 筆以涵蓋分頁。
  await expect(entryNames(page)).toHaveText(ROOT_NAMES);
  expect(google.requests.length).toBeGreaterThan(0);
  for (const request of google.requests) expect(request.authorization).toBe(`Bearer ${FAKE_TOKEN}`);
});

test('folder id is remembered on the device', async ({ page, site }) => {
  await synced(page, site);
  await page.reload();
  await page.getByRole('button', { name: '設定' }).click();
  await expect(folderField(page)).toHaveValue(FAKE_ROOT_ID);
});

for (const [error, message] of [
  ['popup_closed', '登入視窗已關閉'],
  ['popup_failed_to_open', '登入視窗被瀏覽器擋下'],
]) {
  test(`popup problem is explained: ${error}`, async ({ page, site, google }) => {
    google.popupError = error;
    await page.goto(site.url);
    await setup(page);
    await expect(page.locator('#auth-status')).toContainText(message);
    expect(google.requests).toEqual([]);
  });
}

test('expired token asks to sign in again', async ({ page, site, google }) => {
  google.fault = () => 401;
  await page.goto(site.url);
  await setup(page);
  await expect(status(page)).toContainText('授權已失效');
  google.fault = () => null;
  await page.getByRole('button', { name: '重新授權' }).click();
  await expect(entryNames(page)).toHaveCount(3);
});

test('missing client id is explained', async ({ page, google, external }) => {
  const site = await new Site({ google, externalOrigin: external.origin, clientId: '' }).start();
  try {
    await page.goto(site.url);
    await expect(page.locator('#auth-status')).toContainText('尚未設定 Client ID');
    await expect(saveButton(page)).toBeDisabled();
  } finally {
    await site.stop();
  }
});

test('a note is served under a sub path and allows only its own resources', async ({ page, site, external, sample }) => {
  await synced(page, site);
  await openNote(page, sample);
  const root = `${site.url}viewer/demo/`;
  await expect(page.locator('#reader iframe')).toHaveAttribute('src', pinned('demo'));
  // 固定版本的網址和沒有版本的網址，各自只放行自己的路徑。
  const fixed = await page.locator('#reader iframe').getAttribute('src');
  const note = noteFrame(page);
  for (const check of ['local-css', 'local-js', 'eval', 'wasm']) {
    await expect(note.locator(`[data-check=${check}]`)).toHaveText('正常');
  }
  for (const check of ['script', 'image', 'fetch', 'form', 'object']) {
    await expect(note.locator(`[data-check=${check}]`)).toHaveText('已封鎖');
  }

  for (const base of [root, fixed]) {
    const own = [base, 'data:', 'blob:'];
    const expected = {
      'default-src': ["'none'"],
      'script-src': [...own, "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'"],
      'style-src': [...own, "'unsafe-inline'"],
      'img-src': own,
      'font-src': own,
      'media-src': own,
      'connect-src': own,
      'worker-src': own,
      'frame-src': own,
      'manifest-src': [base],
      'base-uri': [base],
      'object-src': ["'none'"],
      'form-action': ["'none'"],
    };
    const sorted = (entries) => Object.fromEntries(entries.map(([key, values]) => [key, [...values].sort()]));
    for (const name of ['', 'page2.html', 'style.css', 'script.js', 'no-such-file.html']) {
      const csp = await page.evaluate(
        async (url) => (await fetch(url)).headers.get('content-security-policy'),
        base + name,
      );
      const directives = csp.split(';').map((directive) => {
        const [key, ...values] = directive.trim().split(/\s+/);
        return [key, values];
      });
      expect(directives.length).toBe(Object.keys(expected).length); // 沒有重複的指令
      expect(sorted(directives)).toEqual(sorted(Object.entries(expected)));
    }
  }

  // 紀錄器本身收得到請求，但筆記的請求一個也沒抵達。
  await (await fetch(`${external.origin}/control`)).arrayBuffer();
  expect(external.paths).toEqual(['/control']);
});

test('missing note file shows 404 without network', async ({ page, site, sample }) => {
  await synced(page, site);
  await openNote(page, sample);
  await noteHeading(page).waitFor();
  const served = site.served.length;
  const [code, body] = await page.evaluate(async () => {
    const response = await fetch('viewer/demo/no-such-file.html');
    return [response.status, await response.text()];
  });
  expect(code).toBe(404);
  expect(body).toContain('找不到這個頁面或檔案');
  expect(site.served.slice(served)).toEqual([]);
});

test('installable on the home screen', async ({ page, site }) => {
  await page.goto(site.url);
  const info = await page.evaluate(async () => {
    const link = document.querySelector('link[rel=manifest]');
    const manifest = await (await fetch(link.href)).json();
    const size = (src) => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(`${image.naturalWidth}x${image.naturalHeight}`);
      image.onerror = reject;
      image.src = src;
    });
    const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content;
    return {
      display: manifest.display,
      start: new URL(manifest.start_url, link.href).href,
      scope: new URL(manifest.scope, link.href).href,
      icons: await Promise.all(manifest.icons.map(
        async (icon) => [icon.sizes, await size(new URL(icon.src, link.href).href)],
      )),
      apple: await size(document.querySelector('link[rel=apple-touch-icon]').href),
      capable: meta('apple-mobile-web-app-capable'),
      viewport: meta('viewport'),
    };
  });
  expect(info.display).toBe('standalone');
  expect(info.start).toBe(site.url);
  expect(info.scope).toBe(site.url);
  expect(info.icons).toContainEqual(['192x192', '192x192']);
  expect(info.icons).toContainEqual(['512x512', '512x512']);
  expect(info.apple).toBe('180x180');
  expect(info.capable).toBe('yes');
  expect(info.viewport).toContain('viewport-fit=cover');
});

test('google addresses cannot be changed by url or input', async ({ page, site, google, external }) => {
  const evil = external.origin;
  await page.goto(`${site.url}?gisScriptUrl=${evil}/gis.js&driveApiBase=${evil}&clientId=x#driveApiBase=${evil}`);
  await setup(page, `${evil}/drive/v3`);
  await expect(page.locator('#input-error')).toContainText('只接受 drive.google.com');
  expect(google.requests).toEqual([]);
  await setup(page);
  await expect(entryNames(page)).toHaveCount(3);
  expect(external.paths).toEqual([]);
});

test('unmodified site points at google', async ({ browser }) => {
  const site = await new Site().start(); // 不改寫任何回應
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const requested = [];
    await context.route(/^https:\/\//, (route) => {
      requested.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(site.url);
    await expect(page.locator('#gis-status')).toContainText('無法載入 Google 登入');
    expect(requested).toEqual(['https://accounts.google.com/gsi/client']);
  } finally {
    await context.close();
    await site.stop();
  }
});

test('offline relaunch still reads a downloaded note', async ({ playwright, browserName, site, google, sample }) => {
  await persistent({ playwright, browserName }, async (launch) => {
    const page = await launch();
    await synced(page, site);
    await openNote(page, sample);
    await back(page);
    await expect(noteState(page, sample)).toHaveText('已下載');

    // 真的關掉伺服器，再重新啟動瀏覽器。
    await site.stop();
    await google.stop();
    await expect(fetch(site.url, { signal: AbortSignal.timeout(5000) }))
      .rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });

    const offline = await launch();
    await offline.goto(site.url);
    await expect(offline.locator('#gis-status')).toContainText('無法載入 Google 登入');
    await expect(syncButton(offline)).toBeDisabled();
    await expect(noteState(offline, sample)).toHaveText('已下載');
    await openNote(offline, sample);
    await checkNotePages(offline);
  });
});

test('hung network does not delay startup or a downloaded note', async ({ playwright, browserName, site, google, sample }) => {
  await persistent({ playwright, browserName }, async (launch) => {
    try {
      const first = await launch();
      await synced(first, site);
      await openNote(first, sample);

      // 伺服器收下連線但不回應。
      const page = await launch();
      site.hang = true;
      google.hang = true;
      const started = performance.now();
      await page.goto(site.url, { waitUntil: 'domcontentloaded' });
      await openNote(page, sample);
      await checkNotePages(page);
      // 主程式只從快取回應，不等任何網路逾時。
      expect((performance.now() - started) / 1000).toBeLessThan(3);
    } finally {
      // 先斷線，瀏覽器才不必等懸住的更新檢查。
      await site.stop();
      await google.stop();
    }
  });
});

for (const [label, openBody] of [
  ['never calls back', 'return {};'],
  ['throws', "throw new DOMException('broken', 'UnknownError');"],
]) {
  test(`broken device storage blocks neither list nor login: ${label}`, async ({ page, site, sample }) => {
    await page.addInitScript({ content: `IDBFactory.prototype.open = function () { ${openBody} };` });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.goto(site.url);
    await setup(page);
    await expect(entryNames(page)).toHaveCount(4);
    await expect(syncButton(page)).toBeEnabled();
    // 無法保存就不下載，並說明原因。
    await row(page, sample).click();
    await expect(page.locator('#download-message')).toContainText('無法把筆記保存到裝置');
    expect(errors).toEqual([]);
  });
}
