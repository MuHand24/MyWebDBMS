// 閱讀器：在主程式的框架內顯示筆記。
const reader = document.getElementById('reader');
const home = document.getElementById('home');
const content = document.getElementById('reader-content');
const heading = document.getElementById('reader-title');

export function openNote({ title, url }) {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.addEventListener('load', () => {
    heading.textContent = frame.contentDocument?.title || title;
  });
  frame.src = url;
  heading.textContent = title;
  content.replaceChildren(frame);
  home.hidden = true;
  reader.hidden = false;
}

document.getElementById('reader-back').addEventListener('click', () => {
  content.replaceChildren();
  reader.hidden = true;
  home.hidden = false;
});
