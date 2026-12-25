// 瀏覽器裝在專案內；必須在 Playwright 啟動前設定。
import { fileURLToPath } from 'node:url';

process.env.PLAYWRIGHT_BROWSERS_PATH = fileURLToPath(new URL('../.playwright', import.meta.url));
