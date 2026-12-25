// 要求其他分頁停下工作或清除狀態，並等它們完成。每個分頁持有一把具名的鎖，用來得知有哪些分頁。
const PREFIX = 'mywebdbms-tab:';
const REPLY_TIMEOUT_MS = 3000;
const NO_LOCKS_WAIT_MS = 500; // 無法得知分頁數時，給它們一點時間

const me = `${PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`;
const channel = new BroadcastChannel('mywebdbms-control');
const waiting = new Map(); // 要求 ID -> 收到回覆時呼叫
let handler = async () => {};

navigator.locks?.request(me, () => new Promise(() => {})).catch(() => {});

export function onTabRequest(next) {
  handler = next;
}

/** 回傳其他分頁各自的回覆。逾時（例如分頁被系統凍結）就不再等。 */
export async function askOtherTabs(message) {
  const id = `${me}:${Math.random()}`;
  const others = new Set(navigator.locks
    ? (await navigator.locks.query()).held.map(({ name }) => name).filter((name) => name.startsWith(PREFIX) && name !== me)
    : []);
  const replies = [];
  let timer;
  const done = new Promise((resolve) => {
    timer = setTimeout(resolve, navigator.locks ? REPLY_TIMEOUT_MS : NO_LOCKS_WAIT_MS);
    waiting.set(id, ({ from, result }) => {
      replies.push(result);
      others.delete(from);
      if (navigator.locks && !others.size) resolve();
    });
    if (navigator.locks && !others.size) resolve();
  });
  channel.postMessage({ id, message });
  await done;
  clearTimeout(timer);
  waiting.delete(id);
  return replies;
}

channel.addEventListener('message', async ({ data }) => {
  if (data.reply) {
    waiting.get(data.id)?.({ from: data.from, result: data.result });
    return;
  }
  let result;
  try {
    result = await handler(data.message);
  } finally {
    channel.postMessage({ id: data.id, reply: true, from: me, result });
  }
});
