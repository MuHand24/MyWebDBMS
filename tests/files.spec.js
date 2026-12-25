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
