// 主程式整組版本快取、更新提示，以及從已部署舊版升級。
import {
  test, expect, back, cacheNames, entryNames, folderField, noteHeading, openNote, persistent, saveButton, setup, status,
  synced, syncButton,
  goTab, inMenu, keepSwitch, savedPosition,
} from './fixtures.js';
import { FAKE_ROOT_ID } from './server.js';

const banner = (page) => page.locator('#update');
const reload = (page) => page.getByRole('button', { name: '重新載入' });
const noClientId = (page) => expect(page.locator('#auth-status')).toContainText('尚未設定 Client ID');
const shells = (page) => cacheNames(page, 'shell-');
const version = async (site) => /SHELL_VERSION = '(\w+)'/.exec(await (await fetch(`${site.url}sw.js`)).text())[1];
const foreground = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

/** 舊版沒有更新介面：新版安裝完就直接接手，並清掉舊快取與範例筆記。 */
async function upgraded(page, site) {
  await expect.poll(() => shells(page)).toEqual([`shell-${await version(site)}`]);
  await expect.poll(() => cacheNames(page, 'note')).toEqual([]);
}

/** 開啟並等主程式快取就緒。 */
async function installed(page, site) {
  await page.goto(site.url);
  await expect(folderField(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
}

test('the first install does not announce a new version', async ({ page, site }) => {
  await installed(page, site);
  expect(await shells(page)).toEqual([`shell-${await version(site)}`]);
  await expect(banner(page)).toBeHidden();
});

test('a new version is offered and only used after reloading', async ({ page, site }) => {
  await installed(page, site);
  const old = await version(site);
  site.clientId = ''; // 部署了不同內容的設定檔
  await page.reload();

  // 這次仍是舊版，不強制打斷。
  await expect(banner(page)).toContainText('有新版本');
  await page.reload(); // 只是重新整理不會換版
  await expect(banner(page)).toContainText('有新版本');
  await expect(saveButton(page)).toBeEnabled();
  await expect(page.locator('#auth-status')).toBeEmpty();
  // 執行中的頁面拿到的仍是同一版的檔案。
  expect(await page.evaluate(async () => (await fetch('js/config.js')).text())).toContain('test-client-id');

  await reload(page).click();
  await noClientId(page);
  await expect(banner(page)).toBeHidden();
  expect(await version(site)).not.toBe(old);
  await expect.poll(() => shells(page)).toEqual([`shell-${await version(site)}`]);
});

test('returning to the app checks for updates', async ({ page, site }) => {
  await installed(page, site);
  await expect(saveButton(page)).toBeEnabled();
  site.changes['app.css'] = (body) => `${body}\n#home h1 { color: rgb(9, 8, 7); }\n`;
  await expect(banner(page)).toBeHidden();
  await foreground(page);
  await expect(banner(page)).toBeVisible();
  await reload(page).click();
  await expect(page.locator('#home h1')).toHaveCSS('color', 'rgb(9, 8, 7)');
});

for (const [label, damage] of [
  ['a file from another deploy', (site) => { site.corrupt['js/reader.js'] = (body) => `${body}\n// 舊的 CDN 內容\n`; }],
  ['a truncated file', (site) => { site.truncated.add('js/reader.js'); }],
]) {
  test(`a new version that does not arrive whole is not installed: ${label}`, async ({ page, site, google }) => {
    await synced(page, site);
    const old = await shells(page);
    site.changes['app.css'] = (body) => `${body}\n#home h1 { color: rgb(9, 8, 7); }\n`;
    damage(site);
    const attempted = site.served.length;
    await foreground(page);
    await expect.poll(() => site.served.slice(attempted)).toContain('js/reader.js');
    await settled(page);
    await expect(banner(page)).toBeHidden();
    expect(await shells(page)).toEqual(old);

    // 舊版仍可離線使用。
    await site.stop();
    await google.stop();
    await page.reload();
    await expect(entryNames(page)).toHaveCount(3);
    await expect(page.locator('#home h1')).not.toHaveCSS('color', 'rgb(9, 8, 7)');
  });
}

/** 目前沒有安裝中或等待中的 Service Worker。 */
const settled = (page) => expect.poll(() => page.evaluate(async () => {
  const { installing, waiting } = await navigator.serviceWorker.getRegistration();
  return Boolean(installing || waiting);
})).toBe(false);

const sampleButton = (page) => page.getByRole('button', { name: '開啟範例筆記' });

// 以 git 歷史裡實際部署過的網站升級。
const SHELL_V1 = '54ba98d';
const SHELL_V2 = '6252ed8';

test('upgrading from the deployed shell-v1 keeps the folder', async ({ page, site, google }) => {
  site.revision = SHELL_V1;
  await page.goto(site.url);
  await expect(sampleButton(page)).toBeEnabled();
  await page.locator('#folder-id').fill(FAKE_ROOT_ID);
  await page.getByRole('button', { name: '使用 Google 登入' }).click();
  await expect(page.locator('#drive-list li')).not.toHaveCount(0);
  expect(await shells(page)).toEqual(['shell-v1']);
  expect(await cacheNames(page, 'note')).toEqual(['note-sample']);

  site.revision = null;
  await page.reload();
  await upgraded(page, site);
  await expect(page.locator('#synced-at')).toContainText('尚未同步');
  await page.getByRole('button', { name: '設定' }).click();
  await expect(folderField(page)).toHaveValue(FAKE_ROOT_ID);
  await expect(banner(page)).toBeHidden();
  await goTab(page, '首頁');
  await syncButton(page).click();
  await expect(status(page)).toHaveText('同步完成。');
  await openNote(page, '旅行 清單');

  await site.stop();
  await google.stop();
  await page.reload();
  await openNote(page, '旅行 清單');
  await expect(noteHeading(page)).toHaveText('旅行 清單.html');
});

test('upgrading from the deployed shell-v2 keeps the folder and catalog', async ({ playwright, browserName, site, google }) => {
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = SHELL_V2;
    const old = await launch();
    await old.goto(site.url);
    await setup(old);
    await expect(status(old)).toHaveText('同步完成。');
    const syncedAt = await old.locator('#synced-at').textContent();
    await expect(sampleButton(old)).toBeEnabled();
    expect(await shells(old)).toEqual(['shell-v2']);

    // 部署新版後，關閉 App 再開啟。
    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await expect(page.locator('#synced-at')).toHaveText(syncedAt);
    await expect(entryNames(page)).toHaveText(['<b>不是粗體</b>', '程式筆記', '旅行 清單']);
    await upgraded(page, site);
    await openNote(page, '旅行 清單');
    await back(page);
    await expect(banner(page)).toBeHidden();

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await openNote(offline, '旅行 清單');
  });
});

test('a failed upgrade leaves the old app working and succeeds later', async ({ page, site }) => {
  site.revision = SHELL_V2;
  await synced(page, site);
  await expect(sampleButton(page)).toBeEnabled();

  site.revision = null;
  site.truncated.add('icons/icon-512.png'); // 頁面用不到，只讓新版安裝失敗
  await page.reload();
  await expect(entryNames(page)).toHaveCount(3);
  await expect.poll(() => site.served.filter((name) => name === 'icons/icon-512.png').length).toBeGreaterThan(1);
  await settled(page); // 安裝失敗
  expect(await shells(page)).toContain('shell-v2');

  site.truncated.clear();
  await page.reload();
  await upgraded(page, site);
  await openNote(page, '旅行 清單');
});

const DOWNLOADS = '156a3d9'; // 已部署的「下載並開啟筆記」

test('upgrading from the deployed download release keeps downloaded notes', async ({ playwright, browserName, site, google }) => {
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = DOWNLOADS;
    const old = await launch();
    await synced(old, site);
    await openNote(old, '旅行 清單');
    await back(old);
    const [oldShell] = await shells(old);

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await expect(banner(page)).toBeVisible();
    await Promise.all([page.waitForEvent('load'), reload(page).click()]);
    await expect.poll(() => shells(page)).toEqual([`shell-${await version(site)}`]);
    expect(await shells(page)).not.toContain(oldShell);

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await openNote(offline, '旅行 清單');
    await expect(noteHeading(offline)).toHaveText('旅行 清單.html');
    await expect(offline.locator('#reader-bar')).toBeVisible();
  });
});

const BEFORE_LAYOUT = '752420b'; // 已部署的「離線保留與批次同步」

test('upgrading to the responsive layout keeps notes, keep marks, settings and position', async ({ playwright, browserName, site, google }) => {
  const long = '<!DOCTYPE html><meta charset="utf-8"><h1>旅行</h1><div style="height:3000px"></div>';
  google.change('trip', { content: long });
  await persistent({ playwright, browserName }, async (launch) => {
    site.revision = BEFORE_LAYOUT;
    const old = await launch();
    await synced(old, site);
    await old.locator('#entries li').filter({ hasText: '旅行 清單' }).locator('.keep').click();
    await openNote(old, '旅行 清單');
    const root = old.frameLocator('#reader iframe').locator(':root');
    await expect(noteHeading(old)).toHaveText('旅行');
    await root.evaluate(() => window.scrollTo(0, 900));
    await old.locator('#reader-back').press('Enter');
    await expect.poll(() => savedPosition(old, 'trip')).toBe(900); // 寫完才關閉舊版
    const [oldShell] = await shells(old);

    site.revision = null;
    const page = await launch();
    await page.goto(site.url);
    await expect(banner(page)).toBeVisible();
    await Promise.all([page.waitForEvent('load'), reload(page).click()]);
    await expect.poll(() => shells(page)).toEqual([`shell-${await version(site)}`]);
    expect(await shells(page)).not.toContain(oldShell);

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    const item = offline.locator('#entries li').filter({ hasText: '旅行 清單' });
    await expect(item.locator('.state')).toHaveText('已下載');
    await inMenu(offline, '旅行 清單', () => expect(keepSwitch(offline, '旅行 清單')).toHaveAttribute('aria-pressed', 'true'));
    await openNote(offline, '旅行 清單');
    await expect.poll(() => offline.frameLocator('#reader iframe').locator(':root').evaluate(() => window.scrollY)).toBe(900);
    await offline.locator('#reader-back').press('Enter');
    await offline.getByRole('button', { name: '設定' }).click();
    await expect(folderField(offline)).toHaveValue(FAKE_ROOT_ID);
  });
});
