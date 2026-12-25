import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './server.js';

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

test('every app file is precached for offline use', () => {
  const listed = /SHELL_FILES = \[(.*?)\];/s.exec(read('sw.js'));
  const shell = new Set([...listed[1].matchAll(/'([^']+)'/g)].map((match) => match[1]));
  const needed = fs.readdirSync(path.join(ROOT, 'js'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => `js/${name}`);
  const references = read('index.html').matchAll(/<(?:link|script|img)\b[^>]*?\s(?:href|src)="([^"]+)"/g);
  needed.push(...[...references].map((match) => match[1]));
  expect(needed.filter((name) => !shell.has(name))).toEqual([]);
});
