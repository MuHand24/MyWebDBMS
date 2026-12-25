// 瀏覽畫面：顯示本機目錄，逐層進入分類。Drive 名稱一律以 textContent 顯示。
import { recentIds } from './recent.js';
import { noteEntries } from './sync.js';

const element = (id) => document.getElementById(id);
const collator = new Intl.Collator('zh-Hant', { numeric: true });

let catalog = null;
let path = []; // 由根資料夾之下到目前分類的 { id, name }
let actions = null;
let query = ''; // 搜尋字串
let openId = null; // 閱讀中的筆記

export const displayName = ({ name, type }) => (type === 'file-note' ? name.replace(/(?<=.)\.html?$/i, '') : name);
const byName = (a, b) => collator.compare(a.label, b.label);
/** 搜尋比對：全形半形與大小寫視為相同。 */
const fold = (text) => text.normalize('NFKC').toLowerCase();

/** 目錄裡每份筆記所在的分類，由根資料夾起：ID -> [{ id, name }]。 */
export function noteChains(catalog) {
  const chains = new Map();
  const seen = new Set();
  const walk = (id, chain) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const entry of catalog.categories.get(id)?.entries ?? []) {
      if (entry.type === 'category') walk(entry.id, [...chain, { id: entry.id, name: entry.name }]);
      else chains.set(entry.id, chain);
    }
  };
  if (catalog) walk(catalog.rootId, [{ id: catalog.rootId, name: catalog.rootName }]);
  return chains;
}

/** 只存在這台裝置的筆記是哪一種。 */
export const deviceState = (record, catalog) => (
  catalog && record.rootId === catalog.rootId ? '雲端已移除' : '不在目前資料夾中');

/** 本機有、目錄裡沒有的筆記。類型變了（例如資料夾筆記成了分類）也算沒有。 */
function deviceOnly(entries) {
  return [...actions.records().values()].filter((record) => entries.get(record.id)?.type !== record.type);
}

function span(className, text) {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

function button(className, text) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = text;
  return node;
}

/** 離線保留的開關。by 是涵蓋它的上層分類名稱：這時只能到那一層取消。 */
function setKeepState(node, { id, label, by, texts }) {
  const own = actions.keeps().has(id);
  node.dataset.id = id;
  node.disabled = by !== null;
  node.textContent = by !== null ? texts.inherited : texts[own ? 'on' : 'off'];
  node.setAttribute('aria-pressed', String(own || by !== null));
  node.setAttribute('aria-label', by === null
    ? `離線保留：${label}`
    : `離線保留：${label}（因上層分類「${by}」而保留，不能單獨取消）`);
  node.onclick = () => actions.onKeep(id, !own, label);
}

function keepButton(id, label, by) {
  const node = button('keep', '');
  setKeepState(node, { id, label, by, texts: { on: '已保留', off: '保留', inherited: '隨上層' } });
  return node;
}

function moreButton(id, title, where) {
  const node = button('more', '更多');
  node.dataset.id = id;
  node.setAttribute('aria-label', `更多動作：${title}`);
  node.addEventListener('click', () => actions.onMore({ id, title, where }));
  return node;
}

function noteButton(entry, label, state, rootId) {
  const box = button('entry note', '');
  box.addEventListener('click', () => actions.onOpen(entry, label, rootId));
  box.dataset.id = entry.id;
  box.append(span('kind', '筆記'), span('name', label), span('state', state));
  return box;
}

function row({ entry, label }, by) {
  const item = document.createElement('li');
  if (entry.type === 'category') {
    const box = button('entry category', '');
    box.addEventListener('click', () => {
      path.push({ id: entry.id, name: entry.name });
      render();
    });
    box.append(span('kind', '分類'), span('name', label));
    item.append(box, keepButton(entry.id, label, by));
    return item;
  }
  item.append(noteButton(entry, label, actions.stateOf(entry.id), catalog.rootId), keepButton(entry.id, label, by));
  if (actions.records().has(entry.id)) item.append(moreButton(entry.id, label, ''));
  return item;
}

function renderDevice() {
  const rows = deviceOnly(noteEntries(catalog))
    .map((record) => ({ record, label: displayName(record) }))
    .sort(byName);
  element('device-entries').replaceChildren(...rows.map(({ record, label }) => {
    const state = deviceState(record, catalog);
    const where = state === '雲端已移除' ? 'removed' : 'outside';
    const item = document.createElement('li');
    item.append(
      noteButton(record, label, state, record.rootId),
      moreButton(record.id, label, where),
    );
    return item;
  }));
  element('device').hidden = rows.length === 0;
}

/** 目前名稱與狀態以目錄為準，只存在這台裝置的以紀錄為準。 */
function renderRecent() {
  const entries = noteEntries(catalog);
  const rows = recentIds().flatMap((id) => {
    const record = actions.records().get(id);
    const listed = entries.get(id);
    const inCatalog = listed && (!record || record.type === listed.type);
    const entry = inCatalog ? listed : record;
    if (!entry) return []; // 沒下載也不在目錄裡，無法開啟
    const item = document.createElement('li');
    const state = inCatalog ? actions.stateOf(id) : deviceState(record, catalog);
    item.append(noteButton(entry, displayName(entry), state, inCatalog ? catalog.rootId : record.rootId));
    return [item];
  });
  element('recent-entries').replaceChildren(...rows);
  element('recent').hidden = Boolean(query) || path.length > 0 || rows.length === 0;
}

/** 搜尋所有分類與只存在這台裝置的筆記名稱；每個詞都要符合。 */
function renderResults() {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  element('results').hidden = !terms.length;
  if (!terms.length) {
    element('result-entries').replaceChildren();
    return;
  }
  const entries = noteEntries(catalog);
  const chains = noteChains(catalog);
  const found = [
    ...[...entries.values()].map((entry) => ({
      entry,
      where: (chains.get(entry.id) ?? []).map((step) => step.name).join(' / '),
      state: actions.stateOf(entry.id),
      rootId: catalog.rootId,
    })),
    ...deviceOnly(entries).map((record) => ({
      entry: record, where: '只存在這台裝置', state: deviceState(record, catalog), rootId: record.rootId,
    })),
  ]
    .map((each) => ({ ...each, label: displayName(each.entry) }))
    .filter(({ label }) => terms.every((term) => fold(label).includes(term)))
    .sort(byName);
  element('result-entries').replaceChildren(...found.map(({ entry, label, where, state, rootId }) => {
    const item = document.createElement('li');
    const box = noteButton(entry, label, state, rootId);
    box.querySelector('.name').after(span('path', where));
    item.append(box);
    return item;
  }));
  element('results-summary').textContent = found.length
    ? `找到 ${found.length} 份筆記。`
    : '找不到名稱符合的筆記。搜尋只比對筆記名稱，不包含內文。';
}

function renderCatalog() {
  const current = catalog && catalog.categories.get(path.at(-1)?.id ?? catalog.rootId);
  element('browser').hidden = !current || Boolean(query);
  if (!current) {
    element('entries').replaceChildren();
    element('warnings').replaceChildren();
    element('location').textContent = '';
    return;
  }

  element('up').hidden = path.length === 0;
  element('location').textContent = `目前位置：${[catalog.rootName, ...path.map((step) => step.name)].join(' / ')}`;
  element('warnings').replaceChildren(...current.duplicates.map((name) => {
    const item = document.createElement('li');
    item.textContent = `有多個同名檔案「${name}」，只顯示最新修改的一個。`;
    return item;
  }));

  const steps = [{ id: catalog.rootId, name: catalog.rootName }, ...path];
  const marked = (list) => list.find((step) => actions.keeps().has(step.id))?.name ?? null;
  const here = steps.at(-1);
  setKeepState(element('keep-current'), {
    id: here.id,
    label: path.length ? here.name : '全部筆記',
    by: marked(steps.slice(0, -1)),
    texts: path.length
      ? { on: '已保留這個分類', off: '保留這個分類', inherited: '隨上層分類保留' }
      : { on: '已保留全部筆記', off: '保留全部筆記', inherited: '' },
  });

  const rows = current.entries
    .map((entry) => ({ entry, label: displayName(entry) }))
    .sort((a, b) => (a.entry.type !== 'category') - (b.entry.type !== 'category') || byName(a, b));
  const by = marked(steps);
  element('entries').replaceChildren(...rows.map((each) => row(each, by)));
  element('empty').hidden = rows.length > 0;
}

/** 清單上標示目前開啟的筆記。 */
function markOpen() {
  for (const node of document.querySelectorAll('.entry.note')) {
    if (node.dataset.id === openId) node.setAttribute('aria-current', 'true');
    else node.removeAttribute('aria-current');
  }
}

export function markCurrent(id) {
  openId = id;
  markOpen();
}

/** 重畫會換掉按鈕，鍵盤與螢幕報讀的焦點要接回同一顆。 */
function render() {
  if (!actions) return;
  const lists = '#entries, #device-entries, #recent-entries, #result-entries';
  const focused = document.activeElement?.closest?.(lists) ? document.activeElement : null;
  const key = focused && [focused.closest('ul').id, focused.className, focused.dataset.id];
  renderCatalog();
  renderDevice();
  if (query) element('device').hidden = true;
  renderRecent();
  renderResults();
  markOpen();
  if (!key?.[2]) return;
  [...element(key[0]).querySelectorAll('button')]
    .find((node) => node.className === key[1] && node.dataset.id === key[2])
    ?.focus({ preventScroll: true });
}

export function initBrowse(handlers) {
  actions = handlers;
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
});
