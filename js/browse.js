// 清單畫面：首頁、離線、檔案三個分頁與搜尋結果，都由本機目錄與紀錄畫出。
import { categoryCard, hitCard, noteCard } from './cards.js';
import { findContent } from './content-search.js';
import { favorites } from './favorite.js';
import { icon } from './icons.js';
import { setKeepState } from './note-menu.js';
import { resetPreviews } from './preview.js';
import { recentIds } from './recent.js';
import { indexed, indexRevision, unreadable } from './search-index.js';
import { noteEntries } from './sync.js';
import { fold, searchTerms } from './text.js';

const element = (id) => document.getElementById(id);
const collator = new Intl.Collator('zh-Hant', { numeric: true });
const LISTS = ['entries', 'favorites-entries', 'recent-entries', 'result-entries', 'kept-entries', 'device-entries'];
const PROGRESS_DELAY_MS = 150; // 索引有進展時，合併一小段時間再重畫
const TONES = 4;
const SORT_KEY = 'mywebdbms-sort';
const VIEW_KEY = 'mywebdbms-view';

let catalog = null;
let path = []; // 「檔案」分頁由根資料夾之下到目前分類的 { id, name }
let actions = null;
let query = ''; // 搜尋字串
let tab = 'home';
const scrolls = new Map(); // 分頁 -> 捲動位置

const read = (key) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, value); } catch { /* 記不住不影響使用 */ }
};
let descending = read(SORT_KEY) === 'desc';
let asList = read(VIEW_KEY) === 'list';

export const displayName = ({ name, type }) => (type === 'file-note' ? name.replace(/(?<=.)\.html?$/i, '') : name);
const byName = (a, b) => collator.compare(a.label, b.label);

/** 目錄裡每個分類與筆記的上層分類，由根資料夾起：ID -> [{ id, name }]。 */
export function entryChains(catalog) {
  const chains = new Map();
  const seen = new Set();
  const walk = (id, chain) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const entry of catalog.categories.get(id)?.entries ?? []) {
      chains.set(entry.id, chain);
      if (entry.type === 'category') walk(entry.id, [...chain, { id: entry.id, name: entry.name }]);
    }
  };
  if (catalog) walk(catalog.rootId, [{ id: catalog.rootId, name: catalog.rootName }]);
  return chains;
}

/** 分類與它所有下層的筆記數。 */
function countNotes(id, seen = new Set()) {
  if (seen.has(id)) return 0;
  seen.add(id);
  return (catalog.categories.get(id)?.entries ?? [])
    .reduce((sum, entry) => sum + (entry.type === 'category' ? countNotes(entry.id, seen) : 1), 0);
}

/** 第一層分類各有顏色，下層沿用。 */
function tones() {
  return new Map((catalog?.categories.get(catalog.rootId)?.entries ?? [])
    .filter(({ type }) => type === 'category')
    .map((entry) => ({ id: entry.id, label: entry.name }))
    .sort(byName)
    .map(({ id }, index) => [id, index % TONES]));
}

/** 只存在這台裝置的筆記是哪一種。 */
export const deviceState = (record, catalog) => (
  catalog && record.rootId === catalog.rootId ? '雲端已移除' : '不在目前資料夾中');

/** 本機有、目錄裡沒有的筆記。類型變了（例如資料夾筆記成了分類）也算沒有。 */
function deviceOnly(entries) {
  return [...actions.records().values()].filter((record) => entries.get(record.id)?.type !== record.type);
}

const markedName = (chain) => chain.find((step) => actions.keeps().has(step.id))?.name ?? null;

/** 這一次重畫要用的查詢。 */
function context() {
  return { entries: noteEntries(catalog), chains: entryChains(catalog), tones: tones() };
}

/** 「⋯」選單需要的資料。where：''（在目錄裡）、'removed' 或 'outside'。 */
function menuInfo(id, title, chains, entries) {
  const record = actions.records().get(id);
  const listed = entries.get(id);
  const inCatalog = id === catalog?.rootId || chains.has(id);
  const gone = record && listed?.type !== record.type;
  let where = '';
  if (gone) where = deviceState(record, catalog) === '雲端已移除' ? 'removed' : 'outside';
  return {
    id,
    title,
    where,
    by: inCatalog ? markedName(chains.get(id) ?? []) : null,
    downloaded: Boolean(record),
    favorite: favorites().has(id),
  };
}

export function noteMenuInfo(id, title) {
  const { chains, entries } = context();
  return menuInfo(id, title, chains, entries);
}

function note(context, entry, { rootId = catalog?.rootId, state, path: where, moreSuffix = '' }) {
  const label = displayName(entry);
  const record = actions.records().get(entry.id);
  const chain = context.chains.get(entry.id);
  return noteCard({
    id: entry.id,
    label,
    state: state ?? actions.stateOf(entry.id),
    record,
    kept: Boolean(chain) && (actions.keeps().has(entry.id) || markedName(chain) !== null),
    favorite: favorites().has(entry.id),
    where,
    moreLabel: label + moreSuffix,
    onOpen: (event) => {
      lastHit = '';
      // 從收藏開啟的，返回時焦點回到收藏裡的卡片。
      const list = element('favorites-entries');
      list.dataset.last = list.contains(event.currentTarget) ? entry.id : '';
      actions.onOpen(entry, label, rootId);
    },
    onMore: () => actions.onMore(menuInfo(entry.id, label, context.chains, context.entries)),
  });
}

/** entry 是分類；根資料夾以「全部筆記」呈現。 */
function category(context, { id, name }, label = name) {
  const chain = context.chains.get(id) ?? [];
  const top = chain[1]?.id ?? id;
  return categoryCard({
    id,
    label,
    count: countNotes(id),
    tone: context.tones.get(top) ?? 0,
    kept: actions.keeps().has(id) || markedName(chain) !== null,
    onOpen: () => openCategory(id),
    onMore: () => actions.onMore({ ...menuInfo(id, label, context.chains, context.entries), category: true }),
  });
}

/** 切到「檔案」分頁並進入分類。 */
function openCategory(id) {
  const chain = entryChains(catalog).get(id);
  const self = chain?.at(-1) && catalog.categories.get(chain.at(-1).id).entries.find((entry) => entry.id === id);
  path = self ? [...chain.slice(1), { id, name: self.name }] : [];
  scrolls.delete('files');
  if (tab === 'files') {
    render();
    document.scrollingElement.scrollTop = 0;
  } else {
    showTab('files');
  }
}

function heading(text) {
  const node = document.createElement('h2');
  node.textContent = text;
  return node;
}

function list(cards) {
  const node = document.createElement('ul');
  node.className = 'grid';
  node.append(...cards);
  return node;
}

function renderEntries(context) {
  const id = (tab === 'files' && path.at(-1)?.id) || catalog?.rootId;
  const current = catalog?.categories.get(id);
  element('browser').hidden = !current || Boolean(query) || (tab !== 'home' && tab !== 'files');
  element('files-bar').hidden = tab !== 'files';
  element('warnings').hidden = tab !== 'files';
  if (!current) {
    element('entries').replaceChildren();
    element('warnings').replaceChildren();
    element('location-path').textContent = '';
    return;
  }

  const inside = tab === 'files' && path.length > 0;
  element('up').hidden = !inside;
  element('location-path').textContent = [catalog.rootName, ...(inside ? path : []).map((step) => step.name)].join(' / ');
  element('warnings').replaceChildren(...current.duplicates.map((name) => {
    const item = document.createElement('li');
    item.textContent = `有多個同名檔案「${name}」，只顯示最新修改的一個。`;
    return item;
  }));

  const steps = [{ id: catalog.rootId, name: catalog.rootName }, ...(inside ? path : [])];
  setKeepState(element('keep-current'), {
    id: steps.at(-1).id,
    label: inside ? steps.at(-1).name : '全部筆記',
    by: markedName(steps.slice(0, -1)),
    texts: inside
      ? { on: '已保留這個分類', off: '保留這個分類', inherited: '隨上層分類保留' }
      : { on: '已保留全部筆記', off: '保留全部筆記', inherited: '' },
  });

  const reverse = tab === 'files' && descending ? -1 : 1;
  const rows = current.entries
    .map((entry) => ({ entry, label: displayName(entry) }))
    .sort((a, b) => reverse * byName(a, b));
  const folders = rows.filter(({ entry }) => entry.type === 'category').map(({ entry }) => category(context, entry));
  const notes = rows.filter(({ entry }) => entry.type !== 'category').map(({ entry }) => note(context, entry, {}));
  const groups = [];
  // 首頁分段加上標題；「檔案」分頁依排序列出。
  if (folders.length) groups.push(...(tab === 'home' ? [heading('分類')] : []), list(folders));
  if (notes.length) groups.push(...(tab === 'home' ? [heading('筆記')] : []), list(notes));
  element('entries').replaceChildren(...groups);
  element('entries').classList.toggle('as-list', tab === 'files' && asList);
  element('empty').hidden = rows.length > 0;
}

function renderDevice(context) {
  const rows = deviceOnly(context.entries)
    .map((record) => ({ record, label: displayName(record) }))
    .sort(byName);
  element('device-entries').replaceChildren(...rows.map(({ record }) => note(
    context, record, { rootId: record.rootId, state: deviceState(record, catalog) },
  )));
  element('device').hidden = rows.length === 0;
  return rows.length;
}

/** 使用者自己選擇保留的分類與筆記；上層涵蓋的不另外列出。 */
function renderKept(context) {
  const marked = actions.keeps();
  const folders = new Map();
  const notes = new Map();
  if (catalog && marked.has(catalog.rootId)) folders.set(catalog.rootId, { id: catalog.rootId, name: '全部筆記' });
  for (const { entries } of catalog?.categories.values() ?? []) {
    for (const entry of entries) {
      if (marked.has(entry.id)) (entry.type === 'category' ? folders : notes).set(entry.id, entry);
    }
  }
  const sorted = (map) => [...map.values()].map((entry) => ({ entry, label: displayName(entry) })).sort(byName);
  element('kept-entries').replaceChildren(
    ...sorted(folders).map(({ entry }) => category(context, entry)),
    ...sorted(notes).map(({ entry }) => note(context, entry, {})),
  );
  const count = folders.size + notes.size;
  element('kept').hidden = count === 0;
  return count;
}

/** 目前名稱與狀態以目錄為準，只存在這台裝置的以紀錄為準。沒下載也不在目錄裡的無法開啟，回傳 null。 */
function openable(context, id) {
  const record = actions.records().get(id);
  const listed = context.entries.get(id);
  const inCatalog = listed && (!record || record.type === listed.type);
  const entry = inCatalog ? listed : record;
  if (!entry) return null;
  return {
    entry,
    state: inCatalog ? actions.stateOf(id) : deviceState(record, catalog),
    rootId: inCatalog ? catalog.rootId : record.rootId,
  };
}

/** 首頁上方的捷徑區塊（繼續閱讀、收藏）：太多時收合。 */
function renderShortcuts(context, { section, items, moreSuffix }) {
  element(`${section}-entries`).replaceChildren(...items.map(({ entry, state, rootId }) => note(
    context, entry, { state, rootId, moreSuffix },
  )));
  element(section).hidden = tab !== 'home' || Boolean(query) || items.length === 0;
  const all = element(section).classList.contains('all');
  element(`${section}-all`).textContent = all ? '收合' : `顯示全部（${items.length}）`;
}

function renderRecent(context) {
  const items = recentIds().flatMap((id) => openable(context, id) ?? []);
  renderShortcuts(context, { section: 'recent', items, moreSuffix: '（繼續閱讀）' });
}

function renderFavorites(context) {
  const items = [...favorites()]
    .flatMap((id) => openable(context, id) ?? [])
    .sort((a, b) => collator.compare(displayName(a.entry), displayName(b.entry)));
  renderShortcuts(context, { section: 'favorites', items, moreSuffix: '（收藏）' });
}

/** 名稱搜尋所有分類與只存在這台裝置的筆記，內容搜尋已下載的筆記；每個詞都要符合。 */
function renderResults(context) {
  const terms = searchTerms(query);
  const names = tab === 'offline' ? [] : terms;
  element('results').hidden = !names.length || tab === 'settings';
  if (!names.length) {
    element('result-entries').replaceChildren();
    clearContent();
    return;
  }
  const found = [
    ...[...context.entries.values()].map((entry) => ({
      entry,
      where: (context.chains.get(entry.id) ?? []).map((step) => step.name).join(' / '),
      rootId: catalog.rootId,
    })),
    ...deviceOnly(context.entries).map((record) => ({
      entry: record, where: '只存在這台裝置', state: deviceState(record, catalog), rootId: record.rootId,
    })),
  ]
    .map((each) => ({ ...each, label: displayName(each.entry) }))
    .filter(({ label }) => terms.every((term) => fold(label).includes(term)))
    .sort(byName);
  element('result-entries').replaceChildren(...found.map(({ entry, where, state, rootId }) => note(
    context, entry, { state, rootId, path: where },
  )));
  element('results-summary').textContent = found.length
    ? `找到 ${found.length} 份筆記。`
    : '找不到名稱符合的筆記。';
  renderContent(context, terms);
}

let contentKey = ''; // 畫面上（或正在找）的內容結果
let contentTurn = 0; // 新的搜尋讓舊的作廢
let lastHit = ''; // 最後開啟的內容結果，返回時焦點回到它

function clearContent() {
  contentKey = '';
  contentTurn += 1;
  element('content-entries').replaceChildren();
  element('content-entries').removeAttribute('aria-busy');
  element('content-summary').textContent = '';
}

/** 已下載的筆記，目錄裡有的用目錄的名稱。 */
function searchable(context) {
  return [...actions.records().values()].map((record) => {
    const listed = context.entries.get(record.id);
    const inCatalog = listed?.type === record.type;
    const entry = inCatalog ? listed : record;
    return { record, entry, label: displayName(entry), rootId: inCatalog ? catalog.rootId : record.rootId };
  }).sort(byName);
}

function contentSummary(notes, context, total) {
  const missing = [...context.entries.keys()].filter((id) => !actions.records().has(id)).length;
  const failed = notes.filter(({ record }) => unreadable(record)).length;
  const pending = notes.filter(({ record }) => !indexed(record) && !unreadable(record)).length;
  const cut = notes.filter(({ record }) => indexed(record)?.truncated).length;
  return [
    total ? `在 ${total} 份筆記的內容找到。` : '已下載筆記的內容中找不到。',
    total > 50 ? '只列出前 50 份，請輸入更多字縮小範圍。' : '',
    pending ? `還有 ${pending} 份準備中，好了會自動補上。` : '',
    missing ? `另有 ${missing} 份尚未下載，沒有搜尋。` : '',
    cut ? `有 ${cut} 份筆記內容太長，只搜尋前面的部分。` : '',
    failed ? `有 ${failed} 份筆記讀不到內容，沒有搜尋。` : '',
  ].join('');
}

/** 內容結果非同步產生；搜尋與資料都沒變時保留畫面上的結果。 */
async function renderContent(context, terms) {
  const notes = searchable(context);
  const key = JSON.stringify([terms, indexRevision(), context.entries.size,
    notes.map(({ record, label, rootId }) => [record.id, record.cacheName, label, rootId])]);
  if (key === contentKey) return;
  contentKey = key;
  contentTurn += 1;
  const turn = contentTurn;
  const list = element('content-entries');
  list.setAttribute('aria-busy', 'true');
  const result = await findContent(notes, terms, () => turn !== contentTurn);
  if (!result || turn !== contentTurn) return;
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  list.replaceChildren(...result.found.map(({ record, entry, label, rootId, pages, more }) => hitCard({
    id: record.id,
    label,
    pages,
    more,
    last: lastHit,
    onOpen: (path, hit) => {
      lastHit = hit;
      actions.onOpen(entry, label, rootId, { path, terms });
    },
  })));
  if (focused) list.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  element('content-summary').textContent = contentSummary(notes, context, result.total);
  list.removeAttribute('aria-busy');
}

let progress = null;

/** 索引有進展：只更新內容結果。 */
export function refreshContent() {
  progress ??= setTimeout(() => {
    progress = null;
    const terms = searchTerms(query);
    if (terms.length && !element('results').hidden) renderContent(context(), terms);
  }, PROGRESS_DELAY_MS);
}

function renderTools() {
  const sort = element('sort');
  sort.replaceChildren('名稱', icon(descending ? 'down' : 'up'));
  sort.setAttribute('aria-label', `排序：名稱${descending ? '降冪' : '升冪'}，按一下改為${descending ? '升冪' : '降冪'}`);
  const view = element('view');
  view.replaceChildren(icon(asList ? 'cards' : 'list'));
  view.setAttribute('aria-label', asList ? '改用卡片顯示' : '改用清單顯示');
}

/** 重畫會換掉按鈕，鍵盤與螢幕報讀的焦點要接回同一顆。 */
function render() {
  if (!actions) return;
  const focused = document.activeElement;
  const holder = LISTS.find((id) => element(id).contains(focused));
  const key = holder && [holder, focused.className, focused.dataset.id];
  resetPreviews();
  element('searchbar').hidden = tab === 'offline';
  element('synced-at').hidden = tab === 'offline';
  element('offline').hidden = tab !== 'offline';
  const shared = context();
  renderEntries(shared);
  const count = renderKept(shared) + renderDevice(shared);
  element('offline-empty').hidden = count > 0;
  renderRecent(shared);
  renderFavorites(shared);
  renderResults(shared);
  if (!key) return;
  [...element(key[0]).querySelectorAll('button')]
    .find((node) => node.className === key[1] && node.dataset.id === key[2])
    ?.focus({ preventScroll: true });
}

export const currentTab = () => tab;

/** 切換分頁，各分頁記住自己的捲動位置。「設定」的內容由呼叫端顯示。 */
export function showTab(next) {
  const scroller = document.scrollingElement;
  const changed = next !== tab;
  if (changed) scrolls.set(tab, scroller.scrollTop);
  tab = next;
  document.body.dataset.tab = tab;
  for (const button of element('nav').children) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  render();
  if (changed) scroller.scrollTop = scrolls.get(tab) ?? 0;
}

export function initBrowse(handlers) {
  actions = handlers;
  renderTools();
  document.body.dataset.tab = tab;
}

/** 組字期間不篩選，也絕不改寫搜尋框的內容。 */
function search(value) {
  query = value.trim() ? value : '';
  element('search-clear').hidden = !value;
  render();
}

element('search').addEventListener('input', (event) => {
  if (!event.isComposing) search(event.target.value);
});
element('search').addEventListener('compositionend', (event) => search(event.target.value));
element('search-clear').addEventListener('click', () => {
  clearSearch();
  element('search').focus();
});

export function clearSearch() {
  element('search').value = '';
  search('');
}

/** 上方的區塊高度改變，但眼前的清單留在原處。 */
export function refreshKeepingPlace() {
  const scroller = document.scrollingElement;
  const start = () => element('list-start').getBoundingClientRect().top;
  const before = start();
  const at = scroller.scrollTop;
  render();
  if (before < 0 && !element('library').hidden) scroller.scrollTop = at + start() + scroller.scrollTop - before - at;
}

/** 下載狀態或離線保留改變時重畫清單。 */
export function refreshBrowse() {
  render();
}

/** 換上新的目錄；目前所在的分類仍存在時留在原處。 */
export function showCatalog(next) {
  const kept = [];
  let parent = next?.rootId;
  if (catalog && next && catalog.rootId === next.rootId) {
    for (const step of path) {
      const found = next.categories.get(parent)?.entries.find((entry) => entry.id === step.id);
      if (found?.type !== 'category') break;
      kept.push({ id: found.id, name: found.name });
      parent = found.id;
    }
  }
  catalog = next;
  path = kept;
  render();
}

element('up').addEventListener('click', () => {
  path.pop();
  render();
  document.scrollingElement.scrollTop = 0;
});
element('sort').addEventListener('click', () => {
  descending = !descending;
  write(SORT_KEY, descending ? 'desc' : 'asc');
  renderTools();
  render();
});
element('view').addEventListener('click', () => {
  asList = !asList;
  write(VIEW_KEY, asList ? 'list' : 'cards');
  renderTools();
  render();
});
for (const section of ['recent', 'favorites']) {
  element(`${section}-all`).addEventListener('click', () => {
    const all = element(section).classList.toggle('all');
    element(`${section}-all`).setAttribute('aria-expanded', String(all));
    render();
  });
}
