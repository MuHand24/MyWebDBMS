import './tests/browsers-path.js';
import os from 'node:os';
import { defineConfig } from '@playwright/test';

const SPECS = /(app|browse|download|keep|reader|removed|sync|update|search|space|ai-note|layout|cards|favorite|export)\.spec\.js/;
// 預設是手機直向（單欄）；其他尺寸由測試自己設定。
const PHONE = { width: 390, height: 844 };

export default defineConfig({
  testDir: 'tests',
  outputDir: 'test-results',
  fullyParallel: true,
  // 最多 4 個，且不超過一半的邏輯處理器，避免電腦過載。
  workers: Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2))),
  retries: 0,
  reporter: 'list',
  projects: [
    { name: 'chromium', testMatch: SPECS, use: { browserName: 'chromium', viewport: PHONE } },
    { name: 'webkit', testMatch: SPECS, use: { browserName: 'webkit', viewport: PHONE } },
    { name: 'files', testMatch: 'files.spec.js' }, // 不開瀏覽器的檔案檢查
  ],
});
