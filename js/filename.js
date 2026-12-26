// 匯出用的檔名：在 Windows、macOS 與 iOS 都能存檔與解開。
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
// Windows 保留的裝置名稱，加了副檔名也一樣。
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i;
const TITLE_BYTES = 120;
const PART_BYTES = 200;
const encoder = new TextEncoder();
const bytes = (text) => encoder.encode(text).length;

/** 逐字（不切開代理對）截到 max 位元組以內。 */
function cut(text, max) {
  let result = '';
  let used = 0;
  for (const char of text) {
    used += bytes(char);
    if (used > max) break;
    result += char;
  }
  return result;
}

/** [主檔名, 副檔名]；太長的「副檔名」不當作副檔名。 */
function split(name) {
  const at = name.lastIndexOf('.');
  return at > 0 && bytes(name.slice(at)) <= 16 ? [name.slice(0, at), name.slice(at)] : [name, ''];
}

/** 由筆記名稱產生匯出的檔名（不含副檔名）。 */
export function titleName(title) {
  const clean = (text) => text.replace(/[. ]+$/, '');
  let name = clean(title.normalize('NFC').replace(UNSAFE, '_').trim()).replace(/^\./, '_');
  name = clean(cut(name, TITLE_BYTES)) || '筆記';
  return RESERVED.test(name) ? `_${name}` : name;
}

/** 路徑裡的一段。結尾的點與空白換成底線，「.」「..」因此也不會留下。 */
function part(name, isFolder, suffix = '') {
  const tidy = (text) => text.replace(/[. ]+$/, (tail) => '_'.repeat(tail.length));
  let safe = tidy(name.replace(UNSAFE, '_')) || '_';
  if (RESERVED.test(safe)) safe = `_${safe}`;
  const [stem, extension] = isFolder ? [safe, ''] : split(safe);
  return tidy(cut(stem, PART_BYTES - bytes(suffix + extension)) + suffix + extension);
}

/**
 * 筆記內的相對路徑 -> zip 裡可用的路徑。同一層不分大小寫不重名；原本就合法的名稱優先保留。
 * renamed 是名稱改過的原路徑（資料夾改名時只列資料夾）。
 */
export function safePaths(paths) {
  const root = { children: new Map() };
  for (const path of paths) {
    let node = root;
    for (const name of path.split('/')) {
      if (!node.children.has(name)) node.children.set(name, { children: new Map(), path: null });
      node = node.children.get(name);
    }
    node.path = path;
  }
  const result = new Map();
  const renamed = [];
  const walk = (node, from, to) => {
    const used = new Set();
    const key = (name) => name.normalize('NFC').toUpperCase().toLowerCase();
    const items = [...node.children].map(([name, child]) => {
      const isFolder = child.children.size > 0;
      return { name, child, isFolder, keeps: part(name, isFolder) === name };
    });
    items.sort((a, b) => b.keeps - a.keeps);
    for (const { name, child, isFolder } of items) {
      let safe = part(name, isFolder);
      for (let next = 2; used.has(key(safe)); next += 1) safe = part(name, isFolder, ` (${next})`);
      used.add(key(safe));
      if (safe !== name) renamed.push(from + name);
      if (child.path !== null) result.set(child.path, to + safe);
      if (isFolder) walk(child, `${from}${name}/`, `${to}${safe}/`);
    }
  };
  walk(root, '', '');
  return { paths: result, renamed };
}
