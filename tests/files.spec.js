import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './server.js';
import { shellFiles, stamp } from './shell.js';

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const bytes = (name) => fs.readFileSync(path.join(ROOT, name));

test('every app file is precached for offline use', () => {
  const shell = new Set(shellFiles(read('sw.js')));
  const needed = fs.readdirSync(path.join(ROOT, 'js'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => `js/${name}`);
  const references = read('index.html').matchAll(/<(?:link|script|img)\b[^>]*?\s(?:href|src)="([^"]+)"/g);
  needed.push(...[...references].map((match) => match[1]));
  expect(needed.filter((name) => !shell.has(name))).toEqual([]);
});

// 真的 GIS 把 token POST 到這個位址；CSP 沒放行時它仍回報成功，只能在這裡檢查。
test('the app CSP allows the real revocation endpoint and no broader Google host', () => {
  const [, csp] = /Content-Security-Policy" content="([^"]+)"/.exec(read('index.html'));
  const connect = csp.split(';').map((part) => part.trim().split(/\s+/)).find(([name]) => name === 'connect-src');
  expect(connect.filter((source) => source.includes('oauth2'))).toEqual(['https://oauth2.googleapis.com/revoke']);
});

test('the AI sample note only refers to files it ships, by relative paths', () => {
  const root = path.join(ROOT, 'docs/examples/ai-note');
  const files = fs.readdirSync(root, { recursive: true })
    .filter((name) => fs.statSync(path.join(root, name)).isFile())
    .map((name) => name.replaceAll('\\', '/'));
  const references = [];
  for (const name of files) {
    // XML 命名空間是識別字串，不是資源。
    const text = read(`docs/examples/ai-note/${name}`).replace(/xmlns(:\w+)?="[^"]*"/g, '');
    expect(text, `${name} 有外部網址`).not.toMatch(/https?:|wss?:|["'(]\/\//i);
    expect(text, `${name} 有 / 開頭的路徑`).not.toMatch(/(?:(?:src|href)=|url\(|fetch\(|import )\s*["']?\//i);
    const found = text.matchAll(/(?:(?:src|href)="|url\(["']?|fetch\(['"])([^"')#?]+)/g);
    for (const [, target] of found) {
      // HTML 與 CSS 的路徑相對於該檔案，fetch 相對於頁面（都在根目錄）。
      const base = name.endsWith('.js') ? '' : path.posix.dirname(name);
      references.push(path.posix.join(base, target));
    }
  }
  expect(references.length).toBeGreaterThanOrEqual(7);
  expect(references.filter((target) => !files.includes(target))).toEqual([]);
});

test('the shell version in sw.js matches the app files', () => {
  const current = read('sw.js').replaceAll('\r\n', '\n');
  expect(current === stamp(current, bytes), '主程式有變動，請執行 npm run shell:update').toBe(true);
});

test('the shell version ignores line endings and follows content', () => {
  const current = read('sw.js').replaceAll('\r\n', '\n');
  const crlf = (name) => (name.endsWith('.png')
    ? bytes(name)
    : Buffer.from(read(name).replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')));
  expect(stamp(current.replaceAll('\n', '\r\n'), crlf)).toBe(stamp(current, bytes));
  const changed = (name) => (name === 'app.css' ? Buffer.from(`${read(name)}\n`) : bytes(name));
  expect(stamp(current, changed)).not.toBe(stamp(current, bytes));
  expect(stamp(`${current}// 改動\n`, bytes).match(/SHELL_VERSION = '(\w+)'/)[1])
    .not.toBe(stamp(current, bytes).match(/SHELL_VERSION = '(\w+)'/)[1]);
});
