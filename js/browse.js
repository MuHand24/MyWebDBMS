// 瀏覽畫面：顯示本機目錄，逐層進入分類。Drive 名稱一律以 textContent 顯示。
const element = (id) => document.getElementById(id);
const collator = new Intl.Collator('zh-Hant', { numeric: true });

let catalog = null;
let path = []; // 由根資料夾之下到目前分類的 { id, name }
let notes = { onOpen: () => {}, stateOf: () => '' };

const displayName = ({ name, type }) => (type === 'file-note' ? name.replace(/(?<=.)\.html?$/i, '') : name);

function row({ entry, label }) {
  const item = document.createElement('li');
  const isCategory = entry.type === 'category';
  const box = document.createElement('button');
  box.type = 'button';
  box.className = isCategory ? 'entry category' : 'entry note';
  box.addEventListener('click', () => {
    if (!isCategory) {
      notes.onOpen(entry, label);
      return;
    }
    path.push({ id: entry.id, name: entry.name });
    render();
  });
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.textContent = isCategory ? '分類' : '筆記';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = label;
  box.append(kind, name);
  if (!isCategory) {
    const state = document.createElement('span');
    state.className = 'state';
    state.textContent = notes.stateOf(entry.id);
    box.append(state);
  }
  item.append(box);
  return item;
}

function render() {
  const current = catalog && catalog.categories.get(path.at(-1)?.id ?? catalog.rootId);
  element('browser').hidden = !current;
  if (!current) return;

  element('up').hidden = path.length === 0;
  element('location').textContent = `目前位置：${[catalog.rootName, ...path.map((step) => step.name)].join(' / ')}`;
  element('warnings').replaceChildren(...current.duplicates.map((name) => {
    const item = document.createElement('li');
    item.textContent = `有多個同名檔案「${name}」，只顯示最新修改的一個。`;
    return item;
  }));

  const rows = current.entries
    .map((entry) => ({ entry, label: displayName(entry) }))
    .sort((a, b) => (a.entry.type !== 'category') - (b.entry.type !== 'category')
      || collator.compare(a.label, b.label));
  element('entries').replaceChildren(...rows.map(row));
  element('empty').hidden = rows.length > 0;
}

export function initBrowse(handlers) {
  notes = handlers;
}

/** 下載狀態改變時重畫清單。 */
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
