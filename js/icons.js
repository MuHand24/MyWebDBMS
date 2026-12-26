// 自製的行內 SVG 圖示。index.html 裡的靜態圖示用同樣的畫法。
const PATHS = {
  doc: ['<rect x="4" y="3" width="16" height="18" rx="3"/>', 'M8 9h8M8 14h5'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  more: ['M5 12h.01M12 12h.01M19 12h.01'],
  download: ['M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14'],
  sync: ['M20 6v5h-5M4 18v-5h5M19 11a7.5 7.5 0 0 0-13-3M5 13a7.5 7.5 0 0 0 13 3'],
  pause: ['M9 6v12M15 6v12'],
  gone: ['M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.6 4.2 4.2 0 0 0 7 18z', 'M4 4l16 16'],
  pin: ['M7 4h10v16l-5-4-5 4z'],
  star: ['M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.9z'],
  list: ['M4 6h3M4 12h3M4 18h3M11 6h9M11 12h9M11 18h9'],
  cards: ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
  up: ['M12 19V5m-6 6 6-6 6 6'],
  down: ['M12 5v14m-6-6 6 6 6-6'],
};
const SVG = 'http://www.w3.org/2000/svg';

export function icon(name, className = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', `icon ${className}`.trim());
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const shape of PATHS[name]) {
    const rect = /^<rect (.+)\/>$/.exec(shape);
    const node = document.createElementNS(SVG, rect ? 'rect' : 'path');
    if (rect) for (const [, key, value] of rect[1].matchAll(/(\w+)="([^"]+)"/g)) node.setAttribute(key, value);
    else node.setAttribute('d', shape);
    if (name === 'more') node.setAttribute('class', 'dots');
    svg.append(node);
  }
  return svg;
}
