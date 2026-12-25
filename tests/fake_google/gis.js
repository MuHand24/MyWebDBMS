// 假的 Google Identity Services：只提供 App 用到的相同介面。
(() => {
  const options = __OPTIONS__;
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient({ client_id, scope, callback, error_callback }) {
          return {
            requestAccessToken() {
              window.gisRequests = (window.gisRequests ?? 0) + 1;
              // 真的 GIS 要靠點擊才開得了彈窗；window.event 只在事件處理函式同步執行期間存在。
              const fromClick = window.event?.type === 'click';
              const error = !fromClick ? 'popup_failed_to_open' : window.fakePopupError ?? options.popupError;
              setTimeout(() => {
                if (error) error_callback({ type: error });
                else if (client_id && scope === 'https://www.googleapis.com/auth/drive.readonly') {
                  callback({ access_token: options.token, expires_in: options.expiresIn, scope });
                } else callback({ error: 'invalid_request' });
              }, 0);
            },
          };
        },
        // 和真的 GIS 一樣：POST 到撤銷端點，回應沒有 error（包括連不上）就回報成功。
        revoke(token, done) {
          const request = new XMLHttpRequest();
          request.onreadystatechange = () => {
            if (request.readyState !== 4) return;
            const response = request.responseText ? JSON.parse(request.responseText) : {};
            done?.({ ...response, successful: !response.error });
          };
          request.open('POST', options.revokeUrl);
          request.send(new URLSearchParams({ token }));
        },
      },
    },
  };
})();
