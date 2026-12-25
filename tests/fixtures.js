// 每個測試使用自己的伺服器與隨機埠。
import { test as base } from '@playwright/test';
import { FAKE_ROOT_ID, FakeGoogle, Recorder, Site } from './server.js';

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

async function serve(server, use) {
  await server.start();
  await use(server);
  await server.stop();
}

export const test = base.extend({
  google: async ({}, use) => serve(new FakeGoogle(), use),
  external: async ({}, use) => serve(new Recorder(), use),
  site: async ({ google, external }, use) => serve(new Site({ google, externalOrigin: external.origin }), use),
});
