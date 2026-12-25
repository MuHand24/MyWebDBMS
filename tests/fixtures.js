// 每個測試使用自己的伺服器與隨機埠。
import { test as base } from '@playwright/test';
import { FakeGoogle, Recorder, Site } from './server.js';

export { expect } from '@playwright/test';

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
