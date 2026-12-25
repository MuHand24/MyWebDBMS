// 檢查本機資源可用、外部資源被 CSP 封鎖，結果直接顯示在畫面上。
const EXTERNAL = 'https://example.com';

function report(name, text) {
  document.querySelector(`[data-check="${name}"]`).textContent = text;
}

function check(name, test) {
  let passed = false;
  try { passed = test(); } catch { /* 視為失敗 */ }
  report(name, passed ? '正常' : '失敗');
}

check('local-js', () => true);
check('local-css', () => getComputedStyle(document.documentElement).getPropertyValue('--style-loaded').trim() === 'yes');
check('eval', () => eval('1 + 1') === 2);
check('wasm', () => new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])) !== null);

// 只有瀏覽器明確回報違反 CSP 才算「已封鎖」；載入失敗可能只是離線。
const DIRECTIVES = { 'script-src': 'script', 'img-src': 'image', 'connect-src': 'fetch', 'form-action': 'form', 'object-src': 'object' };
const blocked = new Set();
document.addEventListener('securitypolicyviolation', (event) => {
  const directive = event.effectiveDirective.replace(/-(elem|attr)$/, '');
  const name = DIRECTIVES[directive];
  if (!name) return;
  blocked.add(name);
  report(name, '已封鎖');
});

const notBlocked = (name) => { if (!blocked.has(name)) report(name, '未封鎖（異常）'); };

const script = document.createElement('script');
script.onload = () => notBlocked('script');
script.src = `${EXTERNAL}/blocked-script.js`;
document.body.append(script);

const image = new Image();
image.onload = () => notBlocked('image');
image.src = `${EXTERNAL}/blocked-image.png`;

fetch(`${EXTERNAL}/blocked-fetch`, { mode: 'no-cors' }).then(() => notBlocked('fetch'), () => {});

// 表單送往隱藏框架：即使瀏覽器把框架換成錯誤頁，也不會蓋掉這一頁。
const sink = document.createElement('iframe');
sink.name = 'form-sink';
sink.hidden = true;
const form = document.createElement('form');
form.action = `${EXTERNAL}/blocked-form`;
form.target = sink.name;
form.hidden = true;
document.body.append(sink, form);
form.submit();

const plugin = document.createElement('object');
plugin.data = `${EXTERNAL}/blocked-object`;
plugin.style.cssText = 'position: absolute; left: -9999px'; // 不顯示瀏覽器的封鎖佔位框
document.body.append(plugin);

setTimeout(() => {
  for (const name of Object.values(DIRECTIVES)) {
    if (!blocked.has(name)) report(name, '無法確認（異常）');
  }
}, 4000);
