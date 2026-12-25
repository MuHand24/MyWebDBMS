// 工作單 12：依 AI 提示詞產生的範例筆記（docs/examples/ai-note/）可下載、離線閱讀與互動。
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, back, noteFrame, noteHeading, openNote, synced } from './fixtures.js';
import { entry, FAKE_ROOT_ID, ROOT } from './server.js';

const SOURCE = path.join(ROOT, 'docs/examples/ai-note');

/** 把範例資料夾原樣放進假 Drive。 */
function upload(google, directory, parent, name) {
  const id = `ai-${path.relative(SOURCE, directory).replace(/\W/g, '-')}`;
  google.files.push(entry(id, `${name}/`, parent));
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, item.name);
    if (item.isDirectory()) upload(google, full, id, item.name);
    else {
      google.files.push(entry(`${id}-${item.name.replace('.', '-')}`, item.name, id, {
        mimeType: 'application/octet-stream', // 型別由副檔名決定
        content: fs.readFileSync(full, 'utf8'),
      }));
    }
  }
}

test('the sample note from the AI prompt downloads and works offline without CSP errors', async ({ context, page, site, google }) => {
  upload(google, SOURCE, FAKE_ROOT_ID, '溫度換算');
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.text().startsWith('CSP:')) problems.push(message.text());
  });
  await context.addInitScript(() => document.addEventListener(
    'securitypolicyviolation',
    (event) => console.log(`CSP:${event.effectiveDirective} ${event.blockedURI}`),
  ));
  await synced(page, site);
  await openNote(page, '溫度換算');
  await back(page);

  await context.setOffline(true);
  await page.reload();
  google.requests.length = 0;
  await openNote(page, '溫度換算');
  const note = noteFrame(page);
  await expect(noteHeading(page)).toHaveText('溫度換算');
  await expect(note.locator('main')).toHaveCSS('max-width', '640px'); // 子資料夾的 CSS
  await expect.poll(() => note.locator('img').evaluate((image) => image.naturalWidth)).toBe(320);
  await expect(note.locator('#result')).toHaveText('25 °C = 77 °F');
  await note.getByRole('button', { name: '沸點' }).click();
  await expect(note.locator('#result')).toHaveText('100 °C = 212 °F');
  await note.locator('#celsius').fill('abc');
  await note.getByRole('button', { name: '換算' }).click();
  await expect(note.locator('#result')).toHaveText('請輸入數字。');

  await note.getByRole('link', { name: '小測驗' }).click();
  await expect(note.locator('#question')).toContainText('第 1 題（共 2 題）'); // fetch 讀本機 JSON
  await note.getByRole('button', { name: '212 °F' }).click();
  await expect(note.locator('#answer')).toHaveText('答對了！目前答對 1 題。');
  await note.getByRole('button', { name: '下一題' }).click();
  await note.getByRole('button', { name: '32' }).click();
  await expect(note.locator('#answer')).toContainText('正確答案是 -40');
  await note.getByRole('link', { name: '回到換算' }).click();
  await expect(noteHeading(page)).toHaveText('溫度換算');
  expect(google.requests).toEqual([]);
  expect(problems).toEqual([]);

  // 確認上面的偵測真的抓得到違規。
  await note.locator(':root').evaluate(() => fetch('https://example.invalid/x').catch(() => {}));
  await expect.poll(() => problems).toHaveLength(1);
});
