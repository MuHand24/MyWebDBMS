// 筆記內的連結：外部網站開新視窗、內部頁面留在框架內、筆記以外的本站位置不開啟。
const XLINK = 'http://www.w3.org/1999/xlink';
const SYSTEM = new Set(['mailto:', 'tel:', 'sms:']);

const hrefOf = (node) => node.getAttribute?.('href') ?? node.getAttributeNS?.(XLINK, 'href') ?? null;

/** 目標是筆記自己的框架時保留，其他一律在筆記框架開啟。 */
function keepsTarget(link) {
  const doc = link.ownerDocument;
  const target = link.getAttribute('target') ?? doc.querySelector('base[target]')?.getAttribute('target');
  return Boolean(target) && [...doc.querySelectorAll('iframe[name], frame[name]')].some((frame) => frame.name === target);
}

/**
 * 在捕捉階段改寫連結屬性，實際開啟仍由瀏覽器處理：
 * 筆記的 preventDefault 照常有效，stopPropagation 也不影響結果。
 */
function handleClick(event, win, root, onBlocked) {
  const link = event.composedPath().find((node) => (node.localName === 'a' || node.localName === 'area') && hrefOf(node) !== null);
  if (!link || link.hasAttribute('download')) return;
  const doc = link.ownerDocument;
  const href = hrefOf(link).trim();
  let url;
  try {
    url = new URL(href, doc.baseURI);
  } catch {
    return;
  }

  if (href.startsWith('#')) {
    // 有 <base> 時，頁內錨點仍指向目前這一頁。
    const inPage = new URL(href, doc.URL);
    if (inPage.href !== url.href) link.setAttribute('href', inPage.href);
    url = inPage;
  }

  if (SYSTEM.has(url.protocol)) {
    link.setAttribute('target', '_top'); // 交給系統，不換掉任何頁面
  } else if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return; // javascript:、blob:、data: 維持筆記自己的行為
  } else if (url.origin !== location.origin) {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  } else if (url.href.startsWith(root)) {
    if (!keepsTarget(link)) link.setAttribute('target', '_self');
  } else {
    link.setAttribute('target', '_self');
    // 等筆記自己的處理跑完，才知道它有沒有取消。
    const block = (later) => {
      if (later !== event || later.defaultPrevented) return;
      later.preventDefault();
      onBlocked(url);
    };
    win.addEventListener('click', block, { once: true });
    link.addEventListener('click', (later) => { if (later.cancelBubble) block(later); }, { once: true });
  }
}

export function watchLinks(win, root, onBlocked) {
  win.addEventListener('click', (event) => handleClick(event, win, root, onBlocked), true);
}
