// 把測試用瀏覽器安裝到專案內的 .playwright/。
import './browsers-path.js';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const result = spawnSync(process.execPath, [cli, 'install', 'chromium', 'webkit'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
