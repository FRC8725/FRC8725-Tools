/**
 * 短暫回饋訊息：只回報「已完成」或「做不了」，不用來教學。
 * 底部置中、左側狀態小圓點，淡入淡出 180 毫秒、停留 2.6 秒。
 */
import { escapeHtml } from './dom.js';

const STAY_MS = 2600;
const FADE_MS = 180;

export function toast(message, tone = 'info') {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const node = document.createElement('div');
  node.className = `toast toast--${tone}`;
  node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  node.innerHTML = `<span>${escapeHtml(message)}</span>`;
  region.append(node);
  // 錯誤訊息通常較長（含下一步），依字數延長停留時間，讀得完才收起。
  const stay = tone === 'error' ? Math.max(STAY_MS, String(message).length * 90) : STAY_MS;
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), FADE_MS);
  }, stay);
}

export const toastSuccess = (message) => toast(message, 'success');
export const toastError = (message) => toast(message, 'error');
export const toastInfo = (message) => toast(message, 'info');
