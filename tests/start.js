// 本機啟動：
//   npm start              正式設定（連到 Google），http://localhost:8000/MyWebDBMS/
//   npm run start:fake     假的 Google 服務，http://localhost:8001/MyWebDBMS/
import { parseArgs } from 'node:util';
import { BASE_PATH, FAKE_ROOT_ID, FakeGoogle, sampleNoteFiles, Site } from './server.js';

const { values } = parseArgs({ options: { fake: { type: 'boolean' }, port: { type: 'string' } } });
const google = values.fake ? await new FakeGoogle().start() : null;
google?.files.push(...sampleNoteFiles());
// 假服務與正式設定用不同埠號，避免兩者的 Service Worker 快取互相沿用。
const site = await new Site({ google }).start(Number(values.port ?? (values.fake ? 8001 : 8000)));

console.log(`網址：http://localhost:${site.port}${BASE_PATH}`);
if (values.fake) console.log(`假的筆記根資料夾 ID：${FAKE_ROOT_ID}`);
console.log('按 Ctrl+C 結束');
