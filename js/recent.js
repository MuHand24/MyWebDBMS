// 最近開啟：只記 Drive ID，最新的在前。名稱與狀態顯示時才查，改名後自然是新名稱。
import { deleteSetting, getSetting, updateSetting } from './store.js';

const KEY = 'recent';
const LIMIT = 10;

let ids = [];

export const recentIds = () => ids;

export function forgetRecent() {
  ids = [];
}

export async function loadRecent() {
  ids = (await getSetting(KEY)) ?? [];
}

export async function addRecent(id) {
  ids = await updateSetting(KEY, (list = []) => [id, ...list.filter((other) => other !== id)].slice(0, LIMIT));
}

export async function clearRecent() {
  await deleteSetting(KEY);
  ids = [];
}
