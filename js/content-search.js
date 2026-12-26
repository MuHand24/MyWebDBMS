// 內容搜尋：在索引裡找每個詞都符合的頁面，做出摘錄。摘錄以文字節點與 <mark> 組成。
import { indexed } from './search-index.js';
import { foldText, matches } from './text.js';

const PAGES_PER_NOTE = 3;
const NOTE_LIMIT = 50;
const BEFORE = 30; // 摘錄在符合處之前與之後的字數
const AFTER = 60;
const SLICE_MS = 8;

/** 把 text 裡符合的部分標出來：[[文字, 是否標示], ...]。 */
function highlight(text, terms) {
  const { folded, range } = foldText(text);
  const found = [];
  for (const term of terms) {
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) {
      found.push(range(at, at + term.length));
    }
  }
  found.sort(([a], [b]) => a - b);
  const pieces = [];
  let done = 0;
  for (const [start, end] of found) {
    if (end <= done) continue;
    const from = Math.max(start, done);
    if (from > done) pieces.push([text.slice(done, from), false]);
    pieces.push([text.slice(from, end), true]);
    done = end;
  }
  if (done < text.length) pieces.push([text.slice(done), false]);
  return pieces.map(([piece, marked]) => [piece.replace(/\s+/g, ' '), marked]);
}

/** 不把代理對切成兩半。 */
const whole = (text, at) => (/[\udc00-\udfff]/.test(text.charAt(at)) ? at - 1 : at);

function snippet({ text, index }, terms) {
  const first = matches(index.folded, terms).next().value;
  const at = first ? index.range(...first)[0] : 0;
  const from = whole(text, Math.max(0, at - BEFORE));
  const to = whole(text, Math.min(text.length, at + AFTER));
  const pieces = highlight(text.slice(from, to), terms);
  if (from > 0) pieces.unshift(['…', false]);
  if (to < text.length) pieces.push(['…', false]);
  return pieces;
}

/**
 * notes 是依顯示順序排好的 { record }。回傳符合的筆記（最多 NOTE_LIMIT 份附頁面摘錄）與總份數。
 * cancelled() 成立時中止並回傳 null；中間定時讓出畫面。
 */
export async function findContent(notes, terms, cancelled) {
  const found = [];
  let total = 0;
  let since = performance.now();
  for (const note of notes) {
    const pages = indexed(note.record)?.pages.filter((page) => terms
      .every((term) => page.index.folded.includes(term) || page.titleFolded.includes(term))) ?? [];
    if (!pages.length) continue;
    total += 1;
    if (found.length < NOTE_LIMIT) {
      found.push({
        ...note,
        pages: pages.slice(0, PAGES_PER_NOTE).map((page) => ({
          path: page.path,
          title: highlight(page.title || (page.path === 'index.html' ? note.label : page.path), terms),
          snippet: snippet(page, terms),
        })),
        more: Math.max(0, pages.length - PAGES_PER_NOTE),
      });
    }
    if (performance.now() - since > SLICE_MS) {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      if (cancelled()) return null;
      since = performance.now();
    }
  }
  return { found, total };
}
