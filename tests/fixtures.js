// 每個測試使用自己的伺服器與隨機埠。
import { expect, test as base } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { entry, FAKE_ROOT_ID, FakeGoogle, Recorder, sampleNoteFiles, Site } from './server.js';

export { expect } from '@playwright/test';

export const folderField = (page) => page.getByLabel('筆記根資料夾連結或 ID');
export const saveButton = (page) => page.getByRole('button', { name: '儲存並同步' });
export const syncButton = (page) => page.getByRole('button', { name: '同步', exact: true });
export const entryNames = (page) => page.locator('#entries .name');

/** 在設定畫面填入資料夾並按「儲存並同步」。 */
export async function setup(page, value = FAKE_ROOT_ID) {
  await folderField(page).fill(value);
  await saveButton(page).click();
}

export const html = (body) => `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${body}`;

/** 資料夾筆記：index.html、two.html。檔案 ID 是「筆記ID-檔名」。 */
export function addNote(google, id, name = id, parent = FAKE_ROOT_ID) {
  google.files.push(
    entry(id, `${name}/`, parent),
    entry(`${id}-index.html`, 'index.html', id, { content: html(`<h1>${name} 舊</h1><a href="two.html">下一頁</a>`) }),
    entry(`${id}-two.html`, 'two.html', id, { content: html(`<h1>${name} 第二頁</h1>`) }),
  );
}

export const status = (page) => page.locator('#sync-status');
/** 閱讀器固定版本的網址是 `viewer/ID~版本/`；還原成不含版本的寫法。 */
export const unpinned = (url) => url.replace(/(\/viewer\/[^/~]+)~\d+-[a-z0-9]*/, '$1');
export const pinned = (id) => new RegExp(`/MyWebDBMS/viewer/${id}~\\d+-[a-z0-9]*/$`);
/** 清單中名稱完全相符的那一列。 */
export const row = (page, name) => page.locator('#entries .entry')
  .filter({ has: page.locator('.name').getByText(name, { exact: true }) });
export const noteState = (page, name) => row(page, name).locator('.state');
export const noteFrame = (page) => page.frameLocator('#reader iframe');
export const noteHeading = (page) => noteFrame(page).getByRole('heading', { level: 1 });
export const back = (page) => page.getByRole('button', { name: '返回', exact: true }).click();
export const cacheNames = (page, prefix) => page.evaluate(
  async (start) => (await caches.keys()).filter((name) => name.startsWith(start)).sort(),
  prefix,
);

/** 開啟網站、設定根資料夾並等同步完成。 */
export async function synced(page, site, value) {
  await page.goto(site.url);
  await setup(page, value);
  await expect(status(page)).toHaveText('同步完成。');
}

/** 點一份筆記並等它開啟。 */
export async function openNote(page, name) {
  await row(page, name).click();
  await expect(page.locator('#reader iframe')).toBeVisible();
}

/**
 * 需要 page.clock.install()。一路快轉重試與逾時的等待，直到條件成立。
 * 每次只轉 1 秒，進行中的裝置儲存操作（逾時 2 秒以上）才不會被誤判為不回應。
 */
export async function fastForward(page, read, matcher) {
  await matcher(expect.poll(async () => {
    await page.clock.fastForward(1_000);
    return read();
  }, { intervals: [50], timeout: 15_000 }));
}

export const fastForwardUntil = (page, locator, text) => fastForward(
  page,
  () => locator.textContent(),
  (poll) => poll.toContain(text),
);

/** 持久設定檔：可關閉後重開。WebKit 的臨時 context 會在頁面關閉後丟掉頁面寫入的 Cache。 */
export async function persistent({ playwright, browserName }, use) {
  // 路徑要短：放在 test-results 底下時會超過 Windows 的長度上限，Chromium 的 Cache 寫入就失敗。
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mw-'));
  let context = null;
  const relaunch = async () => {
    await context?.close();
    context = await playwright[browserName].launchPersistentContext(profile);
    return context.newPage();
  };
  try {
    await use(relaunch);
  } finally {
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function serve(server, use) {
  await server.start();
  await use(server);
  await server.stop();
}

export const test = base.extend({
  google: async ({}, use) => serve(new FakeGoogle(), use),
  external: async ({}, use) => serve(new Recorder(), use),
  site: async ({ google, external }, use) => serve(new Site({ google, externalOrigin: external.origin }), use),
  // 在根資料夾放入範例筆記；外部位址指向紀錄器。
  sample: async ({ google, external }, use) => {
    google.files.push(...sampleNoteFiles(external.origin));
    await use('範例筆記');
  },
});

/** 底部（寬螢幕在左側）導覽列的分頁。 */
export const goTab = (page, name) => page.locator('#nav').getByRole('button', { name, exact: true }).click();
export const openMore = (page, name) => page.getByRole('button', { name: `更多動作：${name}`, exact: true }).click();
export const closeMenu = (page) => page.getByRole('button', { name: '關閉', exact: true }).click();
export const keepSwitch = (page, name) => page.getByRole('button', { name: `離線保留：${name}`, exact: true });

/** 從卡片的「⋯」切換離線保留；「全部筆記」的開關在「檔案」分頁上。 */
export async function toggleKeep(page, name) {
  if (name === '全部筆記') await goTab(page, '檔案');
  else await openMore(page, name);
  await keepSwitch(page, name).click();
}

/** 打開「⋯」做斷言，然後關閉。 */
export async function inMenu(page, name, check) {
  await openMore(page, name);
  await check();
  await closeMenu(page);
}

/** 裝置上某份筆記已寫入的閱讀位置；換版本重開前用它確認舊版寫完了。 */
export const savedPosition = (page, id) => page.evaluate((note) => new Promise((resolve) => {
  indexedDB.open('mywebdbms').onsuccess = ({ target }) => {
    const request = target.result.transaction('settings').objectStore('settings').get(`position:${note}`);
    request.onsuccess = () => {
      target.result.close();
      resolve(request.result?.y);
    };
  };
}), id);
