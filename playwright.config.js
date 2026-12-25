import './tests/browsers-path.js';
import os from 'node:os';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  outputDir: 'test-results',
  fullyParallel: true,
  // 最多 4 個，且不超過一半的邏輯處理器，避免電腦過載。
  workers: Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2))),
  retries: 0,
  reporter: 'list',
  projects: [
    { name: 'chromium', testMatch: /(app|browse|download|keep|reader|removed|sync|update|search|space|ai-note)\.spec\.js/, use: { browserName: 'chromium' } },
    { name: 'webkit', testMatch: /(app|browse|download|keep|reader|removed|sync|update|search|space|ai-note)\.spec\.js/, use: { browserName: 'webkit' } },
    { name: 'files', testMatch: 'files.spec.js' }, // 不開瀏覽器的檔案檢查
  ],
});
