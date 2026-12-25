// 工作單 10：各裝置版面、滿版閱讀、深色模式與鍵盤。
import {
  test, expect, addNote, back, noteFrame, noteHeading, openNote, row, synced,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 720 };
const TABLET = { width: 1024, height: 768 };
const TABLET_PORTRAIT = { width: 768, height: 1024 };

const bar = (page) => page.locator('#reader-bar');
const frame = (page) => page.locator('#reader iframe');
const home = (page) => page.locator('#home');
const collapsed = /collapsed/;
const html = (body, head = '') => `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}${body}`;
const tall = (body = '<h1>標題</h1>') => `${body}<div style="height:3000px"></div><p id="end" style="margin:0">結尾</p>`;

function note(google, content, { id = 'n', name = '筆記', files = {} } = {}) {
  google.files.push(entry(id, `${name}/`, FAKE_ROOT_ID), entry(`${id}-i`, 'index.html', id, { content }));
  for (const [file, text] of Object.entries(files)) {
    google.files.push(entry(`${id}-${file.replace('.', '-')}`, file, id, { content: text }));
  }
}

async function open(page, site, google, content, options) {
  note(google, content, options);
  await synced(page, site);
  await openNote(page, options?.name ?? '筆記');
}

/** 測試瀏覽器沒有瀏海：覆寫主程式的安全區域變數。 */
const safeAreas = (page, { top = 0, right = 0, bottom = 0, left = 0 }) => page.evaluate((values) => {
  for (const [side, value] of Object.entries(values)) document.documentElement.style.setProperty(`--safe-${side}`, `${value}px`);
  window.dispatchEvent(new Event('resize'));
}, { top, right, bottom, left });

const inNote = (page, action, argument) => noteFrame(page).locator(':root').evaluate(async (root, [source, value]) => {
  const result = new Function('value', `return (${source})(value)`)(value);
  for (let i = 0; i < 2; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  return result;
}, [String(action), argument]);
const scrollNote = (page, y) => inNote(page, (top) => window.scrollTo({ top, behavior: 'instant' }), y);
const box = (locator) => locator.boundingBox();
const fills = async (page, locator, { x = 0, y = 0, ...size } = {}) => {
  const view = page.viewportSize();
  await expect.poll(() => box(locator)).toEqual({ x, y, width: size.width ?? view.width - x, height: size.height ?? view.height - y });
};
/** 畫面座標上的最上層元素。 */
const at = (page, x, y) => page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.tagName, [x, y]);
/** 在畫面座標點一下（筆記框架在那裡）。 */
const tap = (page, x, y) => page.mouse.click(x, y);
const hidden = async (page) => {
  await expect(bar(page)).toHaveClass(collapsed);
  await expect(page.locator('#reader-back')).not.toBeInViewport();
};
const shown = async (page) => {
  await expect(bar(page)).not.toHaveClass(collapsed);
  await expect(page.locator('#reader-back')).toBeInViewport({ ratio: 1 });
};
const sideOverflow = (page) => page.evaluate(() => [document.scrollingElement, document.getElementById('home')]
  .map((node) => node.scrollWidth - node.clientWidth)
  .filter((extra) => extra > 0));

test('the note fills the screen and its start and end stay clear of the system areas', async ({ page, site, google }) => {
  await open(page, site, google, html(tall(), '<style>body{margin:0}h1{margin:0}</style>'));
  await expect(noteHeading(page)).toBeVisible();
  await safeAreas(page, { top: 47, bottom: 34 });
  await fills(page, page.locator('#reader'));
  await fills(page, page.locator('#reader-stage'));

  // 工具列鋪到螢幕頂端，按鈕在安全區域內；頁首在工具列下方。
  await shown(page);
  expect((await box(bar(page))).y).toBe(0);
  for (const id of ['#reader-back', '#reader-sync']) expect((await box(page.locator(id))).y).toBeGreaterThanOrEqual(47);
  const barBottom = (await box(bar(page))).height;
  await expect.poll(async () => (await box(noteHeading(page))).y).toBeGreaterThanOrEqual(barBottom - 1);

  await scrollNote(page, 1200);
  await hidden(page);
  await fills(page, frame(page));
  for (const [x, y] of [[1, 1], [388, 1], [1, 842], [388, 842], [195, 842]]) await expect.poll(() => at(page, x, y), `${x},${y}`).toBe('IFRAME');

  // 結尾捲到底部橫條上方。
  await scrollNote(page, 100_000);
  const end = await box(noteFrame(page).locator('#end'));
  expect(end.y + end.height).toBeLessThanOrEqual(844 - 34 + 1);
  expect(end.y + end.height).toBeGreaterThan(844 - 34 - 30);

  // 在頂端收起工具列時，第一行仍在瀏海下方。
  await scrollNote(page, 0);
  await shown(page);
  await tap(page, 195, barBottom + 40);
  await hidden(page);
  await expect.poll(async () => (await box(noteHeading(page))).y).toBe(47);
  // 框架大小始終不變，筆記不重排。
  expect(await frame(page).evaluate((node) => [node.offsetWidth, node.offsetHeight])).toEqual([390, 844]);
});

test('landscape keeps buttons and text out of the side areas without reloading the note', async ({ page, site, google }) => {
  await open(page, site, google, html(tall('<p id="text" style="margin:0">內文</p>'),
    '<style>html{padding-right:60px}body{margin:0;background:rgb(1, 2, 3)}</style>'));
  const root = noteFrame(page).locator(':root');
  await expect(noteFrame(page).locator('#text')).toBeVisible();
  const styled = () => root.getAttribute('style');
  expect(await styled()).toBeNull(); // 沒有安全區域時不動筆記
  await inNote(page, () => { window.kept = true; });

  await page.setViewportSize(LANDSCAPE);
  await safeAreas(page, { left: 47, right: 47, bottom: 21 });
  await fills(page, page.locator('#reader'));
  await shown(page);
  expect((await box(page.locator('#reader-back'))).x).toBeGreaterThanOrEqual(47);
  const sync = await box(page.locator('#reader-sync'));
  expect(sync.x + sync.width).toBeLessThanOrEqual(844 - 47);
  await expect.poll(async () => (await box(noteFrame(page).locator('#text'))).x).toBe(47);
  // 筆記自己較大的內距保留。
  await expect(root).toHaveCSS('padding-right', '60px');
  await scrollNote(page, 1200);
  await hidden(page);
  await fills(page, frame(page));

  await page.setViewportSize(PORTRAIT);
  await safeAreas(page, {});
  await expect(root).toHaveCSS('padding-left', '0px');
  await expect(root).toHaveCSS('padding-right', '60px');
  expect(await inNote(page, () => window.kept)).toBe(true);
});

test('a short page can give up the toolbar by tapping near the top and get it back', async ({ page, site, google }) => {
  await open(page, site, google, html(
    '<h1 style="margin:0">短頁</h1><div style="height:100px"></div><a href="two.html" style="display:block;height:44px">連結</a>'
    + '<input aria-label="欄位" style="height:44px"><p id="words" style="margin:0;height:44px">選取文字</p>'
    + '<p style="position:fixed;bottom:0;margin:0" id="foot">底部</p>', '<style>body{margin:0}</style>',
  ), { files: { 'two.html': html('<h1>第二頁</h1>') } });
  await expect(noteHeading(page)).toBeVisible();
  await safeAreas(page, { top: 47, bottom: 34 });
  await shown(page);
  const top = (await box(bar(page))).height;
  await expect.poll(async () => (await box(noteHeading(page))).y).toBe(top);
  const foot = async () => { const { y, height } = await box(noteFrame(page).locator('#foot')); return y + height; };
  expect(await foot()).toBe(844 - 34);

  const empty = () => tap(page, 300, top + 60);
  await empty();
  await hidden(page);
  await fills(page, frame(page));
  expect(await foot()).toBe(844);
  await tap(page, 300, 60);
  await shown(page);
  await empty();
  await hidden(page);

  // 欄位、選取文字、畫面下方的輕點都不叫出工具列。
  await noteFrame(page).getByLabel('欄位').click();
  await expect(noteFrame(page).getByLabel('欄位')).toBeFocused();
  await inNote(page, () => getSelection().selectAllChildren(document.getElementById('words')));
  await noteFrame(page).locator('#words').click();
  await tap(page, 300, 600);
  await noteFrame(page).locator('#words').dispatchEvent('pointercancel');
  await inNote(page, () => new Promise((resolve) => setTimeout(resolve, 60)));
  await hidden(page);
  // 連結照常開啟。
  await noteFrame(page).getByRole('link', { name: '連結' }).click();
  await expect(noteHeading(page)).toHaveText('第二頁');
});

test('a note that takes over touch still lets the reader get back', async ({ page, site, google }) => {
  await open(page, site, google, html(
    '<canvas style="display:block;width:100vw;height:100vh;touch-action:none"></canvas><script>'
    + 'for (const type of ["pointerdown", "pointerup", "touchstart", "touchend", "touchmove", "click"]) {'
    + 'document.querySelector("canvas").addEventListener(type, (event) => { event.preventDefault(); event.stopPropagation(); }, { passive: false }); }'
    + '</script>', '<style>html,body{margin:0;overflow:hidden}</style>',
  ));
  await expect(noteFrame(page).locator('canvas')).toBeVisible();
  await tap(page, 200, 100);
  await hidden(page);
  await tap(page, 200, 100);
  await shown(page);
  // 旋轉與切回 App 也會叫出。
  await tap(page, 200, 100);
  await hidden(page);
  await page.setViewportSize(LANDSCAPE);
  await shown(page);
  await tap(page, 200, 100);
  await hidden(page);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await shown(page);
});

test('Escape in the note reaches the back button, and focus moves sensibly', async ({ page, site, google }) => {
  await open(page, site, google, html(tall('<h1>鍵盤</h1><a href="#end">連結</a><input aria-label="欄位">'
    + '<script>addEventListener("keydown", (event) => { if (event.key === "Escape" && window.own) event.preventDefault(); });</script>')));
  await expect(noteHeading(page)).toBeVisible();
  await expect(frame(page)).toBeFocused();
  await scrollNote(page, 1500);
  await hidden(page);
  await inNote(page, () => { window.own = true; });
  await page.keyboard.press('Escape'); // 筆記自己處理
  await inNote(page, () => new Promise((resolve) => setTimeout(resolve, 20)));
  await hidden(page);
  await inNote(page, () => { window.own = false; });
  await noteFrame(page).getByLabel('欄位').evaluate((field) => field.focus({ preventScroll: true }));
  await page.keyboard.press('Escape'); // 欄位裡的 Esc 不干擾
  await inNote(page, () => new Promise((resolve) => setTimeout(resolve, 20)));
  await expect(page.locator('#reader-back')).not.toBeFocused();

  await inNote(page, () => document.activeElement.blur());
  await page.keyboard.press('Escape');
  await expect(page.locator('#reader-back')).toBeFocused();
  await shown(page);
  await expect(page.locator('#reader-back')).toHaveCSS('outline-style', 'solid');
  // 清單隱藏時 Tab 不會走進去。
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement.closest('#home')))).toBe(false);
  }
  await page.locator('#reader-back').focus();
  await page.keyboard.press('Escape');
  await expect(frame(page)).toHaveCount(0);
  await expect(row(page, '筆記')).toBeFocused();

  // 清單、設定、搜尋以鍵盤完成。
  await page.keyboard.press('Enter');
  await expect(frame(page)).toBeFocused();
  await back(page);
  await page.getByRole('button', { name: '設定' }).press('Enter');
  await expect(page.locator('#setup-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '設定' })).toBeFocused();
  await page.getByLabel('搜尋筆記名稱').fill('筆');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('搜尋筆記名稱')).toHaveValue('');
});

/** 畫面截圖上一點的顏色。 */
async function pixel(page, x, y) {
  const data = (await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' })).toString('base64');
  const reader = await page.context().newPage();
  const color = await reader.evaluate(async (source) => {
    const image = new Image();
    image.src = `data:image/png;base64,${source}`;
    await image.decode();
    const context = document.createElement('canvas').getContext('2d');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, data);
  await reader.close();
  return color;
}
const edges = (page) => page.evaluate(() => [
  ...[document.documentElement, document.getElementById('reader')].map((node) => getComputedStyle(node).backgroundColor),
  ...[...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => meta.content),
]);
const painted = (color) => [color, color, color, color];

for (const scheme of ['light', 'dark']) {
  test(`screen edges follow each page's background and notes keep their own colours (${scheme} system)`, async ({ page, site, google }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const link = (name) => `<a href="${name}" style="display:block;margin-top:300px">${name}</a>`;
    await open(page, site, google, html(link('two.html'), '<style>body{background:rgb(10, 20, 30);color:white}</style>'), {
      files: {
        'two.html': html(link('auto.html'), '<style>html{background:rgb(40, 50, 60)}body{background:red;height:10px}</style>'),
        'auto.html': html(link('plain.html'), '<meta name="color-scheme" content="light dark">'),
        'plain.html': html(link('index.html')),
      },
    });
    const follow = (name) => noteFrame(page).getByRole('link', { name }).click();
    const theme = async (color) => expect.poll(() => edges(page)).toEqual(painted(color));
    await theme('rgb(10, 20, 30)');
    await safeAreas(page, { top: 47, bottom: 34 });
    // 換頁過程不閃白。
    await page.evaluate(() => {
      window.colors = [];
      new MutationObserver(() => window.colors.push(document.documentElement.style.getPropertyValue('--note-bg')))
        .observe(document.documentElement, { attributeFilter: ['style'] });
    });
    await follow('two.html');
    await theme('rgb(40, 50, 60)');
    expect(await page.evaluate(() => window.colors.filter((color) => /255, 255, 255|#fff/.test(color)))).toEqual([]);
    await follow('auto.html');
    await theme(scheme === 'dark' ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)');
    await expect.poll(() => pixel(page, 380, 800)).toEqual(scheme === 'dark' ? [18, 18, 18] : [255, 255, 255]);
    await follow('plain.html');
    // 沒有設定背景與 color-scheme 的筆記維持瀏覽器預設的白底黑字。
    await theme('rgb(255, 255, 255)');
    await expect.poll(() => pixel(page, 380, 800)).toEqual([255, 255, 255]);
    await expect(noteFrame(page).locator('body')).toHaveCSS('color', 'rgb(0, 0, 0)');

    await page.locator('#reader-back').press('Enter');
    const own = scheme === 'dark' ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)';
    await expect(page.locator('html')).toHaveCSS('background-color', own);
    expect(await page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((meta) => meta.content)))
      .toEqual(['#ffffff', '#121212']);
  });
}

/** WCAG 相對亮度對比。 */
const contrast = (page, selector) => page.locator(selector).first().evaluate((node) => {
  const parse = (color) => color.match(/[\d.]+/g).map(Number);
  let element = node;
  let background = [0, 0, 0, 0];
  while (element && (background = parse(getComputedStyle(element).backgroundColor))[3] === 0) element = element.parentElement;
  const light = ([r, g, b]) => [r, g, b]
    .map((value) => value / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
  const [a, b] = [light(parse(getComputedStyle(node).color)), light(background)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});

test('the interface follows the system colours with readable contrast', async ({ page, site, google }) => {
  addNote(google, 'a', '甲');
  await synced(page, site);
  const backgrounds = [];
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    backgrounds.push(await page.locator('html').evaluate((node) => getComputedStyle(node).backgroundColor));
    const check = async (selectors) => {
      for (const selector of selectors) {
        expect(await contrast(page, selector), `${scheme} ${selector}`).toBeGreaterThanOrEqual(4.5);
      }
    };
    await check(['h1', '#sync', '#open-settings', '#synced-at', '#entries .state', '#entries .kind', '#entries .name', '#entries .keep', '#location', 'label[for=search]']);
    await openNote(page, '甲');
    await check(['#reader-back', '#reader-title']);
    await back(page);
    await page.getByRole('button', { name: '設定' }).click();
    await check(['#setup-title', '#save-folder', '#folder-input', '#signout', '#space-usage']);
    await page.locator('#space-clear-all').click();
    await check(['#confirm-title', '#confirm-text', '#confirm-delete']);
    await page.getByRole('button', { name: '取消' }).last().click();
    await page.locator('#cancel-setup').click();
  }
  expect(backgrounds).toEqual(['rgb(255, 255, 255)', 'rgb(18, 18, 18)']);
});

test('a missing page follows the system colours', async ({ page, site, google }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, site, google, html('<a href="none.html">壞</a>'));
  await noteFrame(page).getByRole('link', { name: '壞' }).click();
  await expect(noteFrame(page).locator('code')).toBeVisible();
  await expect.poll(() => edges(page)).toEqual(painted('rgb(18, 18, 18)'));
});

/** 可見按鈕的觸控目標，以及清單列內互不重疊。 */
const problems = (page) => page.evaluate(() => {
  const visible = (node) => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
  const small = [...document.querySelectorAll('button, input:not([type=checkbox])')].filter(visible)
    .filter((node) => { const { width, height } = node.getBoundingClientRect(); return width < 44 || height < 44; })
    .map((node) => `小 ${node.id || node.textContent}`);
  const overlaps = [...document.querySelectorAll('li')].filter(visible).flatMap((item) => {
    const boxes = [...item.children].map((child) => child.getBoundingClientRect());
    return boxes.flatMap((a, i) => boxes.slice(i + 1)
      .filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
      .map(() => `重疊 ${item.textContent}`));
  });
  return [...small, ...overlaps];
});
const LONG = '這是一份名稱相當長的筆記-abcdefghijklmnopqrstuvwxyz0123456789';

test('every size lays out without sideways scrolling, overlap or small targets', async ({ page, site, google }) => {
  addNote(google, 'a', LONG);
  google.files.push(entry('c', '分類/', FAKE_ROOT_ID));
  await synced(page, site);
  await openNote(page, LONG);
  await back(page);
  const sizes = [
    { width: 320, height: 568 }, { width: 375, height: 667 }, PORTRAIT, LANDSCAPE, TABLET_PORTRAIT, TABLET, DESKTOP,
  ];
  for (const font of ['', '200%']) {
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, font);
    for (const size of sizes) {
      await page.setViewportSize(size);
      const label = `${size.width}x${size.height} ${font}`;
      expect(await sideOverflow(page), label).toEqual([]);
      expect(await problems(page), label).toEqual([]);
      // 名稱有足夠的寬度，不是一個字一行。
      expect((await box(row(page, LONG).locator('.name'))).width, label).toBeGreaterThanOrEqual(Math.min(size.width * 0.45, 160));
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  for (const size of sizes) {
    await page.setViewportSize(size);
    await openNote(page, LONG);
    const view = page.viewportSize();
    const sync = await box(page.locator('#reader-sync'));
    expect(sync.x + sync.width).toBeLessThanOrEqual(view.width);
    expect(await problems(page), `閱讀 ${size.width}`).toEqual([]);
    await back(page);
    await page.getByRole('button', { name: '設定' }).click();
    expect(await sideOverflow(page), `設定 ${size.width}`).toEqual([]);
    expect(await problems(page), `設定 ${size.width}`).toEqual([]);
    await page.locator('#cancel-setup').click();
  }
});

test('wide screens show the list beside the note, and switching keeps each position', async ({ page, site, google }) => {
  await page.setViewportSize(TABLET);
  note(google, html(tall('<h1>甲</h1>')), { id: 'a', name: '甲' });
  note(google, html(tall('<h1>乙</h1>')), { id: 'b', name: '乙' });
  for (let i = 0; i < 30; i += 1) google.files.push(entry(`many${i}`, `項目${i}.html`, FAKE_ROOT_ID));
  google.pageSize = 100;
  await synced(page, site);
  await expect(page.locator('#placeholder')).toContainText('選一份筆記');
  await expect(page.locator('#list-expand')).toBeHidden();
  expect((await box(home(page))).width).toBeLessThan(400);

  await openNote(page, '甲');
  await expect(noteHeading(page)).toHaveText('甲');
  await expect(home(page)).toBeVisible();
  await expect(page.locator('#placeholder')).toBeHidden();
  const list = (await box(home(page))).width;
  await fills(page, page.locator('#reader'), { x: list });
  await expect(row(page, '甲')).toHaveAttribute('aria-current', 'true');

  // 清單獨立捲動。
  await home(page).evaluate((node) => { node.scrollTop = 400; });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await scrollNote(page, 700);
  await home(page).evaluate((node) => { node.scrollTop = 0; });

  // 點開著的那一份不重新載入；點另一份直接切換，位置已保存。
  await inNote(page, () => { window.kept = true; });
  await row(page, '甲').click();
  expect(await inNote(page, () => window.kept)).toBe(true);
  await openNote(page, '乙');
  await expect(noteHeading(page)).toHaveText('乙');
  await expect(row(page, '乙')).toHaveAttribute('aria-current', 'true');
  await expect(row(page, '甲')).not.toHaveAttribute('aria-current');
  await expect(frame(page)).toHaveCount(1);
  await openNote(page, '甲');
  await expect.poll(() => noteFrame(page).locator(':root').evaluate(() => window.scrollY)).toBe(700);

  // 設定、搜尋、下載畫面在左欄，右邊的筆記留著。
  await inNote(page, () => { window.kept = true; });
  await page.getByRole('button', { name: '設定' }).click();
  await expect(page.locator('#space')).toBeVisible();
  await expect(frame(page)).toBeVisible();
  await page.locator('#cancel-setup').click();
  await page.getByLabel('搜尋筆記名稱').fill('乙');
  await expect(page.locator('#result-entries .entry')).toHaveCount(1);
  await page.locator('#search-clear').click();
  google.delay = ({ kind }) => (kind === 'media' ? new Promise(() => {}) : null);
  await row(page, '項目3').click();
  await expect(page.locator('#download-title')).toHaveText('項目3');
  await expect(frame(page)).toBeVisible();
  await page.locator('#download-cancel').click();
  await expect(page.locator('#entries')).toBeVisible();
  expect(await inNote(page, () => window.kept)).toBe(true);

  // 返回後清單停在使用者目前的位置。
  await home(page).evaluate((node) => { node.scrollTop = 500; });
  await back(page);
  await expect(page.locator('#placeholder')).toBeVisible();
  expect(await home(page).evaluate((node) => node.scrollTop)).toBe(500);
});

test('the list can be collapsed, the choice is remembered, and the note then fills the window', async ({ page, site, google }) => {
  await page.setViewportSize(DESKTOP);
  note(google, html(tall('<h1>甲</h1>')), { name: '甲' });
  await synced(page, site);
  await page.getByRole('button', { name: '收合清單' }).click();
  await expect(home(page)).toBeHidden();
  await expect(page.getByRole('button', { name: '顯示清單' })).toBeFocused();
  await page.reload();
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(home(page)).toBeHidden();
  await page.getByRole('button', { name: '顯示清單' }).press('Enter');
  await openNote(page, '甲');
  const toggle = page.getByRole('button', { name: '清單', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await inNote(page, () => { window.kept = true; });
  await toggle.click();
  await expect(home(page)).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await fills(page, page.locator('#reader'));
  await scrollNote(page, 1200);
  await hidden(page);
  await fills(page, frame(page));
  await scrollNote(page, 0);
  await toggle.click();
  await expect(home(page)).toBeVisible();
  expect(await inNote(page, () => window.kept)).toBe(true);
  // 收合著清單關閉筆記時，焦點落在「顯示清單」。
  await toggle.click();
  await back(page);
  await expect(page.getByRole('button', { name: '顯示清單' })).toBeFocused();
});

test('resizing across the breakpoint and rotating never reloads the note', async ({ page, site, google }) => {
  await page.setViewportSize(TABLET_PORTRAIT);
  note(google, html(tall('<h1>甲</h1><a href="two.html">二</a>')), {
    name: '甲', files: { 'two.html': html(tall('<h1>第二頁</h1><input aria-label="欄位">')) },
  });
  for (let i = 0; i < 30; i += 1) google.files.push(entry(`many${i}`, `項目${i}.html`, FAKE_ROOT_ID));
  google.pageSize = 100;
  await synced(page, site);
  await openNote(page, '甲');
  await expect(home(page)).toBeVisible(); // 平板直向也是雙欄
  await noteFrame(page).getByRole('link', { name: '二' }).click();
  await noteFrame(page).getByLabel('欄位').fill('打到一半');
  await scrollNote(page, 800);
  await inNote(page, () => { window.kept = true; });
  for (const size of [PORTRAIT, TABLET, LANDSCAPE, { width: 500, height: 768 }, DESKTOP, PORTRAIT]) {
    await page.setViewportSize(size);
    const wide = size.width >= 744 && size.height >= 500;
    await expect(home(page)).toBeVisible({ visible: wide });
    const x = wide ? (await box(home(page))).width : 0;
    await fills(page, page.locator('#reader'), { x });
    await fills(page, frame(page), { x }).catch(async () => {
      await shown(page); // 位於頁首附近時框架會讓出工具列
    });
    expect(await inNote(page, () => [window.kept, location.pathname.endsWith('two.html'), window.scrollY,
      document.querySelector('input').value])).toEqual([true, true, 800, '打到一半']);
  }
  await back(page);
  await expect(row(page, '甲')).toBeVisible();
});

test('the new version banner does not cover a full screen note', async ({ page, site, google }) => {
  await open(page, site, google, html(tall()));
  await page.evaluate(() => { document.getElementById('update').hidden = false; });
  const banner = page.locator('#update');
  await expect(banner).toBeVisible();
  await scrollNote(page, 1200);
  await hidden(page);
  await expect(banner).toBeHidden();
  await fills(page, frame(page));
  await scrollNote(page, 1100);
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: '稍後' }).click();
  await expect(banner).toBeHidden();
  await back(page);
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('button', { name: '重新載入' })).toBeVisible();
});
