// 主程式版本：由主程式所有檔案與 sw.js 本身的內容雜湊產生，寫在 sw.js 裡。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOCK = /(\/\/ <shell-version>[^\n]*\n)[\s\S]*?(\/\/ <\/shell-version>)/;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
// 與 sw.js 的 digest() 相同：文字檔以 LF 計算。
const normalized = (name, data) => (name.endsWith('.png')
  ? data
  : Buffer.from(Buffer.from(data).toString('latin1').replaceAll('\r\n', '\n'), 'latin1'));

export const shellFiles = (worker) => [.../SHELL_FILES = \[(.*?)\];/s.exec(worker)[1].matchAll(/'([^']+)'/g)]
  .map((match) => match[1]);

/** 回傳填好版本的 sw.js。read(name) 取得主程式檔案的內容。 */
export function stamp(worker, read) {
  if (!BLOCK.test(worker)) throw new Error('sw.js 找不到 <shell-version> 區塊');
  const source = worker.replaceAll('\r\n', '\n');
  const hashes = shellFiles(source).map((name) => [name, sha256(normalized(name, read(name)))]);
  const table = hashes.map(([name, hash]) => `  '${name}': '${hash}',\n`).join('');
  const version = sha256(source.replace(BLOCK, '$1$2') + table).slice(0, 16);
  return source.replace(BLOCK, (all, begin, end) => `${begin}const SHELL_VERSION = '${version}';\n`
    + `const SHELL_HASHES = {\n${table}};\n${end}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = path.join(ROOT, 'sw.js');
  fs.writeFileSync(file, stamp(fs.readFileSync(file, 'utf8'), (name) => fs.readFileSync(path.join(ROOT, name))));
  console.log('已更新 sw.js 的主程式版本');
}
