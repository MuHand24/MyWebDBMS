import { test, expect } from './fixtures.js';
import { FAKE_ROOT_ID, FAKE_TOKEN, Site } from './server.js';

const LOGIN = '使用 Google 登入';

const loginButton = (page) => page.getByRole('button', { name: LOGIN });
const sampleButton = (page) => page.getByRole('button', { name: '開啟範例筆記' });
const driveItems = (page) => page.locator('#drive-list li');

async function login(page, folderId = FAKE_ROOT_ID) {
  await page.getByLabel('筆記根資料夾 ID').fill(folderId);
  await loginButton(page).click();
}

async function openSample(page) {
  await sampleButton(page).click();
  return page.frameLocator('#reader iframe');
}

/** 開啟假筆記，確認本機 CSS、JS 與兩頁跳轉，再返回清單。 */
async function checkNotePages(page) {
  const note = await openSample(page);
  const heading = note.getByRole('heading', { level: 1 });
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

  await page.getByRole('button', { name: '返回' }).click();
  await expect(page.locator('#reader iframe')).toHaveCount(0);
  await expect(sampleButton(page)).toBeVisible();
}

test('login waits for GIS then lists the first level', async ({ page, site, google }) => {
  google.holdGis();
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
  await expect(loginButton(page)).toBeDisabled();
  google.releaseGis();
  await expect(loginButton(page)).toBeEnabled();

  await login(page);

  // 假服務只接受點擊事件內同步發出的登入要求；每頁 2 筆以涵蓋分頁。
  await expect(driveItems(page)).toHaveText([/程式筆記/, /旅行 清單\.html/, /<b>不是粗體<\/b>/]);
  expect(google.requests).toEqual(Array(2).fill(['/drive/v3/files', `Bearer ${FAKE_TOKEN}`]));
});

test('folder id is remembered on the device', async ({ page, site }) => {
  await page.goto(site.url);
  await login(page);
  await expect(driveItems(page)).toHaveCount(3);
  await page.reload();
  await expect(page.getByLabel('筆記根資料夾 ID')).toHaveValue(FAKE_ROOT_ID);
});

for (const [error, message] of [
  ['popup_closed', '登入視窗已關閉'],
  ['popup_failed_to_open', '登入視窗被瀏覽器擋下'],
]) {
  test(`popup problem is explained: ${error}`, async ({ page, site, google }) => {
    google.popupError = error;
    await page.goto(site.url);
    await login(page);
    await expect(page.locator('#auth-status')).toContainText(message);
  });
}

test('expired token asks to sign in again', async ({ page, site, google }) => {
  google.driveStatus = 401;
  await page.goto(site.url);
  await login(page);
  await expect(page.locator('#auth-status')).toContainText('授權已失效');
  google.driveStatus = null;
  await loginButton(page).click();
  await expect(driveItems(page)).toHaveCount(3);
});

test('missing client id is explained', async ({ page, google, external }) => {
  const site = await new Site({ google, externalOrigin: external.origin, clientId: '' }).start();
  try {
    await page.goto(site.url);
    await expect(page.locator('#auth-status')).toContainText('尚未設定 Client ID');
    await expect(loginButton(page)).toBeDisabled();
    await checkNotePages(page);
  } finally {
    await site.stop();
  }
});

test('sample note works under a sub path', async ({ page, site }) => {
  await page.goto(site.url);
  await openSample(page);
  await expect(page.locator('#reader iframe')).toHaveAttribute('src', `${site.url}viewer/sample/`);
  await page.getByRole('button', { name: '返回' }).click();
  await checkNotePages(page);
});

test('missing note file shows 404 without network', async ({ page, site }) => {
  await page.goto(site.url);
  const note = await openSample(page);
  await note.getByRole('heading', { level: 1 }).waitFor();
  const [status, body, csp] = await page.evaluate(async () => {
    const response = await fetch('viewer/sample/no-such-file.html');
    return [response.status, await response.text(), response.headers.get('content-security-policy')];
  });
  expect(status).toBe(404);
  expect(body).toContain('找不到這個頁面或檔案');
  expect(csp).toContain("default-src 'none'");
});

test('note CSP allows local and blocks external', async ({ page, site, external }) => {
  await page.goto(site.url);
  const note = await openSample(page);
  for (const check of ['local-css', 'local-js', 'eval', 'wasm']) {
    await expect(note.locator(`[data-check=${check}]`)).toHaveText('正常');
  }
  for (const check of ['script', 'image', 'fetch', 'form', 'object']) {
    await expect(note.locator(`[data-check=${check}]`)).toHaveText('已封鎖');
  }

  const root = `${site.url}viewer/sample/`;
  const own = [root, 'data:', 'blob:'];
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
    'manifest-src': [root],
    'base-uri': [root],
    'object-src': ["'none'"],
    'form-action': ["'none'"],
  };
  const sorted = (entries) => Object.fromEntries(entries.map(([key, values]) => [key, [...values].sort()]));
  for (const name of ['', 'page2.html', 'style.css', 'script.js']) {
    const csp = await page.evaluate(
      async (url) => (await fetch(url)).headers.get('content-security-policy'),
      root + name,
    );
    const directives = csp.split(';').map((directive) => {
      const [key, ...values] = directive.trim().split(/\s+/);
      return [key, values];
    });
    expect(directives.length).toBe(Object.keys(expected).length); // 沒有重複的指令
    expect(sorted(directives)).toEqual(sorted(Object.entries(expected)));
  }

  // 紀錄器本身收得到請求，但筆記的請求一個也沒抵達。
  await (await fetch(`${external.origin}/control`)).arrayBuffer();
  expect(external.paths).toEqual(['/control']);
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
  await login(page, `${evil}/drive/v3`);
  await expect(page.locator('#drive-status')).toContainText('資料夾 ID 格式不正確');
  expect(google.requests).toEqual([]);
  await login(page);
  await expect(driveItems(page)).toHaveCount(3);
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

test('offline relaunch still reads the note', async ({ playwright, browserName, site, google }, testInfo) => {
  const launch = () => playwright[browserName].launchPersistentContext(testInfo.outputPath('profile'));
  let context = await launch();
  try {
    const page = await context.newPage();
    await page.goto(site.url);
    await expect(sampleButton(page)).toBeEnabled();
    await context.close();

    // 真的關掉伺服器，再重新啟動瀏覽器。
    await site.stop();
    await google.stop();
    await expect(fetch(site.url, { signal: AbortSignal.timeout(5000) }))
      .rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });

    context = await launch();
    const offline = await context.newPage();
    await offline.goto(site.url);
    await expect(offline.locator('#gis-status')).toContainText('無法載入 Google 登入');
    await expect(loginButton(offline)).toBeDisabled();
    await checkNotePages(offline);
  } finally {
    await context.close();
  }
});

test('redeployed app files take effect without reinstall', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(sampleButton(page)).toBeEnabled();
  await expect(loginButton(page)).toBeEnabled();
  site.clientId = ''; // 模擬重新部署了不同內容的設定檔
  await page.reload();
  await expect(page.locator('#auth-status')).toContainText('尚未設定 Client ID');
});

function redeploySampleNote(site) {
  for (const name of ['index.html', 'page2.html']) {
    site.changes[`sample-note/${name}`] = (body) => body.replaceAll('範例筆記：', '新版筆記：');
  }
}

test('hung network does not delay the cached note', async ({ playwright, browserName, site, google }, testInfo) => {
  test.setTimeout(60_000);
  // 用持久設定檔：WebKit 的臨時 context 會在頁面關閉後丟掉頁面寫入的 Cache。
  const launch = () => playwright[browserName].launchPersistentContext(testInfo.outputPath('profile'));
  let context = await launch();
  try {
    const first = await context.newPage();
    await first.goto(site.url);
    await expect(sampleButton(first)).toBeEnabled({ timeout: 15_000 });
    await context.close();

    // 伺服器收下連線但不回應。
    site.hang = true;
    google.hang = true;
    context = await launch();
    const page = await context.newPage();
    const started = performance.now();
    await page.goto(site.url, { waitUntil: 'domcontentloaded' });
    await expect(sampleButton(page)).toBeEnabled({ timeout: 20_000 });
    const elapsed = (performance.now() - started) / 1000;
    console.log(`網路懸住時的啟動時間（${browserName}）：${elapsed.toFixed(2)} 秒`);
    await checkNotePages(page);
    // 主程式只等一次 3 秒逾時，不逐層累加。
    expect(elapsed).toBeLessThan(5.5);
  } finally {
    await site.stop();
    await google.stop();
    await context.close();
  }
});

test('cached note updates in the background', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(sampleButton(page)).toBeEnabled();
  redeploySampleNote(site);
  await page.reload();
  await expect.poll(
    () => page.evaluate(async () => (await (await fetch('viewer/sample/page2.html')).text()).includes('新版筆記')),
    { timeout: 30_000 },
  ).toBe(true);
});

test('interrupted update keeps the old note complete', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(sampleButton(page)).toBeEnabled();
  redeploySampleNote(site);
  site.truncated.add('sample-note/page2.html');
  await page.reload({ waitUntil: 'networkidle' }); // 背景更新的請求都已結束
  await expect(sampleButton(page)).toBeEnabled();
  await checkNotePages(page);
});

for (const [label, openBody] of [
  ['never calls back', 'return {};'],
  ['throws', "throw new DOMException('broken', 'UnknownError');"],
]) {
  test(`broken device storage blocks neither note nor login: ${label}`, async ({ page, site }) => {
    await page.addInitScript({ content: `IDBFactory.prototype.open = function () { ${openBody} };` });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.goto(site.url);
    await checkNotePages(page);
    await login(page);
    await expect(driveItems(page)).toHaveCount(3);
    expect(errors).toEqual([]);
  });
}
