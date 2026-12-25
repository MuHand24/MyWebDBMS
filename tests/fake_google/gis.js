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
      },
    },
  };
})();
