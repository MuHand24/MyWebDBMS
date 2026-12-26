// 筆記的純文字：解析、走訪與比對，卡片預覽、搜尋索引與閱讀器定位共用。
// 筆記與主程式同源，所以只用 DOMParser 解析（不執行程式、不載入資源），取出的文字一律以 textContent 顯示。

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'MATH']);
export const BLOCKS = 'address, article, aside, blockquote, body, caption, dd, details, div, dl, dt, figcaption, figure, '
  + 'footer, h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, pre, section, summary, table, td, th, tr, ul';
const STEP = 256; // 對照位置用的分段長度
// 和前一個字一起正規化的字元：組合記號、諺文母音與尾音、半形濁點。
const JOINS = /^[\p{M}\u1160-\u11ff\u314f-\u3163\uff9e\uff9f]/u;

export const parseDocument = (source) => new DOMParser().parseFromString(source, 'text/html');

/** 走訪元素與文字節點，略過程式、樣式與內嵌內容；skipHidden 時一併略過 hidden 的元素。 */
export const contentWalker = (body, skipHidden = false) => body.ownerDocument.createTreeWalker(
  body,
  NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  {
    acceptNode: (node) => (node.nodeType === Node.ELEMENT_NODE
      && (SKIP.has(node.nodeName.toUpperCase()) || (skipHidden && node.hidden))
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT),
  },
);

/**
 * 頁面的純文字，區塊之間以換行分隔。空白一律換成一個空格字元（長度不變），
 * 所以 segments 的 start 加上節點內的位置就是在 text 裡的位置。超過 limit 個字就截斷。
 */
export function collectText(body, limit = Infinity) {
  let text = '';
  const segments = [];
  const walker = contentWalker(body);
  let block = null;
  let broken = false;
  let spaced = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === Node.ELEMENT_NODE) {
      broken ||= node.nodeName === 'BR';
      continue;
    }
    if (!node.data.trim()) {
      spaced = true;
      continue;
    }
    if (text.length >= limit) return { text, segments, truncated: true };
    const next = node.parentElement.closest(BLOCKS) ?? body;
    if (text && (broken || next !== block)) text += '\n';
    else if (text && spaced) text += ' ';
    block = next;
    broken = false;
    spaced = false;
    segments.push({ node, start: text.length });
    text += node.data.slice(0, limit - text.length).replace(/\s/g, ' ');
    if (node.data.length > limit - segments.at(-1).start) return { text, segments, truncated: true };
  }
  return { text, segments, truncated: false };
}

/** 搜尋比對：全形半形與大小寫視為相同。 */
export const fold = (text) => text.normalize('NFKC').toLowerCase().replaceAll('ς', 'σ');
export const searchTerms = (query) => fold(query).split(/\s+/).filter(Boolean);

/** i 之前不能切開：代理對的後半，或要和前一個字一起正規化。 */
function joined(text, i) {
  const code = text.charCodeAt(i);
  return (code >= 0xdc00 && code <= 0xdfff) || (code > 0x2ff && JOINS.test(String.fromCodePoint(text.codePointAt(i))));
}

const cut = (text, from) => {
  let end = Math.min(from, text.length);
  while (end < text.length && joined(text, end)) end += 1;
  return end;
};

/**
 * 正規化後的文字，以及把其中的位置換回原文的方法。NFKC 會改變長度，
 * 所以分段正規化並記下各段在兩邊的起點。
 */
export function foldText(text) {
  const blocks = []; // [原文起點, 正規化後起點]
  let folded = '';
  for (let start = 0; start < text.length;) {
    const end = cut(text, start + STEP);
    blocks.push([start, folded.length]);
    folded += fold(text.slice(start, end));
    start = end;
  }

  /** 正規化後的 position 落在原文的哪一個字：[起, 迄]。 */
  function locate(position) {
    let low = 0;
    let high = blocks.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (blocks[middle][1] <= position) low = middle;
      else high = middle - 1;
    }
    let [start, at] = blocks[low] ?? [0, 0];
    while (start < text.length) {
      const end = cut(text, start + 1);
      at += fold(text.slice(start, end)).length;
      if (position < at) return [start, end];
      start = end;
    }
    return [text.length, text.length];
  }

  return {
    folded,
    /** 正規化後的 [start, end) 在原文的範圍。 */
    range: (start, end) => [locate(start)[0], locate(end - 1)[1]],
  };
}

/** 符合處，最好的在前：同一行含有全部詞的地方，其次是每一個詞出現的地方。 */
export function* matches(folded, terms) {
  const [first] = terms;
  if (terms.length > 1) {
    for (let at = folded.indexOf(first); at >= 0;) {
      const start = folded.lastIndexOf('\n', at) + 1;
      const next = folded.indexOf('\n', at);
      const end = next < 0 ? folded.length : next;
      const line = folded.slice(start, end);
      const found = terms.map((term) => [line.indexOf(term), term.length]);
      if (found.every(([index]) => index >= 0)) {
        const [index, length] = found.sort(([a], [b]) => a - b)[0];
        yield [start + index, start + index + length];
      }
      at = folded.indexOf(first, end);
    }
  }
  for (let from = 0; ;) {
    let best = null;
    for (const term of terms) {
      const index = folded.indexOf(term, from);
      if (index >= 0 && (!best || index < best[0])) best = [index, index + term.length];
    }
    if (!best) return;
    yield best;
    from = best[1];
  }
}
