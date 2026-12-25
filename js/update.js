// Service Worker：確認頁面已受控制，以及主程式有新版本時提示重新載入。
const CONTROL_TIMEOUT_MS = 15_000;
const OPTIONS = { updateViaCache: 'none' };

const container = navigator.serviceWorker;
const banner = document.getElementById('update');

/** 問 Service Worker 的版本；舊版（逐檔網路優先）不會回答。 */
function versionOf(worker, question = 'version') {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 3000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data);
    };
    worker.postMessage(question, [channel.port2]);
  });
}

/** 開啟筆記前呼叫：等到目前版本的 Service Worker 控制頁面。首次載入與強制重新整理也適用。 */
export async function ensureControlled() {
  if (container.controller && await versionOf(container.controller, 'pins')) return;
  container.register('sw.js', OPTIONS).catch(() => {});
  const deadline = Date.now() + CONTROL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const registration = await container.getRegistration();
    registration?.waiting?.postMessage('skip-waiting'); // 控制中的舊版不會回答，改由新版接手
    registration?.active?.postMessage('claim');
    await new Promise((resolve) => {
      container.addEventListener('controllerchange', resolve, { once: true });
      setTimeout(resolve, 200);
    });
    if (container.controller && await versionOf(container.controller, 'pins')) return;
  }
  throw new Error('離線閱讀功能尚未就緒。請連上網路，關閉 App 後重新開啟。');
}

/** 開啟 App 與回到前景時檢查更新。不強制打斷使用者。 */
export async function watchForUpdates() {
  if (!container) return;
  // 頁面載入時控制它的版本；null 代表尚未受控制（首次安裝）。
  let current = container.controller ? versionOf(container.controller) : null;
  let reloading = false;
  let registration = null;
  const offer = () => { banner.hidden = false; };

  container.addEventListener('controllerchange', async () => {
    if (reloading) location.reload();
    else if (!current) current = versionOf(container.controller);
    else if (await current) offer(); // 另一個分頁已換成新版本
  });
  document.getElementById('reload').addEventListener('click', () => {
    reloading = true;
    if (registration?.waiting) registration.waiting.postMessage('skip-waiting');
    else location.reload();
  });

  registration = await container.register('sw.js', OPTIONS);
  const offerWaiting = async () => {
    if (await current && registration.waiting) offer();
  };
  const follow = (worker) => worker?.addEventListener('statechange', () => {
    if (worker.state === 'installed') offerWaiting();
  });
  registration.addEventListener('updatefound', () => follow(registration.installing));
  follow(registration.installing);
  offerWaiting();

  const check = () => registration.update().catch(() => {}); // 離線時下次再查
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  check();
}
