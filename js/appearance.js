// 筆記的底色與左右安全區域：讓螢幕邊緣和筆記連成一片。不修改筆記檔案，只調整已載入的文件。
const DARK = 'rgb(18, 18, 18)';
const LIGHT = 'rgb(255, 255, 255)';

const transparent = (color) => color === 'transparent' || /^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color);

/** 筆記畫布的底色；樣式還沒到齊時回傳 null，沿用目前的顏色，換頁才不會閃白。 */
export function canvasColor(doc) {
  if (!doc.body || doc.readyState === 'loading') return null;
  if (doc.readyState !== 'complete'
    && [...doc.querySelectorAll('link[rel~="stylesheet"]')].some((link) => !link.sheet)) return null;
  const win = doc.defaultView;
  const root = win.getComputedStyle(doc.documentElement);
  for (const color of [root.backgroundColor, win.getComputedStyle(doc.body).backgroundColor]) {
    if (!transparent(color)) return color;
  }
  // 沒有設定背景：依筆記宣告的 color-scheme，沒宣告就是瀏覽器預設的白底。
  const declared = root.colorScheme === 'normal'
    ? doc.querySelector('meta[name="color-scheme"]')?.content ?? ''
    : root.colorScheme;
  const dark = /dark/.test(declared) && (!/light/.test(declared) || matchMedia('(prefers-color-scheme: dark)').matches);
  return dark ? DARK : LIGHT;
}

const themes = [...document.querySelectorAll('meta[name="theme-color"]')]
  .map((meta) => ({ meta, own: meta.content }));
let painted = null;

/** 外框、回彈露出的底色與狀態列；null 代表回到主介面的配色。 */
export function paint(color) {
  if (color === painted) return;
  painted = color;
  const root = document.documentElement;
  if (color) root.style.setProperty('--note-bg', color);
  else root.style.removeProperty('--note-bg');
  for (const { meta, own } of themes) meta.content = color ?? own;
}

const padded = new WeakMap(); // 根元素 -> { 邊: { inline, priority, own } }

/**
 * 橫向時瀏海在左右兩側，框架裡的 env() 在 iOS 不可靠，由外框在根元素加內距。
 * 根元素的背景仍鋪滿整個畫面；沒有安全區域時完全不動筆記。
 */
export function padSides(doc, insets) {
  const root = doc.documentElement;
  if (!root?.style) return;
  for (const side of ['left', 'right']) {
    const property = `padding-${side}`;
    let saved = padded.get(root);
    const applied = saved?.[side];
    if (insets[side] > 0) {
      if (!saved) padded.set(root, saved = {});
      saved[side] ??= {
        inline: root.style.getPropertyValue(property),
        priority: root.style.getPropertyPriority(property),
        own: parseFloat(doc.defaultView.getComputedStyle(root).getPropertyValue(property)) || 0,
      };
      const value = `${Math.max(insets[side], saved[side].own)}px`;
      if (root.style.getPropertyValue(property) !== value) root.style.setProperty(property, value, 'important');
    } else if (applied) {
      root.style.setProperty(property, applied.inline, applied.priority);
      delete saved[side];
    }
  }
}
