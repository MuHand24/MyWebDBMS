// 授權：GIS token 模式。token 只交給呼叫端放在記憶體。
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error('GIS')); };
    document.head.append(script);
  });
}

const REVOKE_TIMEOUT_MS = 10_000;

const POPUP_MESSAGES = {
  popup_closed: '登入視窗已關閉，尚未完成登入。請再按一次登入。',
  popup_failed_to_open: '登入視窗被瀏覽器擋下。請允許彈出視窗後再按一次登入。',
};

export async function loadAuth(config, { onToken, onError }) {
  await loadScript(config.gisScriptUrl);
  if (!config.clientId) return null;

  const client = google.accounts.oauth2.initTokenClient({
    client_id: config.clientId,
    scope: config.scope,
    callback: (response) => {
      if (response.access_token) onToken(response.access_token, Number(response.expires_in) || 3600);
      else onError(`登入失敗（${response.error}）。請再試一次。`);
    },
    error_callback: (error) => onError(POPUP_MESSAGES[error.type] ?? `登入失敗（${error.type}）。請再試一次。`),
  });

  // 必須在點擊事件內同步呼叫，否則 iOS 會擋下彈窗。
  return {
    signIn: () => client.requestAccessToken(),
    /** 回傳 'ok'、'failed' 或 'timeout'（Google 沒有回呼）。 */
    revoke: (token) => new Promise((resolve) => {
      const timer = setTimeout(() => resolve('timeout'), REVOKE_TIMEOUT_MS);
      const done = (result) => {
        clearTimeout(timer);
        resolve(result);
      };
      try {
        google.accounts.oauth2.revoke(token, (response) => done(response?.successful ? 'ok' : 'failed'));
      } catch {
        done('failed');
      }
    }),
  };
}
