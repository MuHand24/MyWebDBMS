// 工作單 05：完整閱讀體驗。
import {
  test, expect, back, noteFrame, noteHeading, noteState, openNote, persistent, row, synced, unpinned,
} from './fixtures.js';
import { entry, FAKE_ROOT_ID } from './server.js';

const bar = (page) => page.locator('#reader-bar');
const frame = (page) => page.locator('#reader iframe');
const notice = (page) => page.locator('#reader-notice');
const collapsed = /collapsed/;

const html = (body, head = '') => `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}${body}`;
/** 工具列收合時「返回」在畫面外，用鍵盤操作（聚焦時會顯示）。 */
const leave = (page) => page.locator('#reader-back').press('Enter');
const tall = (body = '', height = 3000) => `${body}<div style="height:${height}px"></div><p id="end">結尾</p>`;

/** 在根資料夾加入資料夾筆記。files 是 { 根目錄下的檔名或 sub/檔名: 內容 }。 */
function addNote(google, files, { id = 'n', name = '筆記' } = {}) {
  google.files.push(entry(id, `${name}/`, FAKE_ROOT_ID), entry(`${id}-sub`, 'sub/', id));
  Object.entries(files).forEach(([file, content], index) => {
    const nested = file.startsWith('sub/');
    google.files.push(entry(`${id}-f${index}`, nested ? file.slice(4) : file, nested ? `${id}-sub` : id, { content }));
  });
}

async function open(page, site, google, files) {
  addNote(google, files);
  await synced(page, site);
  await openNote(page, '筆記');
}

/** 在筆記裡執行，並等兩個畫面更新，讓 scroll 事件送達。 */
const inNote = (page, action, argument) => noteFrame(page).locator(':root').evaluate(async (root, [source, value]) => {
  const result = new Function('value', `return (${source})(value)`)(value);
  for (let i = 0; i < 2; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  return result;
}, [String(action), argument]);
const scrollNote = (page, y) => inNote(page, (top) => window.scrollTo({ top, behavior: 'instant' }), y);
const scrollElement = (page, selector, y) => inNote(page, ([query, top]) => {
  document.querySelector(query).scrollTop = top;
}, [selector, y]);
const scrollY = (page) => noteFrame(page).locator(':root').evaluate(() => Math.round(window.scrollY));
const href = (page) => noteFrame(page).locator(':root').evaluate(() => location.href);
/** 元素在整個畫面上的上緣。 */
const top = async (page, selector) => (await noteFrame(page).locator(selector).boundingBox()).y;
const barBottom = async (page) => {
  const box = await bar(page).boundingBox();
  return box.y + box.height;
};
const frameSize = (page) => frame(page).evaluate((element) => [element.offsetWidth, element.offsetHeight]);

/** 記下已寫入裝置的閱讀位置。 */
const recordSaves = (page) => page.addInitScript(() => {
  const put = IDBObjectStore.prototype.put;
  window.saved = [];
  IDBObjectStore.prototype.put = function record(value, key) {
    if (String(key).startsWith('position:')) this.transaction.addEventListener('complete', () => window.saved.push(value));
    return put.call(this, value, key);
  };
});
const lastSaved = (page) => page.evaluate(() => window.saved.at(-1));

test('the toolbar hides on scrolling down and returns on scrolling up, without moving the note', async ({ page, site, google }) => {
  await open(page, site, google, { 'index.html': html(tall('<h1 style="margin:0">頂端</h1><p style="position:absolute;top:1500px" id="mid">中段</p>')) });
  await expect(noteHeading(page)).toBeVisible();
  await expect(page.locator('#reader-content')).toHaveClass(/overlay/);
  // 頂端內容在工具列下方。
  expect(await top(page, 'h1')).toBeGreaterThanOrEqual(await barBottom(page) - 1);
  await expect(page.getByRole('button', { name: '同步', exact: true })).toHaveCount(1);
  const size = await frameSize(page);

  await scrollNote(page, 1200);
  await expect(bar(page)).toHaveClass(collapsed);
  await expect(page.locator('#reader-back')).not.toBeInViewport();
  const position = await top(page, '#mid');

  await scrollNote(page, 1197); // 細微抖動
  await expect(bar(page)).toHaveClass(collapsed);
  await scrollNote(page, 1150);
  await expect(bar(page)).not.toHaveClass(collapsed);
  await expect(page.locator('#reader-back')).toBeInViewport();
  // 工具列出現只蓋在上面：框架大小與捲動位置不變，內容只移動捲動的距離。
  expect(await frameSize(page)).toEqual(size);
  expect(await scrollY(page)).toBe(1150);
  expect(Math.abs(await top(page, '#mid') - (position + 50))).toBeLessThanOrEqual(1);

  await scrollNote(page, 1154); // 細微抖動
  await expect(bar(page)).not.toHaveClass(collapsed);
  await scrollNote(page, 1300);
  await expect(bar(page)).toHaveClass(collapsed);
  await scrollNote(page, 0);
  await expect(bar(page)).not.toHaveClass(collapsed);
  expect(await top(page, 'h1')).toBeGreaterThanOrEqual(await barBottom(page) - 1);

  // 底部附近保持顯示，結尾看得到。
  await scrollNote(page, 1200);
  await scrollNote(page, 100_000);
  await expect(bar(page)).not.toHaveClass(collapsed);
  await expect(noteFrame(page).locator('#end')).toBeInViewport();
});

test('a page that fits keeps the toolbar and hides nothing', async ({ page, site, google }) => {
  await open(page, site, google, {
    'index.html': html('<h1>短頁</h1><p style="position:fixed;bottom:0;margin:0" id="foot">底部</p>'),
  });
  await expect(noteHeading(page)).toBeVisible();
  await expect(page.locator('#reader-content')).not.toHaveClass(/overlay/);
  await expect(bar(page)).not.toHaveClass(collapsed);
  expect(await top(page, 'h1')).toBeGreaterThanOrEqual(await barBottom(page));
  await expect(noteFrame(page).locator('#foot')).toBeInViewport({ ratio: 1 });
});

test('a scrolling container inside the note drives the toolbar, small boxes do not', async ({ page, site, google }) => {
  await open(page, site, google, {
    'index.html': html(
      '<main><h1 style="margin:0">容器</h1><pre style="height:60px;overflow:auto">'
      + `${'行\n'.repeat(50)}</pre><div style="height:3000px"></div></main>`,
      '<style>body{margin:0;height:100vh;overflow:hidden}main{height:100vh;overflow:auto}</style>',
    ),
  });
  await expect(page.locator('#reader-content')).toHaveClass(/overlay/);
  expect(await top(page, 'h1')).toBeGreaterThanOrEqual(await barBottom(page) - 1);
  await scrollElement(page, 'pre', 300);
  await expect(bar(page)).not.toHaveClass(collapsed);
  await scrollElement(page, 'main', 900);
  await expect(bar(page)).toHaveClass(collapsed);
  await scrollElement(page, 'main', 700);
  await expect(bar(page)).not.toHaveClass(collapsed);

  // 位置也記在容器上。
  await leave(page);
  await openNote(page, '筆記');
  await expect.poll(() => noteFrame(page).locator('main').evaluate((main) => main.scrollTop)).toBe(700);
});

test('keyboard focus shows the toolbar and reduced motion removes the animation', async ({ page, site, google }) => {
  await open(page, site, google, { 'index.html': html(tall('<h1>焦點</h1>')) });
  await expect(page.locator('#reader-content')).toHaveClass(/overlay/);
  await expect(bar(page)).toHaveCSS('transition-duration', '0.2s');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(bar(page)).toHaveCSS('transition-duration', '0s');
  await scrollNote(page, 1000);
  await expect(bar(page)).toHaveClass(collapsed);
  await page.locator('#reader-back').focus();
  await expect(bar(page)).not.toHaveClass(collapsed);
  await scrollNote(page, 1500);
  await expect(bar(page)).not.toHaveClass(collapsed);
  await page.keyboard.press('Enter');
  await expect(frame(page)).toHaveCount(0);
});

// 瀏覽器無法模擬瀏海，實際量測在 layout.spec.js 以覆寫變數進行；這裡確認變數取自系統。
test('the reader is laid out inside the safe areas', async ({ page, site }) => {
  await page.goto(site.url);
  const rule = await page.evaluate(() => [...document.styleSheets[0].cssRules]
    .find((item) => item.selectorText === ':root').cssText);
  for (const side of ['top', 'right', 'bottom', 'left']) expect(rule).toContain(`env(safe-area-inset-${side}`);
  expect(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('viewport-fit=cover');
});

test('reopening returns to the same page, query, hash and position, also offline', async ({ playwright, browserName, site, google }) => {
  addNote(google, {
    'index.html': html('<a href="sub/two.html?x=1#part">二</a>'),
    'sub/two.html': html(tall('<h1>第二頁</h1><h2 id="part" style="margin-top:900px">段落</h2>')),
  });
  await persistent({ playwright, browserName }, async (launch) => {
    const page = await launch();
    await synced(page, site);
    await openNote(page, '筆記');
    await noteFrame(page).getByRole('link', { name: '二' }).click();
    await expect(noteHeading(page)).toHaveText('第二頁');
    await scrollNote(page, 1700);
    await leave(page); // 返回清單時立即保存

    await openNote(page, '筆記');
    await expect(noteHeading(page)).toHaveText('第二頁');
    await expect.poll(() => scrollY(page)).toBe(1700);
    expect(unpinned(await href(page))).toBe(`${site.url}viewer/n/sub/two.html?x=1#part`);
    await back(page);

    await site.stop();
    await google.stop();
    const offline = await launch();
    await offline.goto(site.url);
    await openNote(offline, '筆記');
    await expect(noteHeading(offline)).toHaveText('第二頁');
    await expect.poll(() => scrollY(offline)).toBe(1700);
    await expect(bar(offline)).not.toHaveClass(collapsed);
  });
});

test('the position is saved once scrolling stops and after switching pages', async ({ page, site, google }) => {
  await recordSaves(page);
  await open(page, site, google, {
    'index.html': html(tall('<a href="two.html">二</a>')),
    'two.html': html(tall('<h1>第二頁</h1>')),
  });
  await scrollNote(page, 800);
  await expect.poll(() => lastSaved(page)).toMatchObject({ path: '', y: 800 });
  await scrollNote(page, 0);
  await noteFrame(page).getByRole('link', { name: '二' }).click();
  await expect.poll(() => lastSaved(page)).toMatchObject({ path: 'two.html', y: 0 });
});

test('going to the background saves without waiting', async ({ page, site, google }) => {
  await recordSaves(page);
  await open(page, site, google, { 'index.html': html(tall('<h1>背景</h1>')) });
  await expect.poll(() => lastSaved(page)).toBeTruthy();
  await page.evaluate(() => { // 讓「停下來才保存」永遠不發生
    const real = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...rest) => (delay === 300 ? 0 : real(callback, delay, ...rest));
  });
  await scrollNote(page, 640);
  expect(await lastSaved(page)).toMatchObject({ y: 0 });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => lastSaved(page)).toMatchObject({ y: 640 });
});

/** 一開始很短，呼叫 grow() 才變高。 */
const growing = html('<h1>長高</h1><a href="#x" id="hit">點我</a><script>'
  + 'window.grow = () => { const block = document.createElement("div"); block.style.height = "3000px"; document.body.append(block); };'
  + '</script>');

for (const interrupted of [false, true]) {
  test(`restoring waits for late layout${interrupted ? ' but stops once the user acts' : ''}`, async ({ page, site, google }) => {
    await open(page, site, google, { 'index.html': growing });
    await expect(noteHeading(page)).toBeVisible();
    await inNote(page, () => window.grow());
    await scrollNote(page, 1500);
    await leave(page);

    await openNote(page, '筆記');
    await expect(noteHeading(page)).toBeVisible();
    await expect.poll(() => noteFrame(page).locator(':root').evaluate(() => document.readyState)).toBe('complete');
    expect(await scrollY(page)).toBe(0);
    if (interrupted) await noteHeading(page).click();
    await inNote(page, () => window.grow());
    if (interrupted) {
      await inNote(page, () => {});
      expect(await scrollY(page)).toBe(0);
    } else {
      await expect.poll(() => scrollY(page)).toBe(1500);
    }
  });
}

test('a last page that no longer exists falls back to the top of the entry page', async ({ page, site, google }) => {
  await open(page, site, google, {
    'index.html': html(tall('<h1>首頁</h1><a href="two.html">二</a>')),
    'two.html': html(tall('<h1>第二頁</h1>')),
  });
  await noteFrame(page).getByRole('link', { name: '二' }).click();
  await expect(noteHeading(page)).toHaveText('第二頁');
  await scrollNote(page, 900);
  await leave(page);
  await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('note:n:')) await (await caches.open(name)).delete('viewer/n/two.html');
    }
  });
  await openNote(page, '筆記');
  await expect(noteHeading(page)).toHaveText('首頁');
  expect(unpinned(await href(page))).toBe(`${site.url}viewer/n/`);
  expect(await scrollY(page)).toBe(0);
});

test('a missing page shows its path as text, leads home and keeps the last position', async ({ page, site, google }) => {
  await open(page, site, google, { 'index.html': html('<h1>首頁</h1><a href="%E7%BC%BA/%3Cb%3E%26.html?q=1">壞連結</a>') });
  await noteFrame(page).getByRole('link', { name: '壞連結' }).click();
  await expect(noteFrame(page).locator('body')).toContainText('找不到這個頁面或檔案');
  await expect(noteFrame(page).locator('code')).toHaveText('缺/<b>&.html');
  await expect(noteFrame(page).locator('b')).toHaveCount(0);
  await expect(page.locator('#reader-back')).toBeInViewport();
  await noteFrame(page).getByRole('link', { name: '回到首頁' }).click();
  await expect(noteHeading(page)).toHaveText('首頁');

  await noteFrame(page).getByRole('link', { name: '壞連結' }).click();
  await expect(noteFrame(page).locator('code')).toBeVisible();
  await back(page);
  await openNote(page, '筆記');
  await expect(noteHeading(page)).toHaveText('首頁');
});

/** external 位址的各種連結寫法。 */
const externalLinks = (origin) => html(
  `<h1>外部</h1>
  <p><a href="${origin}/plain">一般</a></p>
  <p><a href="${origin}/child"><span>子元素</span></a></p>
  <p><a href="${origin}/named" target="_top">指定目標</a></p>
  <p><a href="${origin}/stopped" onclick="event.stopPropagation()">攔住事件</a></p>
  <svg width="200" height="40"><a href="${origin}/svg"><text x="0" y="20">圖形連結</text></a></svg>
  <p><a href="${origin}/cancelled" id="cancelled">取消</a></p>
  <div id="later"></div>
  <script>
    document.getElementById('cancelled').addEventListener('click', (event) => event.preventDefault());
    const link = document.createElement('a');
    link.href = '${origin}/added';
    link.textContent = '後來加上';
    document.getElementById('later').append(link);
  </script>`,
);

test('external links open a new window without opener or referrer', async ({ page, context, site, google, external }) => {
  await open(page, site, google, { 'index.html': externalLinks(external.origin) });
  const note = noteFrame(page);
  await expect(noteHeading(page)).toHaveText('外部');
  const opened = [];
  context.on('page', (popup) => opened.push(popup));
  for (const [text, path] of [
    ['一般', 'plain'], ['子元素', 'child'], ['指定目標', 'named'], ['攔住事件', 'stopped'], ['圖形連結', 'svg'], ['後來加上', 'added'],
  ]) {
    const [popup] = await Promise.all([context.waitForEvent('page'), note.getByText(text).click()]);
    await popup.waitForURL(`${external.origin}/${path}`);
    expect(await popup.evaluate(() => [window.opener, document.referrer]), path).toEqual([null, '']);
    await popup.close();
    await expect(noteHeading(page)).toHaveText('外部');
  }
  await note.getByText('取消').click();
  await inNote(page, () => {});
  expect(opened).toHaveLength(6);
  expect(unpinned(await href(page))).toBe(`${site.url}viewer/n/`);
  await expect(notice(page)).toBeHidden();
});

test('mail, phone and javascript links leave the note in place', async ({ page, browserName, site, google }) => {
  // 測試用的 WebKit 沒有郵件與電話程式，會把頁面導過去；在該引擎只確認交給系統的目標。
  const hold = browserName === 'webkit'
    ? '<script>document.addEventListener("click", (event) => { if (/^(mailto|tel):/.test(event.target.href)) event.preventDefault(); });</script>'
    : '';
  await open(page, site, google, {
    'index.html': html('<h1>系統</h1><a href="mailto:a@example.com">寫信</a> <a href="tel:123">電話</a> '
      + `<a href="javascript:void(document.title='已執行')">執行</a>${hold}`),
  });
  const note = noteFrame(page);
  for (const name of ['寫信', '電話']) {
    await note.getByRole('link', { name }).click();
    await expect(note.getByRole('link', { name })).toHaveAttribute('target', '_top');
    await expect(noteHeading(page)).toHaveText('系統');
  }
  await note.getByRole('link', { name: '執行' }).click();
  await expect(page.locator('#reader-title')).toHaveText('已執行');
  await expect(note.getByRole('link', { name: '執行' })).not.toHaveAttribute('target');
  expect(page.url()).toBe(site.url);
});

test('internal links stay in the frame whatever their target, and anchors work', async ({ page, context, site, google }) => {
  await open(page, site, google, {
    'index.html': html('<h1>首頁</h1><a href="two.html" target="_blank">新窗</a> <a href="two.html" target="_top">頂層</a> '
      + '<a href="based.html">基準</a> <a href="#far">錨點</a><div style="height:2000px"></div><h2 id="far">遠處</h2>'
      + '<div style="height:2000px"></div>'),
    'two.html': html('<h1>第二頁</h1><a href="index.html">回</a>'),
    'based.html': html(tall('<h1>有基準</h1><a href="#far">頁內</a> <a href="two.html">相對</a>'
      + '<h2 id="far" style="margin-top:2000px">遠</h2>'), '<base href="sub/" target="_blank">'),
    'sub/two.html': html('<h1>子目錄的第二頁</h1>'),
  });
  const note = noteFrame(page);
  const popups = [];
  context.on('page', (popup) => popups.push(popup));
  for (const name of ['新窗', '頂層']) {
    await note.getByRole('link', { name }).click();
    await expect(noteHeading(page)).toHaveText('第二頁');
    await note.getByRole('link', { name: '回' }).click();
    await expect(noteHeading(page)).toHaveText('首頁');
  }
  await note.getByRole('link', { name: '錨點' }).click();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(1500);
  await expect(note.locator('#far')).toBeInViewport();
  await expect(bar(page)).toHaveClass(collapsed); // 不蓋住錨點目標
  await scrollNote(page, 0);

  await note.getByRole('link', { name: '基準' }).click();
  await expect(noteHeading(page)).toHaveText('有基準');
  await note.getByRole('link', { name: '頁內' }).click();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(1500);
  expect(unpinned(await href(page))).toBe(`${site.url}viewer/n/based.html#far`);
  await scrollNote(page, 0);
  await note.getByRole('link', { name: '相對' }).click();
  await expect(noteHeading(page)).toHaveText('子目錄的第二頁');
  expect(popups).toEqual([]);
});

test('addresses outside the note never load in the frame', async ({ page, site, google, external }) => {
  await open(page, site, google, {
    'index.html': html(`<h1>範圍</h1>
      <p><a href="../">上層</a></p><p><a href="/">根目錄</a></p><p><a href="/MyWebDBMS/index.html" target="_top">主程式</a></p>
      <p><a href="../trip/">別的筆記</a></p><p><a href="../../" onclick="event.stopPropagation()">攔住事件</a></p>
      <p><a href="../" id="cancelled">自行處理</a></p>
      <p><button onclick="location.href = '../../'">程式改網址</button></p>
      <p><button onclick="location.href = '${external.origin}/away'">程式外連</button></p>
      <script>document.addEventListener('click', (event) => {
        if (event.target.id === 'cancelled') { event.preventDefault(); event.target.textContent = '已處理'; }
      });</script>`),
  });
  const note = noteFrame(page);
  const root = `${site.url}viewer/n/`;
  await note.getByRole('link', { name: '自行處理' }).click();
  await expect(note.locator('#cancelled')).toHaveText('已處理');
  await expect(notice(page)).toBeHidden();

  for (const name of ['上層', '根目錄', '主程式', '別的筆記', '攔住事件', '程式改網址', '程式外連']) {
    const control = name.startsWith('程式') ? note.getByRole('button', { name }) : note.getByRole('link', { name });
    await note.locator(':root').evaluate(() => { window.kept = true; });
    await control.click();
    await expect(notice(page), name).toContainText('筆記以外的位置');
    await expect(noteHeading(page), name).toHaveText('範圍');
    expect(unpinned(await href(page)), name).toBe(root);
    expect(page.url(), name).toBe(site.url);
    // 連結根本不導覽：原本的頁面沒有被換掉再載回來。
    if (!name.startsWith('程式')) expect(await note.locator(':root').evaluate(() => window.kept), name).toBe(true);
    await page.getByRole('button', { name: '知道了' }).click();
    await expect(notice(page)).toBeHidden();
  }
});

test('links are handled before the page finishes loading', async ({ page, context, site, google, external }) => {
  // 這張圖片永遠不回應，頁面的 load 不會發生。
  site.changes['sw.js'] = (body) => `${body}
const realMatch = CacheStorage.prototype.match;
CacheStorage.prototype.match = function match(request, options) {
  return String(request).includes('slow.png') ? new Promise(() => {}) : realMatch.call(this, request, options);
};`;
  await open(page, site, google, {
    'index.html': html(`<h1>載入中</h1><a href="${external.origin}/early">外部</a> <a href="../">上層</a><img src="slow.png">`),
    'slow.png': 'x',
  });
  const note = noteFrame(page);
  await note.getByRole('link', { name: '上層' }).click();
  await expect(notice(page)).toBeVisible();
  const [popup] = await Promise.all([context.waitForEvent('page'), note.getByRole('link', { name: '外部' }).click()]);
  await popup.waitForURL(`${external.origin}/early`);
  expect(await popup.evaluate(() => window.opener)).toBe(null);
  expect(await note.locator(':root').evaluate(() => document.readyState)).not.toBe('complete');
});

test('the list keeps its place behind the reader', async ({ page, site, google }) => {
  for (let i = 0; i < 40; i += 1) google.files.push(entry(`many${i}`, `項目${i}.html`, FAKE_ROOT_ID));
  google.pageSize = 100;
  await synced(page, site);
  await row(page, '項目30').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  // 清單上方的「最近開啟」開啟後才出現，所以比的是那一列在畫面上的位置。
  const place = async () => (await row(page, '項目30').boundingBox()).y;
  const before = await place();
  for (let i = 0; i < 2; i += 1) { // 第一次經過下載畫面，第二次直接開啟
    await openNote(page, '項目30');
    await page.mouse.wheel(0, 500);
    await expect(page.locator('#home')).toBeHidden();
    await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
    await back(page);
    // 上方區塊高度可能不是整數像素，捲動位置則是。
    await expect.poll(async () => Math.abs(await place() - before)).toBeLessThanOrEqual(1);
  }
});

test('history navigation and quick reopening never leave the wrong note', async ({ page, site, google }) => {
  addNote(google, { 'index.html': html('<h1>甲</h1><a href="two.html">二</a>'), 'two.html': html('<h1>甲二</h1>') });
  addNote(google, { 'index.html': html('<h1>乙</h1>') }, { id: 'm', name: '另一份' });
  await synced(page, site);
  await openNote(page, '筆記');
  await noteFrame(page).getByRole('link', { name: '二' }).click();
  await expect(noteHeading(page)).toHaveText('甲二');
  await page.evaluate(() => window.history.back()); // 只有框架換頁，不能等主頁面的 load
  await expect(noteHeading(page)).toHaveText('甲');
  await expect(page.locator('#reader-title')).not.toBeEmpty();
  await back(page);
  await openNote(page, '另一份');
  await expect(noteHeading(page)).toHaveText('乙');
  await back(page);

  // 連點兩份，只開最後點的。
  await page.evaluate(() => {
    const [first, second] = ['筆記', '另一份'].map((name) => [...document.querySelectorAll('#entries .entry')]
      .find((item) => item.querySelector('.name').textContent === name));
    first.click();
    second.click();
  });
  await expect(noteHeading(page)).toHaveText('乙');
  await back(page);
  for (let i = 0; i < 3; i += 1) {
    await openNote(page, '筆記');
    await back(page);
    await openNote(page, '另一份');
    await expect(noteHeading(page)).toHaveText('乙');
    await expect(frame(page)).toHaveCount(1);
    await back(page);
  }
  await expect(noteState(page, '筆記')).toHaveText('已下載');
});
