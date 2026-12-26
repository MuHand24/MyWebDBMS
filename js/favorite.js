// 收藏：只為了從首頁快速找到，和「離線保留」互不影響，也不會觸發下載。
import { createMarks } from './marks.js';

export const { all: favorites, forget: forgetFavorites, load: loadFavorites, set: setFavorite } = createMarks('favorite:');
